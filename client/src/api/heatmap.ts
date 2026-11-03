/* 全局活动热力图接口的前端调用层：只负责发请求，不碰数据库。
   后端实现在 server/src/routes/heatmap.ts，字段以它实际返回的为准，
   两边改一处要一起改 */

import { API_ORIGIN } from './config'
import { request } from './error'

/* 一行 = 一个启用中的项目。row.activities[i] 对应 days[i] */
export interface HeatmapProject {
  project_id: number
  project_name: string
  /* 每天「Git 提交数 + 任务更新数」。只用来定方块深浅，不参与完成率
     （铁律 1：Git 活动不等于业务进度） */
  activities: number[]
}

/* 与 GET /api/heatmap 的响应一一对应。

   days 是所有项目共用的一套日期轴，projects 的元素个数和长度都不固定：
   没有启用中的项目时 projects 是空数组，days 仍是 14 个日期。
   响应体是 snake_case（CLAUDE.md 第八节） */
export interface Heatmap {
  /* 日期轴时区下、从今天往前推 14 天（含今天）的日期，升序，'YYYY-MM-DD'。
     后端算好再发，前端不再自己推——两边各算一遍，跨时区的那几小时会错开一格 */
  days: string[]
  projects: HeatmapProject[]
}

/* 一次拿回所有启用中的项目，和当前选中哪个项目无关。
   没有项目时返回 { days: [...14天], projects: [] }，不会 404 */
export function getHeatmap(): Promise<Heatmap> {
  return request<Heatmap>(`${API_ORIGIN}/api/heatmap`)
}
