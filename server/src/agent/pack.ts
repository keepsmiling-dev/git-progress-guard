import { db } from '../db'
import { parseCommitLine } from '../git/commitLine'
import type { ChangedFileStat } from '../git/collector'
import { redactSensitiveData } from '../security/redact'
import { computeSnapshotDiff, selectTasksCompletedBetween } from '../utils/diffs'
import { listPendingReminderEvidence } from '../utils/reminders'
import { getLatestSnapshot } from '../utils/snapshots'
import { calcCompletionRate } from '../utils/stats'
import { daysUntil, localNowIn, parseUtcText, todayIn, toLocalIn, utcNowText } from '../utils/time'
import type { SnapshotRow } from '../utils/response'
import type { ExternalSnapshotData } from '../external/types'
import type { ReviewTrigger } from '../utils/review'
import type {
  CommitEvidence,
  CompletedMilestoneEvidence,
  CompletedTaskEvidence,
  CorrectionEvidence,
  DataScope,
  EvidencePack,
  ExternalEvidence,
  MilestoneStatus,
  PlanMilestone,
  PlanStats,
  PlanTask,
  ReminderEvidence,
  ReviewWindow,
  SnapshotDiffEvidence,
  SnapshotEvidence,
  TaskStatus,
} from './types'

/* Evidence Pack 组装器。契约见 docs/Agent设计规范.md 第二节。

   数据缺失一律用 null 或 []：没有快照和「0 个提交」是两回事，
   合并成一个会让模型把「还没审查过」读成「仓库没活动」（规范 2.1 / 2.6）。 */

const PACK_VERSION = '1.0' as const

/* 数量上限（规范 2.5）。超限按固定优先级取，不随机截断 */
const MILESTONE_LIMIT = 20
const DIFF_COMMIT_LIMIT = 5
const CORRECTION_LIMIT = 3

/* 核心任务的漏斗（规范 2.5）。几百个任务的项目不能把未结束的清单全发给模型：
   包里每多一条远期 not_started，模型就多一分把它当成本期重点的机会，
   而它离「现在会不会出事」还差着几周。

   三个数分工不同：
   - FOCUS_IN_PROGRESS_LIMIT：进行中的最多带 10 条（按到期日从早到晚）
   - FOCUS_UPCOMING_DAYS：未开始的只带 7 天内到期的——再远就不是本周期的事
   - FOCUS_TOTAL_LIMIT：上面两类合计的硬上限。逾期和受阻是「必发」，
     不受这个数约束（见 selectFocusTasks） */
const FOCUS_IN_PROGRESS_LIMIT = 10
const FOCUS_UPCOMING_DAYS = 7
const FOCUS_TOTAL_LIMIT = 15

/* 漏斗第二层：防空虚兜底。健康或刚起步的项目第一层可能只筛出 0~2 条
   （没有逾期、没有受阻、还没开始动手），包里任务为空时模型只能对着
   stats 编，或者干脆判「证据不足」。
   第一层不足 3 条时，用最近到期的未开始任务补到 5 条——下限保证有素材，
   上限保证不把一屏的远期任务当成重点 */
const FOCUS_FALLBACK_MIN = 3
const FOCUS_FALLBACK_TARGET = 5

/* 项目本身那几项。branch / timezone 在库里都允许 NULL（建表时只给了
   DEFAULT，没有 NOT NULL），所以类型写成可空，出口再兜住 */
interface ProjectPackRow {
  id: number
  name: string
  branch: string | null
  timezone: string | null
  /* FR-10 的数据范围。老库由 db.ts 补列，缺列时按默认值处理 */
  share_plan: number | null
  share_git_meta: number | null
}

interface MilestoneRow {
  id: number
  title: string
  status: string
  due_date: string | null
  done_criteria: string | null
  completed_at: string | null
  updated_at: string
}

interface TaskRow {
  id: number
  milestone_id: number | null
  title: string
  status: string
  weight: number
  due_date: string | null
  done_criteria: string | null
  assignee: string | null
  updated_at: string
}

interface CorrectionRow {
  id: number
  task_id: number | null
  content: string
  created_at: string
}

const selectProject = db.prepare(`
  SELECT id, name, branch, timezone, share_plan, share_git_meta
  FROM projects WHERE id = ?
`)

/* 未完成的里程碑，按到期日升序、无日期的排最后（和 utils/milestones.ts
   同一种排序：没日期谈不上「最近」，不能盖过有日期的）。
   id ASC 兜底同一天的多条（CLAUDE.md 第八节） */
const selectPendingMilestones = db.prepare(`
  SELECT id, title, status, due_date, done_criteria, completed_at, updated_at
  FROM milestones
  WHERE project_id = ? AND status <> 'done'
  ORDER BY due_date IS NULL, due_date ASC, id ASC
  LIMIT ?
`)

/* 区间内完成的里程碑。口径和 selectCompletedTasks（utils/diffs.ts）一致：
   当前状态为 done 且 completed_at 落在左开右闭区间内。
   completed_at 为 NULL 的老数据永远进不来——那些里程碑的完成时刻
   已经无从得知，不能拿 updated_at 顶替 */
const selectCompletedMilestones = db.prepare(`
  SELECT id, title, completed_at FROM milestones
  WHERE project_id = ?
    AND status = 'done'
    AND completed_at > ?
    AND completed_at <= ?
  ORDER BY completed_at ASC, id ASC
`)

const countPendingMilestones = db.prepare(`
  SELECT COUNT(*) AS count FROM milestones
  WHERE project_id = ? AND status <> 'done'
`)

/* 一次取齐全部有效任务：大盘统计和核心任务的漏斗都从这一份数据算出来。

   不拆成两条 SQL（一条 COUNT 做统计、一条筛选做漏斗）：两条之间用户可能刚
   改了一个任务的状态，统计里的「完成 12 个」和任务列表里数出来的完成项
   就对不上了，而这种不一致从输出上看完全合理，事后查不出来。

   cancelled 在这里就排掉（铁律 4：不进分母），done 留着——它要进
   completed_tasks 计数，只是不会进核心任务列表。
   几百条任务全取出来在本地过滤，比在 SQL 里拼四个 UNION 容易看懂；
   真正要控制的是发给模型的体积，不是这次查询 */
const selectValidTasks = db.prepare(`
  SELECT id, milestone_id, title, status, weight, due_date, done_criteria,
         assignee, updated_at
  FROM tasks
  WHERE project_id = ? AND status <> 'cancelled'
  ORDER BY id ASC
`)

/* created_at 只到秒，同一秒内的两条靠 id DESC 兜底（CLAUDE.md 第八节） */
const selectRecentCorrections = db.prepare(`
  SELECT id, task_id, content, created_at FROM corrections
  WHERE project_id = ?
  ORDER BY created_at DESC, id DESC
  LIMIT ?
`)

const countCorrections = db.prepare(
  'SELECT COUNT(*) AS count FROM corrections WHERE project_id = ?',
)

/* 超过上限要能诊断（规范 2.5），但被截断的数量不进 pack：
   那是服务端的事，模型不需要，知道了反而可能写进结论里。
   只在真的可能截断时（取满了）才数一次总数，平常不多一次查询 */
function warnIfTruncated(
  label: string,
  returned: number,
  limit: number,
  total: () => number,
  projectId: number,
): void {
  if (returned < limit) return
  const count = total()
  if (count <= limit) return
  console.log(
    `[Agent] 项目 ${projectId} 的${label}共 ${count} 条，Evidence Pack 只带前 ${limit} 条`,
  )
}

/* 提交行 → 证据对象。行格式由 collector.ts 定义，解析规则见
   git/commitLine.ts（diffs 的比对键也用同一份）。

   引用键取前 7 位，和 M2 的 commitKey 同一口径（规范 2.4）：
   hash 的缩写长度不固定，整行字符串不能稳定做引用键。

   committed_at 从采集时的 UTC 文本转成项目时区本地时间——包里所有时间
   必须是同一个坐标（铁律 9）。旧快照那批行没有作者和时间，给 null */
function toCommitEvidence(line: string, timezone: string | null): CommitEvidence {
  const parsed = parseCommitLine(line)
  const key = parsed.hash.slice(0, 7)
  return {
    source_id: `commit:${key}`,
    key,
    subject: parsed.subject,
    author: parsed.author,
    committed_at:
      parsed.committedAtUtc === null ? null : toLocalIn(timezone, parsed.committedAtUtc),
  }
}

/* snapshots 的两列 JSON 在库里是字符串（CLAUDE.md 第三节）。
   这里直接让 JSON.parse 抛：这两列只由采集路径写入，解析不了说明库被
   外部改过。把坏数据当成空数组，等于告诉模型「这个仓库没有变更」——
   错得比让整次评估不可用更隐蔽 */
function parseJsonLines(raw: string | null): string[] | null {
  return raw === null ? null : (JSON.parse(raw) as string[])
}

/* changed_files_stats 的合计。包里只给总数、不给文件名（规范 2.5：
   文件名属于敏感路径，FR-10 要求最小化采集）。
   逐文件的增删行数只服务界面，不发给模型。
   老快照这一列是 NULL，返回 null 而不是 0——0 是在说「确实比上次提交
   多了/少了 0 行」，和「当时没统计」不是一回事（规范 2.6） */
function toChangedLines(raw: string | null): { insertions: number; deletions: number } | null {
  if (raw === null) return null

  const stats = JSON.parse(raw) as ChangedFileStat[]
  let insertions = 0
  let deletions = 0
  for (const item of stats) {
    insertions += item.insertions
    deletions += item.deletions
  }
  return { insertions, deletions }
}

/* 快照记录转成agent的证据对象。
   快照里的 recent_commits 是最近 20 条历史，跨多个周期，不是「本周期新增」。
   发出去会让模型把旧账当成本周期证据（出现过「本周期无新增提交」和
   三条 commit 事实并列的自相矛盾），所以 commits 一律给空数组：
   提交证据只能来自 diff.commits_added，口径唯一。

   captured_at 转成项目时区再发：包里的时间只有一个坐标（见 toLocalIn） */
function toSnapshotEvidence(row: SnapshotRow, timezone: string | null): SnapshotEvidence {
  const changedFiles = parseJsonLines(row.changed_files)

  return {
    source_id: `snapshot:${row.id}`,
    status: row.status,
    captured_at: toLocalIn(timezone, row.created_at),
    branch: row.branch,
    head: row.head,
    commits: [],
    changed_files_count: changedFiles === null ? null : changedFiles.length,
    changed_lines: toChangedLines(row.changed_files_stats),
    untracked_count: row.untracked_count,
    error_message: row.error_message,
  }
}

/* 外部平台快照里的 PR 列表。只有外部项目才有这一段；
   库里存的 external_data 是 UTC ISO，出口统一转成项目时区（铁律 9）。
   source_id 用 pr:<platform>:<number>：编号只在平台内唯一，
   不带平台时两个仓库的 #12 会撞成同一条证据 */
function toExternalEvidence(row: SnapshotRow, timezone: string | null): ExternalEvidence | null {
  if (row.external_data === null) return null

  const data = JSON.parse(row.external_data) as ExternalSnapshotData

  return {
    platform: data.platform,
    repo: data.repo,
    fetched_at: toLocalIn(timezone, data.fetched_at),
    pull_requests: data.pull_requests.map((pr) => ({
      source_id: `pr:${data.platform}:${pr.number}`,
      number: pr.number,
      title: pr.title,
      url: pr.url,
      status: pr.status,
      author: pr.author,
      created_at: toLocalIn(timezone, pr.created_at),
      updated_at: toLocalIn(timezone, pr.updated_at),
      merged_at: pr.merged_at === null ? null : toLocalIn(timezone, pr.merged_at),
    })),
  }
}

/* 差异的外形和 GET /api/projects/:id/diffs 同口径，但由 utils/diffs.ts
   直接查库算出来，不经过 HTTP（规范 2.3 / 2.8）。
   baseline 时 from 明确是 null 而不是复制 current：模型要靠这个区分
   「没有上一次」和「上一次和这次一样」。

   和 review_window 一样，两端的 captured_at 都换成项目时区的本地时间 */
function toDiffEvidence(
  diff: ReturnType<typeof computeSnapshotDiff>,
  timezone: string | null,
): SnapshotDiffEvidence {
  const from: SnapshotDiffEvidence['from'] = diff.previous
    ? {
        source_id: `snapshot:${diff.previous.id}`,
        captured_at: toLocalIn(timezone, diff.previous.created_at),
      }
    : { source_id: null, captured_at: null }

  const to: SnapshotDiffEvidence['to'] = diff.current
    ? {
        source_id: `snapshot:${diff.current.id}`,
        captured_at: toLocalIn(timezone, diff.current.created_at),
      }
    : null

  return {
    status: diff.status,
    from,
    to,
    /* 最多 5 条，完整数量单列一个字段，模型不会把「只看到 5 条」
       读成「只新增了 5 条」 */
    commits_added: diff.commits_added
      .slice(0, DIFF_COMMIT_LIMIT)
      .map((line) => toCommitEvidence(line, timezone)),
    commits_added_count: diff.commits_added.length,
    changed_files_added_count: diff.changed_files_added.length,
    changed_files_removed_count: diff.changed_files_removed.length,
    branch_changed: diff.branch_changed,
    old_branch: diff.previous?.branch ?? null,
    new_branch: diff.current?.branch ?? null,
    tasks_added_count: diff.tasks_added_count,
  }
}

/* 里程碑下的任务计数。和 PlanStats 同一口径：cancelled 不进来，
   done 进来（它正是要堵住「其下任务均未开始」的那一项），blocked 只算进
   total、不单列——数量一定少，相减就得到 */
type MilestoneTaskCounts = Pick<
  PlanMilestone,
  'total_tasks' | 'completed_tasks' | 'not_started_tasks' | 'in_progress_tasks'
>

const EMPTY_MILESTONE_COUNTS: MilestoneTaskCounts = {
  total_tasks: 0,
  completed_tasks: 0,
  not_started_tasks: 0,
  in_progress_tasks: 0,
}

function toPlanMilestones(
  projectId: number,
  today: string,
  timezone: string | null,
  taskCounts: Map<number, MilestoneTaskCounts>,
): PlanMilestone[] {
  const rows = selectPendingMilestones.all(projectId, MILESTONE_LIMIT) as MilestoneRow[]

  warnIfTruncated(
    '未完成里程碑',
    rows.length,
    MILESTONE_LIMIT,
    () => (countPendingMilestones.get(projectId) as { count: number }).count,
    projectId,
  )

  return rows.map((row) => {
    /* 里程碑下一条有效任务都没有时给 0 / 0 / 0 / 0，不留 undefined：
       模型看到缺失字段只会跳过，看到 0 才会写「其下暂无任务」 */
    const counts = taskCounts.get(row.id) ?? EMPTY_MILESTONE_COUNTS

    return {
      source_id: `milestone:${row.id}`,
      title: row.title,
      /* 状态白名单在写入端（routes/milestones.ts），这里只做类型收窄 */
      status: row.status as MilestoneStatus,
      due_date: row.due_date,
      days_left: row.due_date === null ? null : daysUntil(today, row.due_date),
      done_criteria: row.done_criteria,
      /* 这个数组只装未完成里程碑，正常是 null；万一库里状态被手工改过
         而完成时刻没清，也照实转成本地时间，不丢数据 */
      completed_at: row.completed_at === null ? null : toLocalIn(timezone, row.completed_at),
      updated_at: toLocalIn(timezone, row.updated_at),
      ...counts,
    }
  })
}

/* 任务行 + 算好的剩余天数。days_left 在漏斗和统计里要用好几次，
   算一遍带着走，避免各分支各算一遍、口径还不一致 */
interface TaskWithDays extends TaskRow {
  days_left: number | null
}

/* 到期日升序，没填日期的排最后：没有期限谈不上紧迫，不能盖过有日期的。
   id ASC 兜底同一天的多条（CLAUDE.md 第八节） */
function compareByDueDate(a: TaskWithDays, b: TaskWithDays): number {
  if (a.due_date === null && b.due_date === null) return a.id - b.id
  if (a.due_date === null) return 1
  if (b.due_date === null) return -1
  if (a.due_date === b.due_date) return a.id - b.id
  return a.due_date < b.due_date ? -1 : 1
}

/* 大盘统计（规范 2.5）。全部从同一份 rows 算，和下面的漏斗天然一致。

   逾期的判据是 days_left < 0，不是 SQL 里比字符串：due_date 被手改成
   '2026/10/01' 这类格式时，daysUntil 返回 null（跳过），而字符串比大小
   会给出一个看似正常的错答案（和 utils/reminders.ts 同一套理由） */
function computePlanStats(rows: TaskWithDays[]): PlanStats {
  let completed = 0
  let overdue = 0
  let inProgress = 0
  let notStarted = 0

  for (const row of rows) {
    if (row.status === 'done') {
      completed += 1
      continue // 已完成的任务谈不上逾期，也不进下面两个「在办」计数
    }
    if (row.days_left !== null && row.days_left < 0) overdue += 1
    if (row.status === 'in_progress') inProgress += 1
    else if (row.status === 'not_started') notStarted += 1
  }

  return {
    total_tasks: rows.length,
    completed_tasks: completed,
    overdue_tasks: overdue,
    in_progress_tasks: inProgress,
    not_started_tasks: notStarted,
  }
}

/* 核心任务的漏斗（规范 2.5）。四组候选按优先级合并、按 id 去重：

   A 逾期   —— 必发，不受上限约束
   B 受阻   —— 必发，不受上限约束
   C 进行中 —— 按到期日从早到晚，最多 10 条
   D 未开始且 7 天内到期 —— 按到期日从早到晚，填满剩余名额

   A 和 B 为什么「必发」：它们正是「现在就会出事」的那部分，
   省掉一个比多发二十条远期任务危险得多。所以总数只能保证在常见的
   项目形状下落在 15 条以内——逾期 + 受阻本身超过 15 条时，多出来的照样发
   （这种项目的问题不是上下文，是计划本身）。

   C、D 共享 FOCUS_TOTAL_LIMIT 的剩余名额：进行中先占（最近在做的事
   最需要交代），近期预警再填空

   第二层「防空虚」兜底：第一层不足 FOCUS_FALLBACK_MIN 条时，项目多半
   是健康的或刚起步，没有急事可挑。这时按 due_date 从早到晚补未开始的任务，
   补到 FOCUS_FALLBACK_TARGET 条，让模型有素材可盘，而不是对着 stats 编。
   没有 due_date 的不补：没有期限谈不上「最近到期」，补进来只是随机的几条，
   反而给了模型一个假重点 */
export function selectFocusTasks(rows: TaskWithDays[], projectId: number): TaskWithDays[] {
  const overdue = rows
    .filter((row) => row.status !== 'done' && row.days_left !== null && row.days_left < 0)
    .sort(compareByDueDate)
  const blocked = rows.filter((row) => row.status === 'blocked').sort(compareByDueDate)
  const inProgress = rows.filter((row) => row.status === 'in_progress').sort(compareByDueDate)
  const upcoming = rows
    .filter(
      (row) =>
        row.status === 'not_started' &&
        row.days_left !== null &&
        row.days_left >= 0 &&
        row.days_left <= FOCUS_UPCOMING_DAYS,
    )
    .sort(compareByDueDate)

  const picked: TaskWithDays[] = []
  const seen = new Set<number>()

  /* 同一个任务可能同时是「逾期」和「受阻」，去重只留第一次出现的那个位置——
     它在 A 里出现，就排在高优先级那一段 */
  const push = (list: TaskWithDays[], cap: number): void => {
    for (const row of list) {
      if (picked.length >= cap) return
      if (seen.has(row.id)) continue
      seen.add(row.id)
      picked.push(row)
    }
  }

  const noCap = Number.POSITIVE_INFINITY
  push(overdue, noCap)
  push(blocked, noCap)
  push(inProgress, Math.min(FOCUS_IN_PROGRESS_LIMIT, FOCUS_TOTAL_LIMIT))
  push(upcoming, FOCUS_TOTAL_LIMIT)

  /* 第二层兜底。只在第一层不足 3 条时触发，补到 5 条为止：
     此时项目没有逾期 / 受阻 / 进行中的任务，推 0 条会让模型无从下笔，
     推太多又会把远期任务包装成本期重点 */
  if (picked.length < FOCUS_FALLBACK_MIN) {
    const soonestNotStarted = rows
      .filter((row) => row.status === 'not_started' && row.due_date !== null)
      .sort(compareByDueDate)

    push(soonestNotStarted, FOCUS_FALLBACK_TARGET)
  }

  /* 漏斗砍掉的条数打进日志，不进 pack（规范 2.5）：模型不需要知道
     自己少看了多少，知道了反而可能把「没给我」写进结论 */
  const open = rows.filter((row) => row.status !== 'done').length
  if (open > picked.length) {
    console.log(
      `[Agent] 项目 ${projectId} 的未结束任务共 ${open} 条，核心任务只带 ${picked.length} 条`,
    )
  }

  return picked
}

function toPlanTask(row: TaskWithDays, timezone: string | null): PlanTask {
  return {
    source_id: `task:${row.id}`,
    /* 里程碑被删后任务的 milestone_id 会置 NULL（db.ts），这里跟着是 null */
    milestone_id: row.milestone_id === null ? null : `milestone:${row.milestone_id}`,
    title: row.title,
    status: row.status as TaskStatus,
    weight: row.weight,
    due_date: row.due_date,
    days_left: row.days_left,
    done_criteria: row.done_criteria,
    /* 选填，没填就是 null。模型靠它决定建议里要不要点名到人 */
    assignee: row.assignee,
    updated_at: toLocalIn(timezone, row.updated_at),
  }
}

/* 每个里程碑下的任务计数（口径见 MilestoneTaskCounts）。
   必须按全量 rows 算，不能按漏斗筛出的 picked 算：done 的任务一条都进不了
   漏斗，按子集数出来的「未开始 = 全部」正是要修的 bug。
   milestone_id 为 NULL 的任务（里程碑被删后置空）只进大盘 stats，不归属任何里程碑 */
function computeMilestoneCounts(rows: TaskWithDays[]): Map<number, MilestoneTaskCounts> {
  const counts = new Map<number, MilestoneTaskCounts>()

  for (const row of rows) {
    if (row.milestone_id === null) continue

    let entry = counts.get(row.milestone_id)
    if (entry === undefined) {
      entry = { ...EMPTY_MILESTONE_COUNTS }
      counts.set(row.milestone_id, entry)
    }

    entry.total_tasks += 1
    if (row.status === 'done') entry.completed_tasks += 1
    else if (row.status === 'not_started') entry.not_started_tasks += 1
    else if (row.status === 'in_progress') entry.in_progress_tasks += 1
  }

  return counts
}

/* 计划的全部内容：大盘统计 + 核心任务 + 每个里程碑的任务计数。
   一次查库、一次算 days_left，统计、漏斗和里程碑计数不会因为两次查询
   之间数据变了而对不上 */
function buildPlan(
  projectId: number,
  today: string,
  timezone: string | null,
): {
  stats: PlanStats
  tasks: PlanTask[]
  milestoneCounts: Map<number, MilestoneTaskCounts>
} {
  const rows = (selectValidTasks.all(projectId) as TaskRow[]).map((row) => ({
    ...row,
    days_left: row.due_date === null ? null : daysUntil(today, row.due_date),
  }))

  return {
    stats: computePlanStats(rows),
    tasks: selectFocusTasks(rows, projectId).map((row) => toPlanTask(row, timezone)),
    milestoneCounts: computeMilestoneCounts(rows),
  }
}

/* 用户纠错，最近 3 条。content 的脱敏在 security/redact.ts 做（规范 2.1），
   且只在 buildEvidencePack 出口统一做一次：组装器不判断什么算敏感——
   两处各判一套，漏一处就会原样发出去 */
function toCorrections(projectId: number, timezone: string | null): CorrectionEvidence[] {
  const rows = selectRecentCorrections.all(projectId, CORRECTION_LIMIT) as CorrectionRow[]

  warnIfTruncated(
    '用户纠错',
    rows.length,
    CORRECTION_LIMIT,
    () => (countCorrections.get(projectId) as { count: number }).count,
    projectId,
  )

  return rows.map((row) => ({
    source_id: `correction:${row.id}`,
    task_id: row.task_id === null ? null : `task:${row.task_id}`,
    content: row.content,
    created_at: toLocalIn(timezone, row.created_at),
  }))
}

/* pack 顶层有没有某个字段，且不是 null。
   code_content 在 types.ts 里没有：代码内容受铁律 8 限制一律不发。
   remote_status 对应 2026-11-17 加的 external_evidence，外部项目才有。
   这里不按项目类型写死——pack 真的带上了，data_scope 自动多一项 */
function hasPackField(pack: EvidencePack, field: string): boolean {
  const value = (pack as unknown as Record<string, unknown>)[field]
  return value !== undefined && value !== null
}

/* 按包里真实装了什么推 data_scope，不写死一份「全开」清单：
   没提交的仓库不该在报告页显示「已读取」。
   顺序和报告页「本次使用的数据」四行的顺序一致（ReportDetailView） */
export function deriveDataScope(pack: EvidencePack): DataScope[] {
  const scope: DataScope[] = []

  /* 计划：真带了任务或里程碑才算。share_plan = 0 时整个区块是 null，
     这时不能推成「读了计划」，也不能把它读成「没有计划」 */
  if (
    pack.plan_snapshot !== null &&
    (pack.plan_snapshot.milestones.length > 0 ||
      pack.plan_snapshot.tasks.length > 0 ||
      /* 任务全部完成的项目 pending 两个数组都是空的，但 recently_completed
         里带着任务标题——那也是计划数据，漏掉它报告页会显示「未读取计划」。
         里程碑同理：全部里程碑都已完成时 milestones 为空，
         本周期完成的那些只在 recently_completed_milestones 里 */
      pack.plan_snapshot.recently_completed.length > 0 ||
      pack.plan_snapshot.recently_completed_milestones.length > 0)
  ) {
    scope.push('plan')
  }

  /* Git 元数据：快照和差异任一存在都算。share_git_meta = 0 时区块是 null，
     模型手里没有任何 Git 数据 */
  if (
    pack.git_evidence !== null &&
    (pack.git_evidence.latest_snapshot !== null || pack.git_evidence.diff !== null)
  ) {
    scope.push('git_meta')
  }

  if (hasPackField(pack, 'code_content')) scope.push('code_content')
  /* 外部平台 PR 元数据归在 git_meta 下：它就是外部项目的 Git / PR 元数据，
     和 share_git_meta 同一个开关。远端领先/落后本期未采集，不推 remote_status。
     同一个类别只出现一次（本地 Git + 外部 PR 可能同时存在） */
  if (hasPackField(pack, 'external_evidence') && !scope.includes('git_meta')) {
    scope.push('git_meta')
  }

  return scope
}

/* 提醒也带数据：计划类提醒的标题/文案里是任务或里程碑名，Git 类提醒
   带着采集状态。用户关掉某一类时，对应提醒不能随 pack 发出去。
   ai_evaluation_failed 不依赖计划或 Git，保留。 */
const PLAN_REMINDER_TYPES = new Set<ReminderEvidence['type']>([
  'overdue_milestone',
  'milestone_due_soon',
  'stale_task',
  'overdue_task',
])

const GIT_REMINDER_TYPES = new Set<ReminderEvidence['type']>([
  'git_collection_failed',
  'many_uncommitted_changes',
])

export function filterReminders(
  reminders: ReminderEvidence[],
  sharePlan: boolean,
  shareGitMeta: boolean,
): ReminderEvidence[] {
  return reminders.filter((reminder) => {
    if (PLAN_REMINDER_TYPES.has(reminder.type)) return sharePlan
    if (GIT_REMINDER_TYPES.has(reminder.type)) return shareGitMeta
    return true
  })
}

/* 时间窗口。两端都取自快照的 captured_at，不取组装这一刻的 NOW()：
   一次审查离上一次隔了多久，是快照说的；用 NOW() 算会得出「过去 0.01 天」，
   模型据此写「本周期无更新」，而实际上段窗口里完成的任务还没被这次快照采进来。

   反馈重评不采新快照，窗口继承父报告那一份（见 inheritWindow）：
   用户在同一段证据上补充解释，模型解读的时间坐标不能跟着变。 */

const selectReviewSnapshotId = db.prepare('SELECT snapshot_id FROM reviews WHERE id = ?')

const selectSnapshotById = db.prepare('SELECT * FROM snapshots WHERE id = ?')

/* 某条快照之前最近的一条成功快照。排序和 computeSnapshotDiff 的 previous
   同一口径（created_at DESC, id DESC）——created_at 只到秒，
   同一秒落的两条快照只按时间排，返回哪条由查询计划决定 */
const selectSuccessBefore = db.prepare(`
  SELECT * FROM snapshots
  WHERE project_id = @projectId
    AND status = 'success'
    AND (created_at < @at OR (created_at = @at AND id < @id))
  ORDER BY created_at DESC, id DESC
  LIMIT 1
`)

function latestSuccessBefore(projectId: number, snapshot: SnapshotRow): SnapshotRow | null {
  const row = selectSuccessBefore.get({
    projectId,
    at: snapshot.created_at,
    id: snapshot.id,
  }) as SnapshotRow | undefined

  return row ?? null
}

const selectSnapshotCompletionRate = db.prepare(
  'SELECT completion_rate FROM snapshots WHERE id = ?',
)

/* 窗口起点那一刻的完成率，直接读快照表里采集时存下的那一列（见
   utils/review.ts 的 insertSnapshot）。

   为什么是这一列而不是反查历史任务：存量数据无法还原「那一刻」的权重和
   完成状态——completed_at 在完成被撤回时会清空，取消与否也只有当前值，
   反推出来的数会悄悄偏开，而模型会把偏差当成本周期的真实增量写进结论
   （铁律 7：证据不足宁可不给，不给错的起点）。这一列和 current 出自同一个
   calcCompletionRate、同一套权重口径，相减才是真实增量。

   取不到就 null：首次审查没有起点快照、老库里 2026-10-30 之前落的快照没记
   这一列、起点是失败快照（失败快照本来就不写这一列）。Prompt 据此只报当前值 */
function previousCompletionRate(startSnapshotId: number | null): number | null {
  if (startSnapshotId === null) return null

  const row = selectSnapshotCompletionRate.get(startSnapshotId) as
    { completion_rate: number | null } | undefined

  return row?.completion_rate ?? null
}

/* 跨度的可读说法。库里的 created_at 是 'YYYY-MM-DD HH:MM:SS' 的 UTC 文本。
   按分钟取整：几分钟的窗口常常出现（连点两次手动审查、定时和手动撞在一起），
   写成「0 天」会让模型以为没有窗口。

   两个参数必须是库里的 UTC 原文，不是 toLocalIn 之后的本地文本：
   两个绝对时刻相减与时区无关，而两个本地文本各自差一个可能不同的偏移
   （夏令时那天偏移会变），当 UTC 减就会多算或少算一小时。
   makeWindow 因此先算跨度、再转显示格式。

   按量级换单位后，模型直接引用这段文字，不做除法也不换单位：
   包里的数是服务端算好的，「不得计算 pack 没给的数」那条才守得住 */
function getDurationText(startTime: string, endTime: string): string | null {
  const start = parseUtcText(startTime)
  const end = parseUtcText(endTime)
  if (start === null || end === null) return null

  const diffMs = end.getTime() - start.getTime()
  const diffMins = Math.floor(diffMs / (1000 * 60))
  const diffHours = Math.floor(diffMins / 60)
  const diffDays = Math.floor(diffHours / 24)

  if (diffMins < 5) return '刚刚'
  if (diffMins < 60) return `过去 ${diffMins} 分钟内`
  if (diffHours < 24) return `过去 ${diffHours} 小时内`
  return `过去 ${diffDays} 天内`
}

/* 窗口的两种形态：给模型看的那份，以及查库用的 UTC 原文。
   查「本周期完成了哪些任务」要拿区间和 completed_at 比，而库里存的是 UTC；
   拿 toLocalIn 之后的本地文本去比，会在非 UTC 项目上整整错开一个时区偏移，
   且错得静默——照样返回一些任务，只是不是这一段里的 */
interface ReviewWindowResult {
  window: ReviewWindow
  startUtc: string | null
  endUtc: string | null
  /* 窗口起点对应的快照 id（首次审查为 null）。查「起点那一刻的完成率」
     按它去 snapshots 取 completion_rate；光有时间不够——
     同一秒可能落两条快照，时间文本分不开 */
  startSnapshotId: number | null
}

/* endTime 是库里的 UTC 原文；出口的两个时间都转成项目时区的本地时间。
   跨度用原文算（见 getDurationText），所以窗口起止和 duration_text
   不会因为时区或夏令时对不上 */
function makeWindow(
  from: SnapshotRow | null,
  endTime: string | null,
  triggerType: ReviewTrigger,
  timezone: string | null,
): ReviewWindowResult {
  return {
    startUtc: from === null ? null : from.created_at,
    endUtc: endTime,
    startSnapshotId: from === null ? null : from.id,
    window: {
      start_time: from === null ? null : toLocalIn(timezone, from.created_at),
      end_time: endTime === null ? null : toLocalIn(timezone, endTime),
      duration_text:
        from === null || endTime === null ? null : getDurationText(from.created_at, endTime),
      trigger_type: triggerType,
    },
  }
}

/* 本周期完成的任务。sql 侧按左开右闭的 completed_at 区间取，
   这里只把完成时刻转成本地时间——包里的时间只有一个坐标（铁律 9）。

   首次审查（startUtc 为 null）返回空数组：没有上一个周期，
   「本周期完成了什么」无从谈起；也不是「这轮什么都没完成」，
   是这句话本身不成立。Prompt 的 SOP 里有对应规则，两层一起挡 */
function toCompletedTasks(
  projectId: number,
  startUtc: string | null,
  endUtc: string | null,
  timezone: string | null,
): CompletedTaskEvidence[] {
  return selectTasksCompletedBetween(projectId, startUtc, endUtc).map((task) => ({
    source_id: `task:${task.id}`,
    title: task.title,
    completed_at: toLocalIn(timezone, task.completed_at),
  }))
}

/* 本周期完成的里程碑。和 toCompletedTasks 同一段区间、同一套空值规则：
   首次审查（startUtc 为 null）没有上一个周期，「本周期完成了什么」
   本身不成立，返回空数组；不是「这轮什么都没完成」 */
function toCompletedMilestones(
  projectId: number,
  startUtc: string | null,
  endUtc: string | null,
  timezone: string | null,
): CompletedMilestoneEvidence[] {
  if (startUtc === null || endUtc === null) return []

  const rows = selectCompletedMilestones.all(projectId, startUtc, endUtc) as {
    id: number
    title: string
    completed_at: string
  }[]

  return rows.map((row) => ({
    source_id: `milestone:${row.id}`,
    title: row.title,
    completed_at: toLocalIn(timezone, row.completed_at),
  }))
}

/* 正常审查的窗口：有两次成功快照时和 git_evidence.diff 覆盖同一段，
   只有一次（或一次都没有）时按首次审查处理，终点取最近一次快照（成功失败都算） */
function deriveWindow(
  diff: ReturnType<typeof computeSnapshotDiff>,
  latestRow: SnapshotRow | null,
  triggerType: ReviewTrigger,
  timezone: string | null,
): ReviewWindowResult {
  if (diff.previous !== null) {
    return makeWindow(diff.previous, diff.current.created_at, triggerType, timezone)
  }

  return makeWindow(null, latestRow?.created_at ?? null, triggerType, timezone)
}

/* 反馈重评继承父报告的窗口：拿父报告挂的那条快照，复原它当时的两端。

   为什么不直接复用当前 diff：父报告可能不是最新一份报告（比如之后又跑过
   一次定时审查），那时当前 diff 覆盖的已经是另一段，模型看到的「本周期」
   会和用户正在看的那份报告对不上。父报告在库里只留了 snapshot_id，
   按它倒推「当时的上一次成功快照」才是同一段。

   取不到父报告时返回 null，调用方回落到 deriveWindow——宁可窗口按当前值算，
   也不让整次重评失败 */
function inheritWindow(
  projectId: number,
  parentReviewId: number,
  triggerType: ReviewTrigger,
  timezone: string | null,
): ReviewWindowResult | null {
  const review = selectReviewSnapshotId.get(parentReviewId) as { snapshot_id: number } | undefined
  if (review === undefined) return null

  const parent = selectSnapshotById.get(review.snapshot_id) as SnapshotRow | undefined
  if (parent === undefined) return null

  if (parent.status === 'success') {
    return makeWindow(
      latestSuccessBefore(projectId, parent),
      parent.created_at,
      triggerType,
      timezone,
    )
  }

  /* 父报告评的是失败快照：当时 diff 指向它之前最近的一条成功快照，
     窗口终点跟 diff 走；连成功快照都没有时，当天按「首次审查」处理，
     终点取 latest_snapshot，也就是这条失败快照本身 */
  const lastSuccess = latestSuccessBefore(projectId, parent)
  if (lastSuccess === null) {
    return makeWindow(null, parent.created_at, triggerType, timezone)
  }

  const previous = latestSuccessBefore(projectId, lastSuccess)
  if (previous === null) {
    return makeWindow(null, parent.created_at, triggerType, timezone)
  }

  return makeWindow(previous, lastSuccess.created_at, triggerType, timezone)
}

export interface BuildPackOptions {
  /* 这次 pack 为哪种审查组装。默认 manual：debug-pack、脚本这类
     没有触发来源的调用方，不做成必填 */
  triggerType?: ReviewTrigger
  /* triggerType = 'feedback' 时指向被反馈的那份报告，用来继承时间窗口 */
  parentReviewId?: number | null
}

/* 组装一次评估的 Evidence Pack。
   项目不存在时抛异常，不返回一份空包：空的 project_info 会让模型
   对这个项目的计划按「什么都没有」判断，而真实情况是「项目没了」。 */
export async function buildEvidencePack(
  projectId: number,
  options: BuildPackOptions = {},
): Promise<EvidencePack> {
  /* 一次取定「现在」，后面所有时间字段都以它为准 */
  const now = new Date()

  const project = selectProject.get(projectId) as ProjectPackRow | undefined
  if (!project) throw new Error(`项目不存在：${projectId}`)

  const today = todayIn(project.timezone, now)
  const timezone = project.timezone

  /* FR-10：null 按默认值处理（老库 / 缺列时视为分享）。
     share_code_content / share_remote_status 本期没有对应采集能力，
     不参与组装；它们不会让任何新数据进包。 */
  const sharePlan = project.share_plan !== 0
  const shareGitMeta = project.share_git_meta !== 0

  /* 最近一条快照，成功失败都算；上一次成功快照只在 latest 失败时给出。
     两者分开是规范 2.6 的要求：失败快照不能把上一次成功的数据
     伪装成当前状态，Prompt 要能明确说出「本次无有效 Git 数据」 */
  const latestRow = getLatestSnapshot(projectId)
  const diff = computeSnapshotDiff(projectId)
  const latestSuccess =
    latestRow !== null && latestRow.status === 'failed' && diff.current !== null
      ? toSnapshotEvidence(diff.current, timezone)
      : null

  /* 外部证据优先取最近一条带 PR 数据的快照。最近一条是 failed 时
     （没拉到），退回上一次成功的快照——和 last_success_snapshot 同一口径，
     模型能同时看到「本次采集失败」和「上一次的 PR 状态」 */
  /* 外部平台 PR 元数据归在 share_git_meta 下：它就是外部项目的
     Git / PR 元数据。关掉 Git 开关时，PR 标题和状态也不发。 */
  const externalRow = shareGitMeta
    ? latestRow !== null && latestRow.external_data !== null
      ? latestRow
      : diff.current
    : null

  const triggerType = options.triggerType ?? 'manual'
  const windowResult =
    (triggerType === 'feedback' && options.parentReviewId != null
      ? inheritWindow(projectId, options.parentReviewId, triggerType, timezone)
      : null) ?? deriveWindow(diff, latestRow, triggerType, timezone)

  /* 完成的任务和 review_window 用同一段区间（同一份 UTC 原文），
     不是另算一个窗口：模型在结论里引用「本周期完成」时，
     那份清单必须正好落在它看到的 review_window 里 */
  const completedTasks = sharePlan
    ? toCompletedTasks(projectId, windowResult.startUtc, windowResult.endUtc, timezone)
    : []
  const completedMilestones = sharePlan
    ? toCompletedMilestones(projectId, windowResult.startUtc, windowResult.endUtc, timezone)
    : []

  /* 计划只查一次库：大盘统计和核心任务漏斗从同一份任务行算出来。
     拆成两次查，统计里的「进行中 12 个」和列表里数出来的 11 个会对不上，
     而这种不一致从输出上看完全合理，事后查不出来（见 selectValidTasks） */
  const plan = sharePlan ? buildPlan(projectId, today, timezone) : null

  const pack: EvidencePack = {
    meta: {
      pack_version: PACK_VERSION,
      /* 和包里其余时间同一口径：项目时区的本地时间（见 utils/time.ts 的
         toLocalIn）。留下一个 UTC 的 generated_at，模型就可能拿它和
         local_now 相减，得出「系统时间不一致」这类和项目无关的结论 */
      generated_at: toLocalIn(timezone, utcNowText(now)),
      /* 先给空数组，组装完再按包里真实有的内容推（见 deriveDataScope） */
      data_scope: [],
      review_window: windowResult.window,
    },
    project_info: {
      project_id: project.id,
      name: project.name,
      /* 分支名也是 Git 元数据：关掉 share_git_meta 时不发 */
      branch: shareGitMeta ? project.branch : null,
      timezone: project.timezone ?? 'UTC',
      local_now: localNowIn(project.timezone, now),
    },
    plan_snapshot:
      plan === null
        ? null
        : {
            /* 大盘统计在前、核心任务在后：模型先知道项目体量，再看漏斗筛出的
         那 10~15 条。几百个任务的项目靠这两个字段分工，不把清单全发出去 */
            stats: plan.stats,
            /* previous 的起点取 windowResult.startSnapshotId，不用
         diff.from.source_id：正常审查两者是同一条成功快照，但反馈重评
         继承的是父报告的窗口（inheritWindow），此时 diff.from 已经是另一段
         区间——拿它算 previous，模型会写出「完成率由 X% 提升至 Y%」，
         而这句话覆盖的时间并不是它正在描述的 review_window。
         previous 和 review_window 必须同一个起点 */
            completion_rate: {
              current: calcCompletionRate(projectId),
              previous: previousCompletionRate(windowResult.startSnapshotId),
            },
            recently_completed: completedTasks,
            recently_completed_milestones: completedMilestones,
            milestones: toPlanMilestones(projectId, today, timezone, plan.milestoneCounts),
            /* 漏斗筛出的核心任务，不是全集；全量口径看上面的 stats */
            tasks: plan.tasks,
          },
    git_evidence: shareGitMeta
      ? {
          latest_snapshot: latestRow === null ? null : toSnapshotEvidence(latestRow, timezone),
          last_success_snapshot: latestSuccess,
          /* null 只留给「一条快照都没有」。有过失败快照但没有成功快照时，
         返回 status: 'no_records' 的对象——「采过但没成功」和「从没采过」
         是两种不同的情况，模型要靠这个区分该说「无有效 Git 数据」
         还是「从未审查」（规范 2.6） */
          diff: latestRow === null ? null : toDiffEvidence(diff, timezone),
        }
      : null,
    external_evidence: externalRow === null ? null : toExternalEvidence(externalRow, timezone),
    /* 提醒读 reminders 表里当前的待处理行（规范 2.3）。
       runReview 在调评估之前已经 syncReminders，所以这里拿到的是
       刚刚按本次快照重新核对过的那一份 */
    system_reminders: filterReminders(
      listPendingReminderEvidence(projectId),
      sharePlan,
      shareGitMeta,
    ),
    /* 纠错大多是「这个任务为什么停」的解释，带任务上下文；没有计划授权时
       不发，避免从纠错文本里把任务名漏出去 */
    user_corrections: sharePlan ? toCorrections(projectId, timezone) : [],
  }

  pack.meta.data_scope = deriveDataScope(pack)

  /* 脱敏必须放在出口，且只有这一处（铁律 8）。
     逐个组装函数各洗一遍的话，新加字段时忘掉一处就漏出去了；
     放在 return 前，pack 只要离开这个函数就是干净的。
     data_scope 先推再洗：它只看结构里有没有某类数据，不看内容 */
  return redactSensitiveData(pack)
}
