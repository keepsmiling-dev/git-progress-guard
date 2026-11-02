/* 活动热力图接口的前端调用层：只负责发请求，不碰数据库。
   后端实现在 server/src/routes/heatmap.ts，字段以它实际返回的为准，
   两边改一处要一起改 */

import { API_ORIGIN } from './config'
import { request } from './error'

const BASE_URL = `${API_ORIGIN}/api/projects`

/* 与 GET /api/projects/:projectId/heatmap 的响应一一对应。

   两个数组长度相同、下标一一对应：days[i] 那一天的活跃度就是 activities[i]。
   响应体是 snake_case（CLAUDE.md 第八节），这两个字段本来就是单个单词 */
export interface Heatmap {
  /* 项目时区下、从今天往前推 14 天（含今天）的日期，升序，'YYYY-MM-DD'。
     后端算好再发，前端不再自己推——两边各算一遍，跨时区的那几小时会错开一格 */
  days: string[]
  /* 每天「Git 提交数 + 任务更新数」。只用来定方块深浅，不参与完成率
     （铁律 1：Git 活动不等于业务进度） */
  activities: number[]
}

/* 项目不存在时后端回 404，request 会抛出 ApiError */
export function getHeatmap(projectId: number): Promise<Heatmap> {
  return request<Heatmap>(`${BASE_URL}/${projectId}/heatmap`)
}
