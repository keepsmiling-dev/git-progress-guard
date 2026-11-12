/* 提醒接口的前端调用层：只负责发请求，不碰数据库。
   后端实现在 server/src/routes/reminders.ts，字段以它实际返回的为准，
   两边改一处要一起改。

   2026-11-12 起提醒落表（reminders），GET 不再现算：
   status / keyword / timeRange 都作为查询参数交给后端。 */

import { API_ORIGIN } from './config'
import { request } from './error'

const BASE_URL = `${API_ORIGIN}/api/projects`
const ACTIONS_URL = `${API_ORIGIN}/api/reminders`

/* reminders 表的一行。响应体是 snake_case（CLAUDE.md 第八节），
   前端直接用下划线字段，不再转一层命名。

   title / message 是后端拼好的中文，前端不按 type 二次翻译——
   同一份规则在两处各写一遍，迟早对不上 */
export interface Reminder {
  /* 提醒自己的主键。处理 / 撤销 / 批量操作都用它，不是 source_id */
  id: number
  project_id: number
  /* 触发这条提醒的记录，形如 `task:12` / `milestone:3` / `snapshot:57` */
  source_id: string
  /* 规则类型：overdue_milestone / milestone_due_soon / stale_task /
     overdue_task / git_collection_failed / many_uncommitted_changes /
     ai_evaluation_failed。写 string 而不是字面量联合：后端先上、前端后跟，
     联合类型不会在运行时拦下新值，只会让前端以为只有这几种 */
  type: string
  /* 只有这两档，界面靠它定圆点颜色 */
  level: 'danger' | 'warning'
  title: string
  message: string
  status: 'pending' | 'resolved'
  /* UTC 时间，形如 `2026-11-12 03:20:00`。展示时换算到项目时区（铁律 9） */
  created_at: string
  /* UTC；未处理为 null */
  resolved_at: string | null
}

export type ReminderStatusFilter = 'pending' | 'resolved' | 'all'
export type ReminderTimeRange = '7d' | '30d'

/* 三个 Tab 的角标。计数套用同一组 keyword / timeRange，
   但不受当前 Tab 的 status 影响——角标回答的是「筛选条件下还有多少条」 */
export interface ReminderCounts {
  pending: number
  resolved: number
  all: number
}

export interface ReminderList {
  reminders: Reminder[]
  counts: ReminderCounts
}

export interface ReminderQuery {
  /* 不传时后端按 pending 处理 */
  status?: ReminderStatusFilter
  /* 模糊匹配 title */
  keyword?: string
  /* 空串等同于不筛选 */
  timeRange?: ReminderTimeRange | ''
}

/* GET /api/projects/:projectId/reminders?status=&keyword=&timeRange= */
export function getReminders(
  projectId: number,
  query: ReminderQuery = {},
): Promise<ReminderList> {
  const params = new URLSearchParams()
  if (query.status) params.set('status', query.status)
  if (query.keyword?.trim()) params.set('keyword', query.keyword.trim())
  if (query.timeRange) params.set('timeRange', query.timeRange)

  const search = params.toString()
  return request<ReminderList>(
    `${BASE_URL}/${projectId}/reminders${search ? `?${search}` : ''}`,
  )
}

/* 单条标记已处理。响应是更新后的提醒行；
   提醒不存在时后端回 404，request 会抛出 ApiError */
export function resolveReminder(id: number): Promise<Reminder> {
  return request<Reminder>(`${ACTIONS_URL}/${id}/resolve`, { method: 'PUT' })
}

/* 单条撤销处理：status 回到 pending，resolved_at 清空 */
export function revertReminder(id: number): Promise<Reminder> {
  return request<Reminder>(`${ACTIONS_URL}/${id}/revert`, { method: 'PUT' })
}

/* 批量标记已处理。返回实际被改动的行数：
   选中的行里可能有的已经被别处处理过，updated 会小于 ids.length */
export function batchResolveReminders(
  ids: number[],
): Promise<{ updated: number }> {
  return request<{ updated: number }>(`${ACTIONS_URL}/batch-resolve`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids }),
  })
}

/* 把该项目所有待处理提醒标记为已处理 */
export function markAllRemindersRead(
  projectId: number,
): Promise<{ updated: number }> {
  return request<{ updated: number }>(`${ACTIONS_URL}/mark-all-read`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ projectId }),
  })
}
