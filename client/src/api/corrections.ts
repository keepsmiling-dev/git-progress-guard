/* 纠错接口的前端调用层：只负责发请求，不碰数据库。
   后端实现在 server/src/routes/corrections.ts，字段以它实际返回的为准，
   两边改一处要一起改。M1 后端没配代理，先写死地址 */

import { API_ORIGIN } from './config'
import { request } from './error'

const BASE_URL = `${API_ORIGIN}/api/projects`

/* 与 corrections 表一一对应，响应体是 snake_case（CLAUDE.md 第八节），
   不在这里转成 camelCase——多一层翻译就多一处对不上的地方 */
export interface Correction {
  id: number
  project_id: number
  /* 选填：null 表示这条纠错是对整次评估说的，不针对某个任务
     （后端删任务时也会把它置 NULL，见 db.ts 的 ON DELETE SET NULL） */
  task_id: number | null
  content: string
  created_at: string
}

/* 请求体用 camelCase（CLAUDE.md 第八节）。
   content 必填，后端 trim 后为空会回 400 带 field="content"，前端先拦一次；
   taskId 省略时后端存 NULL——目前报告页是全局反馈，只传 content */
export interface CreateCorrectionInput {
  content: string
  taskId?: number
}

export function createCorrection(
  projectId: number,
  data: CreateCorrectionInput
): Promise<Correction> {
  return request<Correction>(`${BASE_URL}/${projectId}/corrections`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
}
