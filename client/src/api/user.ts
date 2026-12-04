/* 当前用户资料接口。后端实现在 server/src/routes/user.ts。

   响应体字段保持 snake_case（CLAUDE.md 第八节）：id / name / updated_at。
   目前只有姓名可改；「个人工作空间」是界面固定文案，不属于用户资料。 */

import { API_ORIGIN } from './config'
import { request } from './error'

export interface UserProfile {
  id: number
  name: string
  /* UTC，形如 2026-12-04 09:30:00。界面不直接展示，留作排查用 */
  updated_at: string
}

export interface UpdateUserProfileInput {
  name: string
}

const BASE_URL = `${API_ORIGIN}/api/user/profile`

/* 读取当前用户资料。首次打开页面时用来把库里的姓名回填到侧栏，
   避免换浏览器后先显示本地缓存、再跳成数据库值 */
export function getUserProfile(): Promise<UserProfile> {
  return request<UserProfile>(BASE_URL)
}

/* 保存姓名。成功返回落库后的整行（name 已 trim、updated_at 是数据库时间），
   前端以响应为准回写，不拿请求体自己拼结果 */
export function updateUserProfile(input: UpdateUserProfileInput): Promise<UserProfile> {
  return request<UserProfile>(BASE_URL, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
}
