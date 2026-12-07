/* Evidence Pack 的类型定义，契约见 docs/Agent设计规范.md 2.2。

   时间口径：包发给模型的每一个时间字段都是项目时区的本地时间文本
   'YYYY-MM-DD HH:mm:ss'（库里存 UTC，出口由 pack.ts 调 utils/time.ts 的
   toLocalIn 转换）。包内不再带 UTC 时间——模型会把包里所有时间放在同一
   坐标里比较，混入一个 UTC 就会算出「相差 8 小时」的结论（铁律 9）。 */

import type { Platform } from '../external/types'

export type TaskStatus = 'not_started' | 'in_progress' | 'blocked' | 'done' | 'cancelled'

export type MilestoneStatus = 'not_started' | 'in_progress' | 'done'

/** 证据引用命名空间，与白名单共用一份定义。
    外部 PR 用 `pr:<platform>:<number>`：平台内 PR 编号唯一，
    但三个平台的 #12 是三条不同的记录，必须带上平台 */
export type SourceId =
  | `task:${number}`
  | `milestone:${number}`
  | `snapshot:${number}`
  | `correction:${number}`
  | `commit:${string}` // 7 位短 hash
  | `pr:${Platform}:${number}`

/** 本次实际发送的数据类别，写入 reviews.data_scope，前端原样展示。
    由 pack.ts 按包里真实有的实体推出来（deriveDataScope），不是固定清单 */
export type DataScope =
  | 'plan' // 计划与任务：里程碑、任务的标题、状态、权重、日期、完成标准
  | 'git_meta' // 分支、HEAD、变更数量、提交标题、外部平台 PR 元数据（不含正文）
  | 'code_content' // 仓库代码内容（铁律 8：当前一律不发）
  | 'remote_status' // 远端仓库领先/落后状态（本期未采集）

/** 本次评估的绝对时间窗口。

    模型说「本周期」「最近」时只能指这一段（prompt 的 ANALYSIS_SOP 有对应规则）。
    窗口两端取自快照的 captured_at，不取组装那一刻的 NOW()：
    一次审查离上一次有多久，是快照说的，模型按窗口之外的时间推断会自相矛盾。
    反馈重评继承父报告的窗口，同一段证据始终在同一个时间坐标下解读。 */
export interface ReviewWindow {
  /** 上一次快照的 captured_at，项目时区本地时间；首次审查为 null */
  start_time: string | null
  /** 窗口终点。一条快照都没有时（项目刚建 / debug-pack）为 null——
      这种 pack 根本不会进评估，但类型不能谎称一定有值 */
  end_time: string | null
  /** 跨度的人类可读说法：'刚刚' / '过去 N 分钟内' / '过去 N 小时内' / '过去 N 天内'。
      服务端算好直接发，模型不换单位、不做除法。首次审查为 null */
  duration_text: string | null
  trigger_type: 'manual' | 'scheduled' | 'feedback'
}

export interface EvidencePack {
  meta: {
    pack_version: '1.0'
    generated_at: string // 项目时区 'YYYY-MM-DD HH:mm:ss'（不是 UTC，见文件头）
    // 用户可配置的发送范围（FR-10）。被关掉的类别整个不出现，且要记进 data_scope
    data_scope: DataScope[]
    review_window: ReviewWindow
  }

  project_info: {
    project_id: number
    name: string
    branch: string | null // projects.branch，观察分支
    timezone: string // IANA，如 'Asia/Shanghai'
    local_now: string // 项目时区 'YYYY-MM-DD HH:mm'
  }

  /* share_plan = 0 时为 null：用户没有授权分享计划。
     null 表示「未分享」，不是「没有任务」；Prompt 和校验器都不许把它
     读成空计划，更不许据此判完成或停滞。 */
  plan_snapshot: {
    /* 大盘统计。几百个任务的项目不可能把清单全发给模型，先让它知道体量，
       再只看下面的核心任务。取消的任务不进任何一项（铁律 4） */
    stats: PlanStats
    /* 完成率的前后对比。只给两个端点、不给差值：模型要写「由 X% 提升至 Y%」，
       两端都在包里照着抄就行，用不着自己减——「不得计算 pack 没给的数」
       那条才守得住 */
    completion_rate: CompletionRateEvidence
    /* 本周期完成的任务。这是**唯一**的完成清单，git_evidence 里不再有
       一份副本：两处各放一份，模型会当两条证据重复统计。首次审查恒为空数组 */
    recently_completed: CompletedTaskEvidence[]
    /* 本周期完成的里程碑。和 recently_completed 同一口径：completed_at
       落在 review_window 内（左开右闭），首次审查恒为空数组。
       下面 milestones 数组只放未完成项，完成的里程碑只在这里出现 */
    recently_completed_milestones: CompletedMilestoneEvidence[]
    milestones: PlanMilestone[] // 只放未完成的
    /* 漏斗筛出的核心任务（逾期 / 受阻 / 进行中 / 7 天内到期），**不是全集**。
       没进这个数组不代表任务不存在，全量口径看 stats */
    tasks: PlanTask[]
  } | null

  /* share_git_meta = 0 时为 null：用户没有授权分享 Git / PR 元数据。
     同样，null 表示「未分享」，不是「从没审查过」；校验器不许据此判停滞。 */
  git_evidence: {
    latest_snapshot: SnapshotEvidence | null // 最近一次，成功失败都算
    last_success_snapshot: SnapshotEvidence | null // 仅当 latest 是 failed 时出现，否则 null
    diff: SnapshotDiffEvidence | null
  } | null

  /* 外部托管平台项目本次拉到的 PR。本地仓库项目为 null（不是空数组：
     「没有外部接入」和「接了但最近没有 PR」是两件事）。
     只放 PR 的标题、状态、时间和链接，不放 diff / 文件内容（铁律 8） */
  external_evidence: ExternalEvidence | null

  system_reminders: ReminderEvidence[]
  user_corrections: CorrectionEvidence[] // 最近 3 条，created_at DESC, id DESC
}

/** 完成率对比：current 是现在，previous 是 review_window 起点那一刻。
    两个数都由服务端按任务权重算好，模型直接引用。

    previous 只在这两种情况下是数字：窗口起点确实是一份成功快照，
    且那次快照落库后有过一次评估（完成率记在 reviews.plan_snapshot 里）。
    首次审查、起点没评估过、老数据都返回 null，Prompt 据此只报当前值 */
export interface CompletionRateEvidence {
  current: number // 0-100 整数，utils/stats.ts 按权重算
  previous: number | null
}

/** 计划的大盘统计。给模型一个「这个项目有多大」的量级，代替把任务清单全发过去。

    口径：取消的任务不进任何一项（既不算总数，也不算逾期）。
    overdue_tasks 只数未完成的——已完成的任务谈不上逾期。
    blocked 不单列：受阻任务数量一定少（否则项目本身就没法推进），
    它们全部在 plan_snapshot.tasks 里，模型能自己数出来 */
export interface PlanStats {
  total_tasks: number // 有效任务数（不含 cancelled）
  completed_tasks: number // status = 'done'
  overdue_tasks: number // 未完成且 days_left < 0
  in_progress_tasks: number
  not_started_tasks: number
}

export interface PlanMilestone {
  source_id: SourceId // milestone:<id>
  title: string
  status: MilestoneStatus
  due_date: string | null // 'YYYY-MM-DD'
  days_left: number | null // 相对 local_now，负数为已逾期
  done_criteria: string | null
  /* 完成时刻，项目时区本地时间。这个数组只装未完成里程碑，所以正常恒为 null；
     完成的里程碑看 plan_snapshot.recently_completed_milestones。
     保留这个字段是为了「同一条里程碑换了数组也不换形状」，模型不用分辨
     两种里程碑对象 */
  completed_at: string | null
  updated_at: string // 项目时区本地时间

  /* 该里程碑下**全部有效任务**的计数（不含 cancelled，口径同 PlanStats），
     和 plan_snapshot.tasks 那个漏斗子集无关。堵的是「其下任务均未开始」：
     漏斗不收集 done，里程碑下的已完成任务在 tasks 里根本不存在，模型数
     tasks 只会得出「一个都没开始」。受阻的没单列，numbers 相减即得 */
  total_tasks: number
  completed_tasks: number
  not_started_tasks: number
  in_progress_tasks: number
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
  updated_at: string // 项目时区本地时间
}

export interface CommitEvidence {
  source_id: SourceId // commit:<key>
  key: string // 前 7 位短 hash，与 M2 的 commitKey 同一口径
  subject: string // 提交标题（%s），不含正文
  /* 作者名（%an）。2026-11-04 之前的快照用 --oneline 采集，没有这一项，
     那批历史快照进 pack 时为 null——不编空串，模型能看出是缺数据 */
  author: string | null
  /* 提交时刻，项目时区本地时间。快照里存的是 git 输出的带偏移文本
     （绝对时刻），pack 出口用 toLocalIn 转成项目时区，和包里其余时间
     同一坐标；旧快照为 null */
  committed_at: string | null
}

export interface SnapshotEvidence {
  source_id: SourceId // snapshot:<id>
  status: 'success' | 'failed'
  captured_at: string // 项目时区本地时间
  branch: string | null
  head: string | null // 完整 40 位
  commits: CommitEvidence[] // 恒为空数组：历史提交不发，提交证据只走 diff.commits_added
  changed_files_count: number | null // 工作区 + 暂存区变更数
  /* 跟踪文件的增删行数合计（工作区 + 暂存区，不含未跟踪）。
     只给合计、不给文件名和逐文件明细：规范 2.5 要求最小化采集，
     文件名属于敏感路径范畴。老快照没采过 numstat，为 null */
  changed_lines: { insertions: number; deletions: number } | null
  untracked_count: number | null
  error_message: string | null // failed 时的原因
}

/** 外部平台本次拉到的 PR 列表。status 是平台事实：
    merged 只说明 PR 被合并，不等于对应任务完成（铁律 3 同样适用于外部证据） */
export interface PullRequestEvidence {
  source_id: SourceId // pr:<platform>:<number>
  number: number
  title: string
  url: string //
  status: 'open' | 'merged' | 'closed'
  author: string
  created_at: string // 项目时区本地时间
  updated_at: string // 项目时区本地时间
  merged_at: string | null // 项目时区本地时间；未合并为 null
}

export interface ExternalEvidence {
  platform: Platform
  repo: string // owner/repo
  fetched_at: string // 项目时区本地时间
  pull_requests: PullRequestEvidence[]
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
  /* 这里只放纯 Git 增量。本周期完成的任务只出现在
     plan_snapshot.recently_completed 一处——同一份数据放两个位置，
     模型会当成两条证据各数一遍（「本周期完成 2 项」写成 4 项） */
  tasks_added_count: number
}

/** 本周期完成的任务。口径是 tasks.completed_at 落在 review_window 内，
    不是 updated_at 近似（见 utils/diffs.ts 的注释）。
    completed_at 已转成项目时区本地时间，和包里其余时间同一坐标 */
export interface CompletedTaskEvidence {
  source_id: SourceId // task:<id>
  title: string
  completed_at: string
}

/** 本周期完成的里程碑。口径同 CompletedTaskEvidence：
    milestones.completed_at 落在 review_window 内（左开右闭），
    已转成项目时区本地时间。首次审查恒为空数组 */
export interface CompletedMilestoneEvidence {
  source_id: SourceId // milestone:<id>
  title: string
  completed_at: string
}

export interface ReminderEvidence {
  source_id: SourceId // 触发提醒的任务 / 里程碑 / 快照
  type:
    | 'overdue_milestone'
    | 'milestone_due_soon'
    | 'stale_task'
    | 'overdue_task'
    | 'git_collection_failed'
    | 'many_uncommitted_changes'
    | 'ai_evaluation_failed'
  level: 'danger' | 'warning'
  title: string
  message: string
}

export interface CorrectionEvidence {
  source_id: SourceId // correction:<id>
  task_id: SourceId | null
  content: string // 用户写的说明，已脱敏
  created_at: string // 项目时区本地时间
}
