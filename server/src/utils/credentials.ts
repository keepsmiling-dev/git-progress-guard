import type { Response } from 'express'
import { db } from '../db'
import { decryptToken } from './crypto'

/* 账号级平台凭据的统一读取入口（FR-13）。

   以前 check-remote / pr-trends / PUT 分支校验 / 外部审查 / 设置页各自
   SELECT 密文再调 decryptToken，解密失败时有的回 500、有的只记 failed
   快照，前端拿到的提示也不一致。现在统一从这里取：
   - 行不存在 → missing，由调用方沿用各自的「尚未配置」400；
   - 密文解不开（换了 ENCRYPTION_KEY 或密文损坏）→ decrypt_failed，
     调用方统一回 422 + code=CREDENTIAL_DECRYPT_FAILED，不再 500。

   密文只在后端内存里用于解密，不出现在任何响应和日志里（铁律 8）。 */

export const CREDENTIAL_DECRYPT_FAILED = 'CREDENTIAL_DECRYPT_FAILED'
export const CREDENTIAL_DECRYPT_FAILED_MESSAGE =
  '平台授权凭据已失效，请到设置页重新保存 Token'

const selectCredentialToken = db.prepare(
  'SELECT access_token_encrypted FROM platform_credentials WHERE platform = ?',
)

interface CredentialTokenRow {
  access_token_encrypted: string
}

export type PlatformCredentialLoad =
  | { ok: true; token: string }
  | { ok: false; reason: 'missing' }
  | { ok: false; reason: 'decrypt_failed'; error: string }

export function loadPlatformCredential(platform: string): PlatformCredentialLoad {
  const row = selectCredentialToken.get(platform) as CredentialTokenRow | undefined
  if (!row) return { ok: false, reason: 'missing' }

  try {
    return { ok: true, token: decryptToken(row.access_token_encrypted) }
  } catch (err) {
    /* 只写解密器给的固定原因，不打印密文或明文 Token */
    console.error(
      `[credentials] ${platform} 平台授权凭据解密失败:`,
      err instanceof Error ? err.message : err,
    )
    return { ok: false, reason: 'decrypt_failed', error: CREDENTIAL_DECRYPT_FAILED_MESSAGE }
  }
}

/* 设置页列表用：只判断这条密文当前能不能解开，不解密出 Token，
   也不把失败当异常抛出去（列表里某一行失效不能让整页崩掉） */
export function isCredentialDecryptable(encrypted: string): boolean {
  try {
    decryptToken(encrypted)
    return true
  } catch {
    return false
  }
}

/* 统一的「凭据解密失败」响应：422 是业务前置条件不满足，
   不是服务端故障；前端按 code 识别并引导去设置页重新授权 */
export function sendCredentialDecryptFailed(res: Response): void {
  res.status(422).json({
    code: CREDENTIAL_DECRYPT_FAILED,
    error: CREDENTIAL_DECRYPT_FAILED_MESSAGE,
  })
}
