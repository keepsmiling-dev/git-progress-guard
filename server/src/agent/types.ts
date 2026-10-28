/* Evidence Pack 的类型定义，契约见 docs/Agent设计规范.md 2.2。 */

export type TaskStatus =
  | 'not_started'
  | 'in_progress'
  | 'blocked'
  | 'done'
  | 'cancelled'

export type MilestoneStatus = 'not_started' | 'in_progress' | 'done'

/** 证据引用命名空间，与白名单共用一份定义 */
export type SourceId =
  | `task:${number}`
  | `milestone:${number}`
  | `snapshot:${number}`
  | `correction:${number}`
  | `commit:${string}` // 7 位短 hash

/** 本次实际发送的数据类别，写入 reviews.data_scope，前端原样展示。
    由 pack.ts 按包里真实有的实体推出来（deriveDataScope），不是固定清单 */
export type DataScope =
  | 'plan' // 计划与任务：里程碑、任务的标题、状态、权重、日期、完成标准
  | 'git_meta' // 分支、HEAD、变更数量、提交标题（不含正文）
  | 'code_content' // 仓库代码内容（铁律 8：当前一律不发）
  | 'remote_status' // 远端仓库状态（M2.5：当前 pack 里还没有这个字段）

export interface EvidencePack {
  meta: {
    pack_version: '1.0'
    generated_at: string // UTC，ISO 8601
    // 用户可配置的发送范围（FR-10）。被关掉的类别整个不出现，且要记进 data_scope
    data_scope: DataScope[]
  }

  project_info: {
    project_id: number
    name: string
    branch: string | null // projects.branch，观察分支
    timezone: string // IANA，如 'Asia/Shanghai'
    local_now: string // 项目时区 'YYYY-MM-DD HH:mm'
    utc_now: string // 'YYYY-MM-DD HH:mm:ss'
  }

  plan_snapshot: {
    completion_rate: number // 0-100 整数，utils/stats.ts 按权重算好
    milestones: PlanMilestone[] // 只放未完成的
    tasks: PlanTask[] // 只放非 cancelled 的
  }

  git_evidence: {
    latest_snapshot: SnapshotEvidence | null // 最近一次，成功失败都算
    last_success_snapshot: SnapshotEvidence | null // 仅当 latest 是 failed 时出现，否则 null
    diff: SnapshotDiffEvidence | null
  }

  system_reminders: ReminderEvidence[]
  user_corrections: CorrectionEvidence[] // 最近 3 条，created_at DESC, id DESC
}

export interface PlanMilestone {
  source_id: SourceId // milestone:<id>
  title: string
  status: MilestoneStatus
  due_date: string | null // 'YYYY-MM-DD'
  days_left: number | null // 相对 local_now，负数为已逾期
  done_criteria: string | null
  updated_at: string // UTC
}

export interface PlanTask {
  source_id: SourceId // task:<id>
  milestone_id: SourceId | null
  title: string
  status: TaskStatus
  weight: number
  due_date: string | null
  days_left: number | null
  done_criteria: string | null
  assignee: string | null // 任务负责人，选填；模型可据此在建议里点名
  updated_at: string // UTC
}

export interface CommitEvidence {
  source_id: SourceId // commit:<key>
  key: string // 前 7 位短 hash，与 M2 的 commitKey 同一口径
  subject: string // oneline 里 hash 之后的部分，不含正文
}

export interface SnapshotEvidence {
  source_id: SourceId // snapshot:<id>
  status: 'success' | 'failed'
  captured_at: string // UTC
  branch: string | null
  head: string | null // 完整 40 位
  commits: CommitEvidence[] // 恒为空数组：历史提交不发，提交证据只走 diff.commits_added
  changed_files_count: number | null // 工作区 + 暂存区变更数
  untracked_count: number | null
  error_message: string | null // failed 时的原因
}

export interface SnapshotDiffEvidence {
  status: 'no_records' | 'baseline' | 'diff'
  from: { source_id: SourceId | null; captured_at: string | null }
  to: { source_id: SourceId; captured_at: string } | null
  commits_added: CommitEvidence[] // 最多 5 条，完整数量看 commits_added_count
  commits_added_count: number
  changed_files_added_count: number
  changed_files_removed_count: number
  branch_changed: boolean
  old_branch: string | null
  new_branch: string | null
  tasks_completed: Array<{ source_id: SourceId; title: string }>
  tasks_added_count: number
}

export interface ReminderEvidence {
  source_id: SourceId // 触发提醒的任务 / 里程碑 / 快照
  type:
    | 'overdue_milestone'
    | 'milestone_due_soon'
    | 'stale_task'
    | 'overdue_task'
    | 'review_failed'
    | 'many_uncommitted_changes'
  level: 'danger' | 'warning'
  title: string
  message: string
}

export interface CorrectionEvidence {
  source_id: SourceId // correction:<id>
  task_id: SourceId | null
  content: string // 用户写的说明，已脱敏
  created_at: string // UTC
}
