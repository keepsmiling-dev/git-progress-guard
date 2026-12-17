import crypto from 'node:crypto'

/* 外部平台 Access Token 的本地加解密（FR-13）。
   存在 platform_credentials.access_token_encrypted 的只能是本文件的输出
   （2026-11-16 起 Token 改为账号级；project_integrations 的同名列已不再写），
   明文 token 不落库、不进日志、不进接口响应、不进 Evidence Pack（铁律 8）。

   算法用 aes-256-ctr：CTR 只保证机密性，不保证完整性——密文被改一个字节，
   解密出来就是另一段乱码，且不会报错。当前是本地单人使用、密钥和库都在
   同一台机器上，拿得到库的人基本也拿得到密钥，CTR 够用；以后如果要把库
   备份同步到别处，再换 aes-256-gcm（多一个 auth tag，格式要变成三段）。 */

const ALGORITHM = 'aes-256-ctr'
const KEY_LENGTH = 32
/* AES 分组长度固定 16 字节。CTR 模式不要求 IV 随机（这里仍然随机），
   但每次加密必须不同：同一个 key + 同一个 iv 会把两段明文异或出来 */
const IV_LENGTH = 16

/* scrypt 本身很慢（内存硬函数，故意的），每次加解密都跑一遍没必要。
   第一次用到时派生一次、缓存起来。缓存的是 Buffer 而不是密钥字符串，
   避免把 process.env 里的原文多留一份。 */
let cachedKey: Buffer | null = null

function getKey(): Buffer {
  if (cachedKey) return cachedKey

  const secret = process.env.ENCRYPTION_KEY
  /* 不在模块加载时直接抛：没配 token 的项目根本用不到加密，
     整个服务不该因为一个还没开通的功能起不来。等到真正要加解密时再报错，
     错误信息直接告诉运维该配哪个变量 */
  if (!secret) {
    throw new Error('[crypto] 缺少环境变量 ENCRYPTION_KEY，无法加解密外部平台 Token')
  }

  /* 固定盐 'salt'：这里派生的是「用口令生成定长密钥」，不是存用户密码。
     ENCRYPTION_KEY 本身是高熵随机串，盐的防彩虹表作用有限；固定盐保证
     同一台机器上每次派生结果一致，换随机盐就必须单独存盐，多一个要保管的东西 */
  cachedKey = crypto.scryptSync(secret, 'salt', KEY_LENGTH)
  return cachedKey
}

/**
 * 加密 token，返回 `ivHex:encryptedHex`。
 * 空串直接拒绝：空 token 没有任何意义，存进去只会在同步时拿到 401。
 */
export function encryptToken(text: string): string {
  if (typeof text !== 'string' || text.length === 0) {
    throw new Error('[crypto] encryptToken 需要非空字符串')
  }

  const iv = crypto.randomBytes(IV_LENGTH)
  const cipher = crypto.createCipheriv(ALGORITHM, getKey(), iv)
  // update 用 utf8 读、输出 Buffer，final 把最后一块冲出来，两段必须拼上
  const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()])

  return `${iv.toString('hex')}:${encrypted.toString('hex')}`
}

/**
 * 解密 `encryptToken` 的输出，还原原始 token。
 * 格式不对（段数、十六进制、IV 长度）一律抛错，不猜、不返回空串——
 * 调用方把错误当成「配置损坏」处理，比拿一个空 token 去请求远端更安全。
 */
export function decryptToken(hash: string): string {
  if (typeof hash !== 'string') {
    throw new Error('[crypto] decryptToken 需要字符串')
  }

  const parts = hash.split(':')
  if (parts.length !== 2) {
    throw new Error('[crypto] 密文格式不正确，应为 ivHex:encryptedHex')
  }

  const ivHex = parts[0]
  const encryptedHex = parts[1]
  /* 长度已经保证两段都在；这里再判一次是给 noUncheckedIndexedAccess 收窄类型 */
  if (!ivHex || !encryptedHex) {
    throw new Error('[crypto] 密文格式不正确，应为 ivHex:encryptedHex')
  }

  /* 必须是纯十六进制且长度正确。Buffer.from(x, 'hex') 遇到非法字符会静默
     丢掉后面的内容，不校验的话半个 IV 也能「解密」出一段垃圾 */
  if (ivHex.length !== IV_LENGTH * 2 || !/^[0-9a-f]+$/i.test(ivHex)) {
    throw new Error('[crypto] 密文 IV 不合法')
  }
  if (encryptedHex.length === 0 || encryptedHex.length % 2 !== 0) {
    throw new Error('[crypto] 密文数据不合法')
  }
  if (!/^[0-9a-f]+$/i.test(encryptedHex)) {
    throw new Error('[crypto] 密文数据不合法')
  }

  const decipher = crypto.createDecipheriv(ALGORITHM, getKey(), Buffer.from(ivHex, 'hex'))
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(encryptedHex, 'hex')),
    decipher.final(),
  ])

  /* CTR 没有完整性校验：ENCRYPTION_KEY 换了或密文被改过时，解密不会抛错，
     只会还原出一段乱码（含 U+FFFD 或控制字符），再拿去请求远端只会得到
     一个误导性的 401。平台 Token 都是可打印 ASCII（无空白），这里按这个
     口径校验；解不出合法 Token 说明密文和当前密钥不匹配，明确报错让
     调用方提示用户重新保存授权 */
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(decrypted)
  } catch {
    throw new Error('[crypto] 密文无法用当前 ENCRYPTION_KEY 解密，请重新保存授权')
  }
  if (!/^[\x21-\x7e]+$/.test(text)) {
    throw new Error('[crypto] 密文无法用当前 ENCRYPTION_KEY 解密，请重新保存授权')
  }

  return text
}
