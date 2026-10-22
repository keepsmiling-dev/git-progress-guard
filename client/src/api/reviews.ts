/* 单次报告 AI 结论的调用层：只发请求，不改形状。
   后端在 server/src/routes/reviews.ts 的
   GET /api/projects/:projectId/snapshots/:snapshotId/review，
   字段以那个 handler 实际返回的为准，两边改一处要一起改 */

import { API_ORIGIN } from './config'
import { request } from './error'

const BASE_URL = `${API_ORIGIN}/api/projects`

/* 与 docs/Agent设计规范.md 3.1 的六个字段一一对应（外加可追溯信息）。
   响应体是 snake_case，这里不转 camelCase（CLAUDE.md 第八节）。

   可空字段多是有原因的：失败的那次也会落一条 reviews
   （ai_status = '评估不可用'、结论字段全 NULL、error_message 记原因），
   所以 title / summary / evidence 这些都必须按「可能没有」处理 */
export interface ReviewEvidence {
  /* fact / inference。写成 string 而不是联合类型，理由同 Task.status：
     前端不替后端保证值域，出现第三种时原样显示，不静默兜成假的 */
  type: string
  /* task:12 / milestone:3 / snapshot:57 / correction:9 / commit:a1b2c3d */
  source_id: string
  content: string
}

export interface ReviewRisk {
  description: string
  /* high / medium / low */
  severity: string
  trigger: string
  impact: string
}

export interface ReviewNextAction {
  action: string
  target: string
  /* 纯流程建议（如「补充完成标准」）为 null */
  target_id: string | null
}

export interface ReviewConfidence {
  /* 高 / 中 / 低 */
  level: string
  missing_info: string[]
}

export interface Review {
  id: number
  project_id: number
  snapshot_id: number
  /* manual / scheduled */
  trigger_type: string
  /* 推进中 / 存在风险 / 停滞 / 已完成 / 证据不足 / 评估不可用 */
  ai_status: string | null
  /* 报告页的大字标题，模型给的一句话结论；老库里的行没有这个值 */
  title: string | null
  summary: string | null
  evidence: ReviewEvidence[] | null
  risks: ReviewRisk[] | null
  next_actions: ReviewNextAction[] | null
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
   报告页要显示「结论待生成」而不是错误提示。真正的错误——项目不存在、
   快照不属于该项目、后端 500——走 reject（ApiError / TypeError），
   调用方按 message 显示即可。

   按快照 id 取而不是按 review id：/report/:id 里那个 id 就是快照主键，
   页面手上没有 review id。一条快照可能有多条评估（重试、调试接口），
   后端取最新一条 */
export function getReview(projectId: number, snapshotId: number): Promise<Review | null> {
  return request<Review | null>(`${BASE_URL}/${projectId}/snapshots/${snapshotId}/review`)
}
