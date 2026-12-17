import { beforeAll, describe, expect, it } from 'vitest'
import { db } from '../db'
import { encryptToken } from './crypto'
import {
  CREDENTIAL_DECRYPT_FAILED,
  CREDENTIAL_DECRYPT_FAILED_MESSAGE,
  isCredentialDecryptable,
  loadPlatformCredential,
  sendCredentialDecryptFailed,
} from './credentials'

beforeAll(() => {
  process.env.ENCRYPTION_KEY = 'credentials-spec-encryption-key-0123456789'
})

function tamperCipher(encrypted: string): string {
  const [ivHex, dataHex] = encrypted.split(':')
  const first = parseInt(dataHex!.slice(0, 2), 16) ^ 0x80
  return `${ivHex}:${first.toString(16).padStart(2, '0')}${dataHex!.slice(2)}`
}

describe('loadPlatformCredential', () => {
  it('没有该平台授权时返回 missing', () => {
    expect(loadPlatformCredential('gitlab')).toEqual({ ok: false, reason: 'missing' })
  })

  it('正常密文返回解密后的 Token', () => {
    const encrypted = encryptToken('gitee_token_123456')
    db.prepare(
      'INSERT INTO platform_credentials (platform, account_name, access_token_encrypted) VALUES (?, ?, ?)',
    ).run('gitee', 'paddie', encrypted)

    expect(loadPlatformCredential('gitee')).toEqual({ ok: true, token: 'gitee_token_123456' })
    expect(isCredentialDecryptable(encrypted)).toBe(true)
  })

  it('密文损坏 / 密钥不匹配时返回 decrypt_failed，不抛异常', () => {
    const bad = tamperCipher(encryptToken('github_token_123456'))
    db.prepare(
      'INSERT INTO platform_credentials (platform, account_name, access_token_encrypted) VALUES (?, ?, ?)',
    ).run('github', 'paddie', bad)

    expect(loadPlatformCredential('github')).toEqual({
      ok: false,
      reason: 'decrypt_failed',
      error: CREDENTIAL_DECRYPT_FAILED_MESSAGE,
    })
    expect(isCredentialDecryptable(bad)).toBe(false)
  })

  it('统一响应为 422 + CREDENTIAL_DECRYPT_FAILED', () => {
    let status = 0
    let body: unknown = null
    const fakeRes = {
      status(code: number) {
        status = code
        return this
      },
      json(payload: unknown) {
        body = payload
        return this
      },
    }

    sendCredentialDecryptFailed(fakeRes as never)

    expect(status).toBe(422)
    expect(body).toEqual({
      code: CREDENTIAL_DECRYPT_FAILED,
      error: CREDENTIAL_DECRYPT_FAILED_MESSAGE,
    })
  })
})
