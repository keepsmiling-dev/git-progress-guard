/* 项目统计接口的前端调用层：只负责发请求，不碰数据库。
   后端实现在 server/src/routes/stats.ts，字段以它实际返回的为准，
   两边改一处要一起改。M1 后端没配代理，先写死地址 */

import { API_ORIGIN } from './config'
import { request } from './error'

const BASE_URL = `${API_ORIGIN}/api/projects`

/* 与 stats 接口返回的 JSON 一一对应。响应体是 snake_case（CLAUDE.md 第八节），
   这里不转成 camelCase：数据库、后端那段 SELECT、JSON 已经是这一套名字，
   前端再转一层就多一处「对不上」的机会。

   没有请求体类型——这个接口只有 GET，没有创建和更新 */
export interface ProjectStats {
  /* 整数百分比，后端已经四舍五入过（Math.round）。
     口径是「已完成任务权重之和 ÷ 非取消任务权重之和」（铁律 4），
     不是「已完成任务数 ÷ 任务总数」——所以它和下面两个计数之间
     本来就不该存在算术关系，界面上别拿它们互相推 */
  completion_rate: number
  done_count: number
  in_progress_count: number
  /* 未完成里程碑里 due_date 最近的那个标题；没有未完成的里程碑时是 null。
     写成 string | null 而不是可选属性：字段一定在，只是值可能是空
     （同 Project.description 的处理） */
  next_milestone: string | null
}

/* 项目不存在时后端回 404，request 会抛出 ApiError（message 是「项目不存在」）。
   这里没有 field 可钉——整块数据都没拿到，调用方按整块显示 */
export function getProjectStats(projectId: number): Promise<ProjectStats> {
  return request<ProjectStats>(`${BASE_URL}/${projectId}/stats`)
}
