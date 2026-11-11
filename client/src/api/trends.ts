/* 提交趋势接口的前端调用层：只负责发请求，不碰数据库。
   后端实现在 server/src/routes/trends.ts，字段以它实际返回的为准，
   两边改一处要一起改 */

import { API_ORIGIN } from './config'
import { request } from './error'

/* 三档范围。写成联合类型而不是 number：下拉只有这三档，
   传 365 后端会回 400（days 只接受 7 / 14 / 30） */
export type TrendDays = 7 | 14 | 30

/* 与 GET /api/projects/:projectId/trends 的响应一一对应，
   响应体是 snake_case（CLAUDE.md 第八节） */
export interface CommitTrend {
  /* 窗口天数，回显请求里的 days，方便调用方核对拿到的是哪一档 */
  days: TrendDays
  /* 项目时区下、从今天往前推 days 天（含今天）的日期，升序，'YYYY-MM-DD'。
     后端算好再发，前端不再自己推——两边各算一遍，跨时区的那几小时会错开一格 */
  dates: string[]
  /* 与 dates 逐项对应，每天的作者提交数 */
  counts: number[]
}

/* 项目不存在回 404；仓库读不了或 days 不在 7 / 14 / 30 里回 400 / 500，
   request 都会抛出 ApiError */
export function getCommitTrend(projectId: number, days: TrendDays): Promise<CommitTrend> {
  return request<CommitTrend>(
    `${API_ORIGIN}/api/projects/${projectId}/trends?days=${days}`,
  )
}
