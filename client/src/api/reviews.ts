/* 单次报告 AI 结论的调用层：只发请求，不改形状。
   报告页走 GET /api/snapshots/:snapshotId/review（地址里只有快照 id，
   后端从快照反查项目）；项目路径下还有一条同数据、多加归属校验的
   GET /api/projects/:projectId/snapshots/:snapshotId/review，留给
   已知项目的调用方。两条都由 server/src/routes/reviews.ts 处理，
   字段以那个 handler 实际返回的为准，两边改一处要一起改 */

import { API_ORIGIN } from './config'
import { request, toError } from './error'

const BASE_URL = `${API_ORIGIN}/api/projects`

/* 与 docs/Agent设计规范.md 3.1 的六个字段一一对应（外加可追溯信息）。
   响应体是 snake_case，这里不转 camelCase（CLAUDE.md 第八节）。

   可空字段多是有原因的：失败的那次也会落一条 reviews
   （ai_status = '评估不可用'、结论字段全 NULL、error_message 记原因），
   所以 title / summary / evidence 这些都必须按「可能没有」处理 */
export type EvidenceEventType =
  | 'task_completed'
  | 'task_updated'
  | 'milestone'
  | 'snapshot_window'
  | 'commit'

export interface EvidenceTaskCompletedTimeMeta {
  event_type: 'task_completed'
  /* UTC 文本 'YYYY-MM-DD HH:mm:ss' */
  at_utc: string
  completed_by: string | null
  completion_source: string | null
}

export interface EvidenceTaskUpdatedTimeMeta {
  event_type: 'task_updated'
  at_utc: string
  assignee: string | null
}

export interface EvidenceMilestoneTimeMeta {
  event_type: 'milestone'
  at_utc: string
  completed: boolean
  completed_by: string | null
  completion_source: string | null
}

export interface EvidenceCommitTimeMeta {
  event_type: 'commit'
  at_utc: string | null
  author: string | null
}

export interface EvidenceSnapshotWindowTimeMeta {
  event_type: 'snapshot_window'
  at_utc: string | null
  start_utc: string | null
  end_utc: string | null
}

export type EvidenceTimeMeta =
  | EvidenceTaskCompletedTimeMeta
  | EvidenceTaskUpdatedTimeMeta
  | EvidenceMilestoneTimeMeta
  | EvidenceCommitTimeMeta
  | EvidenceSnapshotWindowTimeMeta

export interface ReviewEvidence {
  /* fact / inference。写成 string 而不是联合类型，理由同 Task.status：
     前端不替后端保证值域，出现第三种时原样显示，不静默兜成假的 */
  type: string
  /* task:12 / milestone:3 / snapshot:57 / correction:9 / commit:a1b2c3d */
  source_id: string
  content: string
  /* 证据卡片的灰色副文本：完成人 / 完成入口 / 更新时间 / 提交作者，
     由后端按库里的审计列拼装，模型不产出。
     2026-11-04 之前的报告没有这一项，按可选处理 */
  subtext?: string | null
  /* 结构化 UTC 时间元数据：前端按报告所属项目的当前时区动态渲染副文本，
     老报告由接口层回溯原始记录补齐；缺失时退回 subtext */
  time_meta?: EvidenceTimeMeta | null
}

export interface ReviewRisk {
  /* 风险名，点名具体任务或里程碑，如「任务#16 逾期」 */
  description: string
  /* high / medium / low。2026-12-14 起报告页重新展示严重度徽标 */
  severity: string
  /* 风险指向的对象，task:16 / milestone:3。报告页靠它查 due_date；
     老报告的 risks 里没有这个字段，按可能缺失处理 */
  target_id?: string
  /* 当前具体情况的一句话，如「状态为进行中；已逾期2天」 */
  trigger: string
  /* 不处理该风险会造成什么影响。2026-12-14 恢复；更早的报告没有这个字段 */
  impact?: string | null
}

/* v3.0 起建议拆成两层：summary_advice 是一句话方向，action_items 是
   拆出来的动作短语。对象结构和旧版的 next_actions 相同 */
export interface ReviewActionItem {
  action: string
  target: string
  /* 纯流程建议（如「补充完成标准」）为 null */
  target_id: string | null
  /* assignee / time_hint 由服务端按 target_id 从计划里补全（模型只填 null），
     detail 是宏观流程类建议自己写的操作指导。
     老报告没有这三个字段，一律按可选、缺省当 null 处理 */
  assignee?: string | null
  /* 只能是「已逾期」「今天内」「X天内」 */
  time_hint?: string | null
  /* 宏观/流程类建议的操作指导，20 字内 */
  detail?: string | null
}

/* ---------- 计划快照（reviews.plan_snapshot） ---------- */

/* 那次审查真正发给模型的计划快照，报告页「原始快照」弹窗原样展示。
   形状随提示词版本演过几轮，所以字段全部按可选处理：
   - completion_rate 在 2026-10-30 前是数字，之后是 { current, previous }
   - stats / recently_completed / recently_completed_milestones 是后来加的
   - tasks 只是漏斗筛出的核心任务，不是全量（全量计数看 stats）
   逐字段判存在再渲染，不按当前 EvidencePack 的形状假定老行也有 */

export interface PlanSnapshotStats {
  total_tasks?: number
  completed_tasks?: number
  overdue_tasks?: number
  in_progress_tasks?: number
  not_started_tasks?: number
}

export interface PlanSnapshotCompletionRate {
  current?: number
  previous?: number | null
}

export interface PlanSnapshotTask {
  /* task:12 */
  source_id?: string
  title?: string
  /* not_started / in_progress / blocked / done / cancelled */
  status?: string
  weight?: number
  due_date?: string | null
  days_left?: number | null
  assignee?: string | null
  updated_at?: string
}

export interface PlanSnapshotMilestone {
  /* milestone:3 */
  source_id?: string
  title?: string
  /* not_started / in_progress / done */
  status?: string
  due_date?: string | null
  days_left?: number | null
  /* 该里程碑下全部有效任务的计数 */
  total_tasks?: number
  completed_tasks?: number
  not_started_tasks?: number
  in_progress_tasks?: number
}

/* recently_completed / recently_completed_milestones 的每一项 */
export interface PlanSnapshotCompletedItem {
  source_id?: string
  title?: string
  completed_at?: string
}

export interface PlanSnapshot {
  stats?: PlanSnapshotStats | null
  /* 老行是数字，新行是 { current, previous } */
  completion_rate?: number | PlanSnapshotCompletionRate | null
  recently_completed?: PlanSnapshotCompletedItem[] | null
  recently_completed_milestones?: PlanSnapshotCompletedItem[] | null
  milestones?: PlanSnapshotMilestone[] | null
  tasks?: PlanSnapshotTask[] | null
}

export interface ReviewConfidence {
  /* 高 / 中 / 低 */
  level: string
  missing_info: string[]
}

export interface Review {
  id: number
  project_id: number
  project_name: string
  /* 项目时区（IANA）。报告页的时间按它展示（铁律 9）；
     老库里的项目可能为 null，前端退回浏览器本地时区 */
  project_timezone: string | null
  snapshot_id: number
  /* manual / scheduled / feedback。feedback 是用户提交反馈后重评出来的新报告 */
  trigger_type: string
  /* 反馈重评时指向被反馈的那份报告；其余报告为 null。
     旧行没有这两个字段，按可能缺失处理 */
  parent_review_id?: number | null
  /* 父报告所在的快照 id。「查看上一版报告」要靠它拼地址：
     反馈重评挂在当时最新的快照上，父子两份报告可能不是同一条快照 */
  parent_snapshot_id?: number | null
  /* 这条反馈链上最新的那份报告（含当前这份）。等于 id 说明当前就是最新版；
     不等说明后面还有由它派生出来的修正报告，报告页据此禁用「反馈结论」、
     显示「此报告已被修正」提示条。
     后端顺着 parent_review_id 一路往下走到没有子报告为止，所以这里拿到的是
     终点而不是「直接子报告」——中途可能隔了好几轮反馈 */
  latest_leaf_review_id: number
  /* 上面那份报告挂的快照 id。报告页的地址是 /report/:snapshotId?review=...，
     光有 review id 拼不出 URL（父子可能不在同一条快照上） */
  latest_leaf_snapshot_id: number
  /* 那次审查真正发给模型的计划快照，供报告页「原始快照」弹窗展示。
     NOT NULL 列，但老行的形状可能是旧版本，字段按可选读 */
  plan_snapshot: PlanSnapshot | null
  /* 推进中 / 存在风险 / 停滞 / 已完成 / 证据不足 / 评估不可用 */
  ai_status: string | null
  /* 报告页的大字标题，模型给的一句话结论；老库里的行没有这个值 */
  title: string | null
  summary: string | null
  /* 项目详情页「本次审查」卡片的纯事实摘要，一段连贯正文。
     2026-11-03 之前生成的报告没有这一列，读出来是 null，前端回退到 summary */
  concise_evidence: string | null
  evidence: ReviewEvidence[] | null
  risks: ReviewRisk[] | null
  summary_advice: string | null
  /* 具体行动项；老报告由后端从 next_actions 列回退到 action_items，
     响应体不返回 next_actions（见 routes/reviews.ts） */
  action_items: ReviewActionItem[] | null
  confidence: ReviewConfidence | null
  model_id: string | null
  rule_version: string | null
  /* 本次实际发给模型的数据类别，如 project / plan / git_meta */
  data_scope: string[] | null
  /* ai_status = '评估不可用' 时的原因 */
  error_message: string | null
  created_at: string
}

/* 取某条快照对应的 AI 结论。

   返回 null 不是错误：快照在、但还没有评估过（M2 留下的老快照就是这样），
   报告页要显示「结论待生成」而不是错误提示。真正的错误——快照不存在、
   指定的版本不存在、后端 500——走 reject（ApiError / TypeError），
   调用方按 message 显示即可。

   按快照 id 直接打开，不需要先知道项目：报告页地址 /report/:id 里只有
   快照主键，直接粘链接时页面手上的当前项目可能不是这份报告所属的那个，
   用错的项目去拼项目路径会拿到 404。响应里的 project_id 是后端按快照
   查库得出的，页面据此把全局的当前项目纠正过来。

   一条快照可能有多条评估（重试、调试接口、反馈重评），不传 reviewId
   时后端取最新一条；点「查看上一版报告」时带上旧报告的 review id */
export function getReviewBySnapshot(snapshotId: number, reviewId?: number): Promise<Review | null> {
  const query = reviewId === undefined ? '' : `?reviewId=${reviewId}`
  return request<Review | null>(`${API_ORIGIN}/api/snapshots/${snapshotId}/review${query}`)
}

/* ---------- 重新评估（验收场景 6） ---------- */

/* POST /api/projects/:projectId/evaluate 的响应。
   不采新快照，只在该项目最新快照上追加一条 review。
   ai_status = '评估不可用' 时 error_message 带原因，调用方在页面内展示；
   请求本身是成功的，所以不会 reject */
export interface ReevaluateResult {
  review_id: number
  snapshot_id: number
  /* 推进中 / 存在风险 / 停滞 / 已完成 / 证据不足 / 评估不可用 */
  ai_status: string
  error_message: string | null
}

/* 只重跑模型，不改 Git 数据和提醒。项目还没有快照时后端回 400，
   request 会抛 ApiError；定时审查 / 另一次重评在跑时回 409 */
export function reevaluateProject(projectId: number): Promise<ReevaluateResult> {
  return request<ReevaluateResult>(`${BASE_URL}/${projectId}/evaluate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  })
}

/* ---------- 审查历史列表 ---------- */

/* GET /api/projects/:projectId/reviews 的一行。

   和上面的 Review 分开定义，不写成 Partial<Review>：列表接口只返回下面这几列，
   不返回 evidence / risks 这些大块 JSON。用 Partial 会让调用方以为
   「这些字段可能没有」，而不是「这个接口根本不发」——两种情况在前端
   一视同仁，但接口契约不一样 */
export interface ReviewListItem {
  /* reviews 的主键，也是报告页 ?review= 参数要的值 */
  id: number
  project_id: number
  /* 报告挂在哪条快照上。报告页地址 /report/:snapshotId?review=... 靠它拼 */
  snapshot_id: number
  /* 反馈重评时指向被反馈的那份报告；首版报告为 null */
  parent_review_id: number | null
  /* manual / scheduled / feedback */
  trigger_type: string
  /* 推进中 / 存在风险 / 停滞 / 已完成 / 证据不足 / 评估不可用。
     老行或评估没落库时可能为 null */
  ai_status: string | null
  /* 那次采集的结果 success / failed。failed 表示没有可分析的 Git 数据，
     和「有结论但结论不好」是两回事 */
  snapshot_status: string | null
  /* 快照记下的分支名。采集失败时为 null */
  branch: string | null
  created_at: string
}

/* 取某个项目的全部报告（平铺，不分组），按 id 倒序（最新插入的在前）。
   「同一份报告被反馈修正过几次」由页面自己顺着 parent_review_id 拼——
   接口不过滤、不聚合，保证祖先报告也在列表里。

   limit 不传时后端默认 50，上限 100；越界回 400 带 field="limit"。
   项目不存在回 404，request 会抛 ApiError */
export function getProjectReviews(projectId: number, limit?: number): Promise<ReviewListItem[]> {
  const query = limit === undefined ? '' : `?limit=${limit}`
  return request<ReviewListItem[]>(`${BASE_URL}/${projectId}/reviews${query}`)
}

/* ---------- 周期报告导出（FR-11） ---------- */

/* GET /api/projects/:projectId/reviews/export?from=&to= 回 text/markdown。
   不用 request()：那个会 res.json()，Markdown 会解析失败。
   日期按项目时区自然日解释，起止两端都包含；没有报告时后端仍回 200 +
   一段说明，这里原样返回文本。非 2xx 时抛出后端给的错误原因 */
export async function exportProjectReviews(
  projectId: number,
  from: string,
  to: string,
): Promise<string> {
  const query = `from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`
  const res = await fetch(`${BASE_URL}/${projectId}/reviews/export?${query}`)
  if (!res.ok) {
    throw await toError(res)
  }
  return res.text()
}
