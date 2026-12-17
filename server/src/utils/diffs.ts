import { db } from '../db'
import { parseCommitLine } from '../git/commitLine'
import type { SnapshotRow } from './response'

/* 快照差异的计算。原先整段写在 routes/diffs.ts 里，M3 的 Evidence Pack
   也要同一份结果（docs/Agent设计规范.md 2.3：与 GET /api/projects/:id/diffs
   同口径），所以挪到 utils/：路由把结果映射成 HTTP 响应，pack 直接拿结构化结果。

   为什么不让 pack 去请求自己的 HTTP 接口：服务端自己取数，不必为了拿数据
   绕一圈 HTTP，也避免了「组装时又请求一次、中间数据变了」的口径不一致。 */

/* 最近两条成功快照。只比成功快照 */
const selectRecentSuccess = db.prepare(`
  SELECT * FROM snapshots
  WHERE project_id = ? AND status = 'success'
  ORDER BY created_at DESC, id DESC
  LIMIT 2
`)

/* 区间内完成的任务。判据是 completed_at 落在区间内且当前状态为 done。

   2026-10-30 之前用的是 updated_at：那是当时没有完成时刻可用的近似，
   偏差很实在——早就完成的任务只要在区间内改了标题（或任何字段），
   updated_at 就会落到区间里，被重复算成「本周期又完成了一次」；
   反过来，完成又撤回、再完成，也分辨不出来。现在 tasks.completed_at
   由 PUT /api/tasks/:id 在 not done → done 那一次迁移里写入，
   是真正的完成时刻，这类误判从根上没有了。

   区间取左开右闭：上一次快照那一刻完成的任务已经算在上一轮，
   这一轮只数那之后到这次快照为止完成的 */
const selectCompletedTasks = db.prepare(`
  SELECT id, title, completed_at FROM tasks
  WHERE project_id = ?
    AND status = 'done'
    AND completed_at > ?
    AND completed_at <= ?
  ORDER BY completed_at ASC, id ASC
`)

/* 按 UTC 区间取完成的任务，给 Evidence Pack 复用同一份 SQL。
   两端任一为 null（首次审查没有起点）就返回空数组，不拼一条
   `completed_at > NULL` 的查询——那在 SQL 里恒为 NULL，静默返回空，
   看起来对、理由却是错的 */
export function selectTasksCompletedBetween(
  projectId: number,
  startUtc: string | null,
  endUtc: string | null,
): DiffTask[] {
  if (startUtc === null || endUtc === null) return []
  return selectCompletedTasks.all(projectId, startUtc, endUtc) as DiffTask[]
}

/* 两次快照之间新建的任务。同样左开右闭 */
const countAddedTasks = db.prepare(`
  SELECT COUNT(*) AS count FROM tasks
  WHERE project_id = ?
    AND created_at > ?
    AND created_at <= ?
`)

/* 两次快照之间的任务状态变化（FR-04）。审计表只增不改，
   记录发生在每次状态真的变化的 UPDATE 里；这里按项目 + 任务 +
   status 字段查询。任务后来被删掉时标题回退为 #id，历史差异仍可读 */
const selectTaskStatusChanges = db.prepare(`
  SELECT a.entity_id AS task_id,
         t.title AS title,
         a.old_value AS old_status,
         a.new_value AS new_status
  FROM audit_logs a
  LEFT JOIN tasks t ON t.id = a.entity_id AND t.project_id = a.project_id
  WHERE a.project_id = ?
    AND a.entity_type = 'task'
    AND a.field_changed = 'status'
    AND a.created_at > ?
    AND a.created_at <= ?
  ORDER BY a.created_at ASC, a.id ASC
`)

interface TaskStatusChangeRow {
  task_id: number
  title: string | null
  old_status: string | null
  new_status: string | null
}

/* 解析 json 成 js 数组 */
function parseJsonArray(raw: string | null): string[] {
  if (raw === null) return []
  return JSON.parse(raw) as string[]
}

/* 提交行的比对键。同一条提交的内容固定，但 hash 的缩写长度不是固定的
   （git 遇到前缀歧义会自己加长），所以不整行比，只取前 7 位——那是
   hash 前缀，同一条提交怎么缩写都落在同一段。

   行的解析交给 git/commitLine.ts：2026-11-04 起采集格式变成 Tab 分隔的
   四段，旧快照还是 --oneline 的两段，解析器两种都认。这里只关心 hash */
function commitKey(line: string): string {
  return parseCommitLine(line).hash.slice(0, 7)
}

/* 在 current 里、但不在 previous 里的项 */
function addedIn(current: string[], previous: string[], key: (item: string) => string): string[] {
  const seen = new Set(previous.map(key))
  return current.filter((item) => !seen.has(key(item)))
}

export interface DiffTask {
  id: number
  title: string
  /* 完成时刻的 UTC 原文（'YYYY-MM-DD HH:mm:ss'）。HTTP 接口不往外发
     （routes/diffs.ts 只取 id / title），Evidence Pack 要拿它转成本地时间，
     让模型知道「什么时候完成的」，而不是只知道「这个周期里完成了」 */
  completed_at: string
}

export interface DiffTaskStatusChange {
  task_id: number
  title: string
  old_status: string
  new_status: string
}

/* 两种快照的公共部分。status 是判别式，两种消费者靠它决定怎么渲染：
   no_records 什么都不显示，baseline 只显示「首次审查，暂无趋势」，
   diff 才展示新增提交和任务变化 */
interface DiffBase {
  commits_added: string[] // 原始 oneline 行，交给调用方决定怎么呈现
  changed_files_added: string[]
  changed_files_removed: string[]
  branch_changed: boolean
  tasks_completed: DiffTask[]
  /* 区间内全部任务状态变化；同一任务的 done 与 tasks_completed 去重，
     不重复统计 */
  task_status_changes: DiffTaskStatusChange[]
  tasks_added_count: number
}

export type SnapshotDiff =
  | ({ status: 'no_records'; current: null; previous: null } & DiffBase)
  | ({ status: 'baseline'; current: SnapshotRow; previous: null } & DiffBase)
  | ({ status: 'diff'; current: SnapshotRow; previous: SnapshotRow } & DiffBase)

function emptyBase(): DiffBase {
  return {
    commits_added: [],
    changed_files_added: [],
    changed_files_removed: [],
    branch_changed: false,
    tasks_completed: [],
    task_status_changes: [],
    tasks_added_count: 0,
  }
}

/* 最近两条成功快照的差异。没有成功快照不是错误：项目刚建、还没审查过
   是正常状态，返回 status: 'no_records' 让调用方按状态渲染，
   不用把「没数据」当异常处理 */
export function computeSnapshotDiff(projectId: number): SnapshotDiff {
  /* 倒序，所以 [0] 是最新（current）、[1] 是上一次（previous）。
     「上一次」比较新，保证 baseline 只出现在真正只有一条成功快照时 */
  const rows = selectRecentSuccess.all(projectId) as SnapshotRow[]
  const current = rows[0] ?? null
  const previous = rows[1] ?? null

  if (!current) {
    return { status: 'no_records', current: null, previous: null, ...emptyBase() }
  }

  if (!previous) {
    return {
      status: 'baseline',
      current,
      previous: null,
      ...emptyBase(),
    }
  }

  const currentCommits = parseJsonArray(current.recent_commits)
  const previousCommits = parseJsonArray(previous.recent_commits)
  const currentFiles = parseJsonArray(current.changed_files)
  const previousFiles = parseJsonArray(previous.changed_files)

  /* 任务变化同样只看这两条快照之间的窗口。时间在库里是
     "YYYY-MM-DD HH:MM:SS" 的 UTC 文本，同一格式下字典序即时间序 */
  /* 带上 id：M3 的 Evidence Pack 要拿 `task:<id>` 做证据引用，
     只有标题的话重名任务分不清，也没法进白名单（docs/Agent设计规范.md 2.4） */
  const completedTasks = selectTasksCompletedBetween(
    projectId,
    previous.created_at,
    current.created_at,
  )
  const addedTasks = countAddedTasks.get(projectId, previous.created_at, current.created_at) as {
    count: number
  }

  /* 任务状态变化：包括进行中 → 受阻、未开始 → 进行中、取消等。
     已列入 tasks_completed 的 done 动作不再重复出现在状态变化里；
     状态变化记录本身按时间正序，同批多条也保持发生顺序 */
  const completedIds = new Set(completedTasks.map((task) => task.id))
  const statusChanges = (
    selectTaskStatusChanges.all(
      projectId,
      previous.created_at,
      current.created_at,
    ) as TaskStatusChangeRow[]
  )
    .map((row) => ({
      task_id: row.task_id,
      title: row.title ?? `#${row.task_id}`,
      old_status: row.old_status ?? '',
      new_status: row.new_status ?? '',
    }))
    .filter((row) => !(row.new_status === 'done' && completedIds.has(row.task_id)))

  return {
    status: 'diff',
    current,
    previous,
    commits_added: addedIn(currentCommits, previousCommits, commitKey),
    /* 变更文件用整行比：porcelain 行里带着状态码，同一个文件从
       「已修改」变成「已暂存」会算成一进一出，这正是两次快照之间
       实际发生的变化，不该被路径抹平 */
    changed_files_added: addedIn(currentFiles, previousFiles, (item) => item),
    changed_files_removed: addedIn(previousFiles, currentFiles, (item) => item),
    branch_changed: current.branch !== previous.branch,
    tasks_completed: completedTasks,
    task_status_changes: statusChanges,
    tasks_added_count: addedTasks.count,
  }
}
