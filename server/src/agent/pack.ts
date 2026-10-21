import { db } from '../db'
import { computeSnapshotDiff } from '../utils/diffs'
import { computeReminders } from '../utils/reminders'
import { getLatestSnapshot } from '../utils/snapshots'
import { calcCompletionRate } from '../utils/stats'
import { daysUntil, localNowIn, todayIn, utcNowText } from '../utils/time'
import type { SnapshotRow } from '../utils/response'
import type {
  CommitEvidence,
  CorrectionEvidence,
  DataScope,
  EvidencePack,
  MilestoneStatus,
  PlanMilestone,
  PlanTask,
  SnapshotDiffEvidence,
  SnapshotEvidence,
  TaskStatus,
} from './types'

/* Evidence Pack 组装器。契约见 docs/Agent设计规范.md 第二节。
   只读数据库，不调采集、不调 HTTP 接口、不写库。所有能算的数字
   （完成率、天数差、变更数量）都在这里算好再放进去——模型不参与算数，
   就不会算错，也不会拿它算出来的数字反驳真相（规范 2.1）。

   数据缺失一律用 null 或 []：没有快照和「0 个提交」是两回事，
   合并成一个会让模型把「还没审查过」读成「仓库没活动」（规范 2.1 / 2.6）。 */

const PACK_VERSION = '1.0' as const

/* 全部数据类别。FR-10 的「用户可配置发送范围」还没做，先把默认值
   （全开）固定在一处，接配置时只改这里 */
const FULL_DATA_SCOPE: DataScope[] = [
  'project',
  'plan',
  'done_criteria',
  'git_meta',
  'commit_subject',
  'reminders',
  'corrections',
]

/* 数量上限（规范 2.5）。超限按固定优先级取，不随机截断 */
const MILESTONE_LIMIT = 20
const TASK_LIMIT = 50
const SNAPSHOT_COMMIT_LIMIT = 5
const DIFF_COMMIT_LIMIT = 5
const CORRECTION_LIMIT = 3

/* 项目本身那几项。branch / timezone 在库里都允许 NULL（建表时只给了
   DEFAULT，没有 NOT NULL），所以类型写成可空，出口再兜住 */
interface ProjectPackRow {
  id: number
  name: string
  branch: string | null
  timezone: string | null
}

interface MilestoneRow {
  id: number
  title: string
  status: string
  due_date: string | null
  done_criteria: string | null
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
  updated_at: string
}

interface CorrectionRow {
  id: number
  task_id: number | null
  content: string
  created_at: string
}

const selectProject = db.prepare(`
  SELECT id, name, branch, timezone FROM projects WHERE id = ?
`)

/* 未完成的里程碑，按到期日升序、无日期的排最后（和 utils/milestones.ts
   同一种排序：没日期谈不上「最近」，不能盖过有日期的）。
   id ASC 兜底同一天的多条（CLAUDE.md 第八节） */
const selectPendingMilestones = db.prepare(`
  SELECT id, title, status, due_date, done_criteria, updated_at
  FROM milestones
  WHERE project_id = ? AND status <> 'done'
  ORDER BY due_date IS NULL, due_date ASC, id ASC
  LIMIT ?
`)

const countPendingMilestones = db.prepare(`
  SELECT COUNT(*) AS count FROM milestones
  WHERE project_id = ? AND status <> 'done'
`)

/* 只带还没结束的任务。done 是已经发生的事实：完成率里已经算过
   （utils/stats.ts），要交代「上一周期做完了什么」有 diff.tasks_completed，
   再发一遍只占 token，还会诱导模型把「做完了什么」当成「接下来做什么」。
   blocked 必须留着——它是风险判断最直接的证据，且不触发 stale_task 提醒，
   丢掉之后模型就完全看不到阻塞（规范 2.3 / 2.5）。cancelled 同样不带。
   超限时的取舍顺序（规范 2.5）：in_progress → blocked → not_started，
   同类按 updated_at DESC；id DESC 兜住同一秒的多条 */
const selectPlanTasks = db.prepare(`
  SELECT id, milestone_id, title, status, weight, due_date, done_criteria,
         updated_at
  FROM tasks
  WHERE project_id = ? AND status IN ('in_progress', 'not_started', 'blocked')
  ORDER BY
    CASE status
      WHEN 'in_progress' THEN 0
      WHEN 'blocked' THEN 1
      ELSE 2
    END,
    updated_at DESC,
    id DESC
  LIMIT ?
`)

const countPlanTasks = db.prepare(`
  SELECT COUNT(*) AS count FROM tasks
  WHERE project_id = ? AND status IN ('in_progress', 'not_started', 'blocked')
`)

/* created_at 只到秒，同一秒内的两条靠 id DESC 兜底（CLAUDE.md 第八节） */
const selectRecentCorrections = db.prepare(`
  SELECT id, task_id, content, created_at FROM corrections
  WHERE project_id = ?
  ORDER BY created_at DESC, id DESC
  LIMIT ?
`)

const countCorrections = db.prepare(
  'SELECT COUNT(*) AS count FROM corrections WHERE project_id = ?'
)

/* 超过上限要能诊断（规范 2.5），但被截断的数量不进 pack：
   那是服务端的事，模型不需要，知道了反而可能写进结论里。
   只在真的可能截断时（取满了）才数一次总数，平常不多一次查询 */
function warnIfTruncated(
  label: string,
  returned: number,
  limit: number,
  total: () => number,
  projectId: number
): void {
  if (returned < limit) return
  const count = total()
  if (count <= limit) return
  console.log(
    `[Agent] 项目 ${projectId} 的${label}共 ${count} 条，Evidence Pack 只带前 ${limit} 条`
  )
}

/* 提交行是 git log --oneline 的输出：「短 hash + 空格 + 标题」。
   引用键取前 7 位，和 M2 的 commitKey 同一口径（规范 2.4）：
   hash 的缩写长度不固定，整行字符串不能稳定做引用键 */
function toCommitEvidence(line: string): CommitEvidence {
  const key = line.slice(0, 7)
  return { source_id: `commit:${key}`, key, subject: commitSubject(line) }
}

function commitSubject(line: string): string {
  const separator = line.indexOf(' ')
  return separator === -1 ? line : line.slice(separator + 1).trim()
}

/* snapshots 的两列 JSON 在库里是字符串（CLAUDE.md 第三节）。
   这里直接让 JSON.parse 抛：这两列只由采集路径写入，解析不了说明库被
   外部改过。把坏数据当成空数组，等于告诉模型「这个仓库没有变更」——
   错得比让整次评估不可用更隐蔽 */
function parseJsonLines(raw: string | null): string[] | null {
  return raw === null ? null : (JSON.parse(raw) as string[])
}

function toSnapshotEvidence(row: SnapshotRow): SnapshotEvidence {
  const commits = parseJsonLines(row.recent_commits) ?? []
  const changedFiles = parseJsonLines(row.changed_files)

  return {
    source_id: `snapshot:${row.id}`,
    status: row.status,
    captured_at: row.created_at,
    branch: row.branch,
    head: row.head,
    /* 采集本身存了 20 条，这里只取最新的 5 条：够看出最近在动什么，
       又不至于让 pack 体积失控（规范 2.5） */
    commits: commits.slice(0, SNAPSHOT_COMMIT_LIMIT).map(toCommitEvidence),
    changed_files_count: changedFiles === null ? null : changedFiles.length,
    untracked_count: row.untracked_count,
    error_message: row.error_message,
  }
}

/* 差异的外形和 GET /api/projects/:id/diffs 同口径，但由 utils/diffs.ts
   直接查库算出来，不经过 HTTP（规范 2.3 / 2.8）。
   baseline 时 from 明确是 null 而不是复制 current：模型要靠这个区分
   「没有上一次」和「上一次和这次一样」 */
function toDiffEvidence(diff: ReturnType<typeof computeSnapshotDiff>): SnapshotDiffEvidence {
  const from: SnapshotDiffEvidence['from'] = diff.previous
    ? {
        source_id: `snapshot:${diff.previous.id}`,
        captured_at: diff.previous.created_at,
      }
    : { source_id: null, captured_at: null }

  const to: SnapshotDiffEvidence['to'] = diff.current
    ? {
        source_id: `snapshot:${diff.current.id}`,
        captured_at: diff.current.created_at,
      }
    : null

  return {
    status: diff.status,
    from,
    to,
    /* 最多 5 条，完整数量单列一个字段，模型不会把「只看到 5 条」
       读成「只新增了 5 条」 */
    commits_added: diff.commits_added.slice(0, DIFF_COMMIT_LIMIT).map(toCommitEvidence),
    commits_added_count: diff.commits_added.length,
    changed_files_added_count: diff.changed_files_added.length,
    changed_files_removed_count: diff.changed_files_removed.length,
    branch_changed: diff.branch_changed,
    old_branch: diff.previous?.branch ?? null,
    new_branch: diff.current?.branch ?? null,
    tasks_completed: diff.tasks_completed.map((task) => ({
      source_id: `task:${task.id}`,
      title: task.title,
    })),
    tasks_added_count: diff.tasks_added_count,
  }
}

function toPlanMilestones(projectId: number, today: string): PlanMilestone[] {
  const rows = selectPendingMilestones.all(
    projectId,
    MILESTONE_LIMIT
  ) as MilestoneRow[]

  warnIfTruncated(
    '未完成里程碑',
    rows.length,
    MILESTONE_LIMIT,
    () =>
      (countPendingMilestones.get(projectId) as { count: number }).count,
    projectId
  )

  return rows.map((row) => ({
    source_id: `milestone:${row.id}`,
    title: row.title,
    /* 状态白名单在写入端（routes/milestones.ts），这里只做类型收窄 */
    status: row.status as MilestoneStatus,
    due_date: row.due_date,
    days_left:
      row.due_date === null ? null : daysUntil(today, row.due_date),
    done_criteria: row.done_criteria,
    updated_at: row.updated_at,
  }))
}

function toPlanTasks(projectId: number, today: string): PlanTask[] {
  const rows = selectPlanTasks.all(projectId, TASK_LIMIT) as TaskRow[]

  warnIfTruncated(
    '未结束任务',
    rows.length,
    TASK_LIMIT,
    () => (countPlanTasks.get(projectId) as { count: number }).count,
    projectId
  )

  return rows.map((row) => ({
    source_id: `task:${row.id}`,
    /* 里程碑被删后任务的 milestone_id 会置 NULL（db.ts），这里跟着是 null */
    milestone_id:
      row.milestone_id === null ? null : `milestone:${row.milestone_id}`,
    title: row.title,
    status: row.status as TaskStatus,
    weight: row.weight,
    due_date: row.due_date,
    days_left:
      row.due_date === null ? null : daysUntil(today, row.due_date),
    done_criteria: row.done_criteria,
    updated_at: row.updated_at,
  }))
}

/* 用户纠错，最近 3 条。content 的脱敏在 security/ 做（规范 2.1），
   组装器不判断什么算敏感——两处各判一套，漏一处就会原样发出去 */
function toCorrections(projectId: number): CorrectionEvidence[] {
  const rows = selectRecentCorrections.all(
    projectId,
    CORRECTION_LIMIT
  ) as CorrectionRow[]

  warnIfTruncated(
    '用户纠错',
    rows.length,
    CORRECTION_LIMIT,
    () => (countCorrections.get(projectId) as { count: number }).count,
    projectId
  )

  return rows.map((row) => ({
    source_id: `correction:${row.id}`,
    task_id: row.task_id === null ? null : `task:${row.task_id}`,
    content: row.content,
    created_at: row.created_at,
  }))
}

/* 组装一次评估的 Evidence Pack。
   项目不存在时抛异常，不返回一份空包：空的 project_info 会让模型
   对这个项目的计划按「什么都没有」判断，而真实情况是「项目没了」。 */
export async function buildEvidencePack(
  projectId: number
): Promise<EvidencePack> {
  /* 一次取定「现在」，后面所有时间字段都以它为准：
     local_now、utc_now 和 generated_at 各自 new Date() 的话，
     跨分钟的边界上会出现三个互相差一分钟的时间戳 */
  const now = new Date()

  const project = selectProject.get(projectId) as ProjectPackRow | undefined
  if (!project) throw new Error(`项目不存在：${projectId}`)

  const today = todayIn(project.timezone, now)

  /* 最近一条快照，成功失败都算；上一次成功快照只在 latest 失败时给出。
     两者分开是规范 2.6 的要求：失败快照不能把上一次成功的数据
     伪装成当前状态，Prompt 要能明确说出「本次无有效 Git 数据」 */
  const latestRow = getLatestSnapshot(projectId)
  const diff = computeSnapshotDiff(projectId)
  const latestSuccess =
    latestRow !== null && latestRow.status === 'failed' && diff.current !== null
      ? toSnapshotEvidence(diff.current)
      : null

  return {
    meta: {
      pack_version: PACK_VERSION,
      generated_at: now.toISOString(),
      data_scope: [...FULL_DATA_SCOPE],
    },
    project_info: {
      project_id: project.id,
      name: project.name,
      branch: project.branch,
      timezone: project.timezone ?? 'UTC',
      local_now: localNowIn(project.timezone, now),
      utc_now: utcNowText(now),
    },
    plan_snapshot: {
      completion_rate: calcCompletionRate(projectId),
      milestones: toPlanMilestones(projectId, today),
      tasks: toPlanTasks(projectId, today),
    },
    git_evidence: {
      latest_snapshot: latestRow === null ? null : toSnapshotEvidence(latestRow),
      last_success_snapshot: latestSuccess,
      /* null 只留给「一条快照都没有」。有过失败快照但没有成功快照时，
         返回 status: 'no_records' 的对象——「采过但没成功」和「从没采过」
         是两种不同的情况，模型要靠这个区分该说「无有效 Git 数据」
         还是「从未审查」（规范 2.6） */
      diff: latestRow === null ? null : toDiffEvidence(diff),
    },
    /* 提醒直接复用路由那一套计算（规范 2.3），source_id 已经在那边生成好 */
    system_reminders: computeReminders(projectId),
    user_corrections: toCorrections(projectId),
  }
}
