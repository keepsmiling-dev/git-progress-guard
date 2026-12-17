/* 全局设置接口的前端调用层（FR-13 平台授权）。
   后端实现在 server/src/routes/settings.ts，字段以它实际返回的为准。

   响应体里的字段一律 snake_case（CLAUDE.md 第八节），这里不转成
   camelCase：数据库、后端 SQL、JSON 已经是同一套名字，中间再翻译一层
   只会多一处对不上的机会。

   access_token 只在 SaveCredentialInput 里出现，响应里永远没有它——
   这是后端的安全约定，前端也不要缓存 token 明文。 */

import { API_ORIGIN } from './config'
import { request } from './error'

export type PlatformId = 'github' | 'gitlab' | 'gitee'

/* 一条授权。没有 access_token_encrypted：后端只回展示需要的四列，
   密文不出后端（铁律 8） */
export interface PlatformCredential {
  id: number
  platform: PlatformId
  account_name: string | null
  created_at: string
  updated_at: string
  /* 密文当前能不能用 ENCRYPTION_KEY 解开。false 表示密钥换过或密文损坏，
     需要用户重新保存 Token；列表里只标记，不抛错 */
  is_valid: boolean
}

/* 请求体：access_token 必填，保存前由后端加密。
   没有 account_name——账号名由后端问远端拿（GitHub 的 login），
   手填的字符串和 Token 之间没有绑定关系，传了也会被忽略 */
export interface SaveCredentialInput {
  platform: PlatformId
  access_token: string
}

/* 保存成功的结果。后端已在保存时验证过 Token，username 是远端认定的
   账号名，三个平台都有。类型仍允许 null：那代表「后端拿不到账号名」，
   这种情况现在后端会回 400，前端见到 null 只能当失败处理 */
export interface SaveCredentialResult {
  ok: boolean
  username: string | null
}

const BASE_URL = `${API_ORIGIN}/api/settings/credentials`

/* 测试连接的请求体。Token 只出现在这次请求里，不落库、不缓存 */
export interface TestCredentialInput {
  platform: PlatformId
  access_token: string
}

/* 远端给的结果。ok: false 时 HTTP 仍是 200——这是「GitHub 说这串 Token
   不行」，不是后端拒绝了请求，所以 request() 不会抛错，这里要自己判 ok */
export interface ConnectionTestResult {
  ok: boolean
  username?: string
  error?: string
}

export function getCredentials(): Promise<PlatformCredential[]> {
  return request<PlatformCredential[]>(BASE_URL)
}

/* 用输入框里的明文 Token 现探一次远端。保存前调用：测试不通过就不该
   把无效 Token 存进库，否则列表里会一直显示一个假的「已授权」 */
export function testCredential(input: TestCredentialInput): Promise<ConnectionTestResult> {
  return request<ConnectionTestResult>(`${BASE_URL}/test`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
}

/* 按 platform 覆盖：同一个平台再次保存就是重新授权，不会多出一条。
   保存 = 后端先拿 Token 问远端，通过了才落库；不过回 400，
   request() 抛 ApiError（message 是「Token 无效或已过期」这类原因） */
export function saveCredential(input: SaveCredentialInput): Promise<SaveCredentialResult> {
  return request<SaveCredentialResult>(BASE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
}

/* 返回 { ok: true } 而不是 204：request() 统一读 JSON，
   空响应体在 res.json() 那里会抛解析错误 */
export function deleteCredential(id: number): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>(`${BASE_URL}/${id}`, { method: 'DELETE' })
}
