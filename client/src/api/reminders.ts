/* 提醒接口的前端调用层：只负责发请求，不碰数据库。
   后端实现在 server/src/routes/reminders.ts，字段以它实际返回的为准，
   两边改一处要一起改 */

import { API_ORIGIN } from './config'
import { request } from './error'

const BASE_URL = `${API_ORIGIN}/api/projects`

/* 与 GET /api/projects/:projectId/reminders 的数组项一一对应。
   响应体是 snake_case（CLAUDE.md 第八节），但这几个字段本来就是单个单词，
   所以这里看起来和请求体风格一致，不是转过了。 */
export interface Reminder {
  /* 触发这条提醒的记录，形如 `task:12` / `milestone:3` / `snapshot:57`。
     提醒本身不落表、没有主键，这个引用是它唯一稳定的身份——
     列表渲染拿它当 key，M3 的证据白名单也用它做引用
     （格式见 docs/Agent设计规范.md 2.4） */
  source_id: string
  /* 规则类型：overdue_milestone / milestone_due_soon / stale_task / overdue_task /
     git_collection_failed / many_uncommitted_changes / ai_evaluation_failed。
     写 string 而不是字面量的联合：多加一条规则时后端先上、前端后跟，
     写成联合类型也不会在运行时拦下新值，只会让前端以为只有这几种。
     真要按类型分支时再按字面量判 */
  type: string
  /* 只有这两档，界面靠它定圆点颜色。后端目前也只发这两个值 */
  level: 'danger' | 'warning'
  /* 中文短标题，如「里程碑逾期」 */
  title: string
  /* 中文说明，已经拼好具体对象和日期/天数，前端不再加工 */
  message: string
}

/* 某个项目当前要处理的提醒。没有提醒时是空数组，不是错误。
   项目不存在时后端回 404（不是空数组），request 会抛出 ApiError */
export function getReminders(projectId: number): Promise<Reminder[]> {
  return request<Reminder[]>(`${BASE_URL}/${projectId}/reminders`)
}
