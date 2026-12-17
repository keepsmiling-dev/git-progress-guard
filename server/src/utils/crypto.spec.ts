import { beforeAll, describe, expect, it } from 'vitest'
import { decryptToken, encryptToken } from './crypto'

beforeAll(() => {
  process.env.ENCRYPTION_KEY = 'test-encryption-key-for-unit-tests-0123456789'
})

describe('encryptToken / decryptToken', () => {
  it('可打印 ASCII 的 token 加密后能原样解出', () => {
    const token = 'ghp_abcdefghijklmnopqrstuvwxyz0123456789'
    expect(decryptToken(encryptToken(token))).toBe(token)
  })

  it('密文被改过时不再静默解出乱码，而是明确报错', () => {
    const [ivHex, dataHex] = encryptToken('a'.repeat(30)).split(':')
    /* 翻转密文首字节的最高位：CTR 下明文首字节会变成非 ASCII，
       解出来不再匹配可打印 ASCII 的 Token 口径 */
    const first = parseInt(dataHex!.slice(0, 2), 16) ^ 0x80
    const tampered = `${ivHex}:${first.toString(16).padStart(2, '0')}${dataHex!.slice(2)}`

    expect(() => decryptToken(tampered)).toThrow(/ENCRYPTION_KEY/)
  })

  it('密文格式不合法时继续抛错', () => {
    expect(() => decryptToken('not-a-valid-cipher')).toThrow()
  })
})
