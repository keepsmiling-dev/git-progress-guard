import { db } from '../db'
import { redactSensitiveData } from '../security/redact'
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

   数据缺失一律用 null 或 []：没有快照和「0 个提交」是两回事，
   合并成一个会让模型把「还没审查过」读成「仓库没活动」（规范 2.1 / 2.6）。 */

const PACK_VERSION = '1.0' as const

/* 数量上限（规范 2.5）。超限按固定优先级取，不随机截断 */
const MILESTONE_LIMIT = 20
const TASK_LIMIT = 50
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

/* 只带还没结束的任务。
   超限时的取舍顺序（规范 2.5）：in_progress → blocked → not_started  */
const selectPlanTasks = db.prepare(`
  SELECT id, milestone_id, title, status, weight, due_date, done_criteria,
         assignee, updated_at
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

/* 快照记录转成agent的证据对象。
   快照里的 recent_commits 是最近 20 条历史，跨多个周期，不是「本周期新增」。
   发出去会让模型把旧账当成本周期证据（出现过「本周期无新增提交」和
   三条 commit 事实并列的自相矛盾），所以 commits 一律给空数组：
   提交证据只能来自 diff.commits_added，口径唯一。 */
function toSnapshotEvidence(row: SnapshotRow): SnapshotEvidence {
  const changedFiles = parseJsonLines(row.changed_files)

  return {
    source_id: `snapshot:${row.id}`,
    status: row.status,
    captured_at: row.created_at,
    branch: row.branch,
    head: row.head,
    commits: [],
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
    /* 选填，没填就是 null。模型靠它决定建议里要不要点名到人 */
    assignee: row.assignee,
    updated_at: row.updated_at,
  }))
}

/* 用户纠错，最近 3 条。content 的脱敏在 security/redact.ts 做（规范 2.1），
   且只在 buildEvidencePack 出口统一做一次：组装器不判断什么算敏感——
   两处各判一套，漏一处就会原样发出去 */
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

/* pack 顶层有没有某个字段，且不是 null。
   code_content / remote_status 现在 types.ts 里都没有：代码内容受铁律 8
   限制一律不发，远端状态要等 M2.5。这里不做成写死的 false——哪天 pack
   真的带上了这两个字段，data_scope 自动多一项，报告页那行跟着变绿 */
function hasPackField(pack: EvidencePack, field: string): boolean {
  const value = (pack as unknown as Record<string, unknown>)[field]
  return value !== undefined && value !== null
}

/* 按包里真实装了什么推 data_scope，不写死一份「全开」清单：
   没提交的仓库不该在报告页显示「已读取」。
   顺序和报告页「本次使用的数据」四行的顺序一致（ReportDetailView） */
function deriveDataScope(pack: EvidencePack): DataScope[] {
  const scope: DataScope[] = []

  /* 计划：真带了任务或里程碑才算。一个只有 completion_rate 的空计划
     说明项目还没建计划，谈不上「读了计划」 */
  if (
    pack.plan_snapshot.milestones.length > 0 ||
    pack.plan_snapshot.tasks.length > 0
  ) {
    scope.push('plan')
  }

  /* Git 元数据：快照和差异任一存在都算。两者都是 null 只发生在
     「从没审查过」，这时模型手里没有任何 Git 数据 */
  if (
    pack.git_evidence.latest_snapshot !== null ||
    pack.git_evidence.diff !== null
  ) {
    scope.push('git_meta')
  }

  if (hasPackField(pack, 'code_content')) scope.push('code_content')
  if (hasPackField(pack, 'remote_status')) scope.push('remote_status')

  return scope
}

/* 组装一次评估的 Evidence Pack。
   项目不存在时抛异常，不返回一份空包：空的 project_info 会让模型
   对这个项目的计划按「什么都没有」判断，而真实情况是「项目没了」。 */
export async function buildEvidencePack(
  projectId: number
): Promise<EvidencePack> {
  /* 一次取定「现在」，后面所有时间字段都以它为准 */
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

  const pack: EvidencePack = {
    meta: {
      pack_version: PACK_VERSION,
      generated_at: now.toISOString(),
      /* 先给空数组，组装完再按包里真实有的内容推（见 deriveDataScope） */
      data_scope: [],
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

  pack.meta.data_scope = deriveDataScope(pack)

  /* 脱敏必须放在出口，且只有这一处（铁律 8）。
     逐个组装函数各洗一遍的话，新加字段时忘掉一处就漏出去了；
     放在 return 前，pack 只要离开这个函数就是干净的。
     data_scope 先推再洗：它只看结构里有没有某类数据，不看内容 */
  return redactSensitiveData(pack)
}
