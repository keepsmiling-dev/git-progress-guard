/* 本地脱敏：Evidence Pack 离开本机之前，把密钥、令牌、敏感路径换成占位符。

   铁律 8（敏感信息不外发）。这一层是发往模型前的唯一出口，pack.ts 组装完
   最后调一次。只换字符串的「值」，不动结构：字段名、source_id、类型一律
   原样保留，否则 validate.ts 的白名单和前端按字段名读的地方会一起崩。

   宁严勿松。多洗掉一段上下文，模型顶多判「证据不足」（铁律 7）；
   漏一个就是明文出了本机，收不回来。 */

import type { EvidencePack } from '../agent/types'

export const REDACTED_KEY = '[REDACTED_KEY]'
export const REDACTED_PATH = '[REDACTED_PATH]'
export const REDACTED_EMAIL = '[REDACTED_EMAIL]'
export const REDACTED_TOKEN = '[REDACTED_TOKEN]'

/* ---------- 1. 有固定前缀的密钥 ----------

   前缀本身就是特征，这一类最不容易误伤，先处理：后面的通用规则只处理
   剩下的部分，不会被已经换掉的占位符再洗一遍。 */
const KEY_PATTERNS: readonly RegExp[] = [
  /\bsk-(?:ant-)?[A-Za-z0-9_-]{10,}/g, // OpenAI / Anthropic
  /\bsk_(?:live|test)_[A-Za-z0-9]{10,}/g, // Stripe
  /\b(?:gh[pousr]|github_pat)_[A-Za-z0-9_]{10,}/g, // GitHub
  /\bglpat-[A-Za-z0-9_-]{10,}/g, // GitLab
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, // AWS Access Key ID
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g, // Slack
  /\bAIza[0-9A-Za-z_-]{30,}/g, // Google API Key
  /\bnpm_[A-Za-z0-9]{20,}/g, // npm
  /\bhf_[A-Za-z0-9]{20,}/g, // Hugging Face
]

/* JWT：三段 base64url 用点连起来，头两段几乎总以 eyJ 开头 */
const JWT_PATTERN = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g

/* Bearer 后面跟的那串。保留 Bearer 这个词，模型还看得出这是认证头 */
const BEARER_PATTERN = /\b(Bearer)\s+[A-Za-z0-9._~+/=-]{10,}/gi

/* key=value / key: value 形式的凭据。键名是枚举出来的，不是任意词，
   值至少 4 位且不是 null/true 这类字面量——commit message 里
   「password: none」不该被洗成占位符 */
const KV_PATTERN =
  /\b(password|passwd|pwd|secret|api[_-]?key|access[_-]?key|auth[_-]?token|token|authorization)\b(\s*[:=]\s*)(["']?)([^\s"',;]{4,})\3/gi

/* 这些值不是凭据本身：字面量，或者认证方案名（`Authorization: Bearer <token>`
   里的 Bearer 已经由上一条规则处理，轮到这条时它只是方案名） */
const KV_SKIP_VALUES = new Set([
  'null',
  'none',
  'true',
  'false',
  'undefined',
  'required',
  'bearer',
  'basic',
  'digest',
])

/* ---------- 2. 邮箱 ----------

   整段替换：发出去的是「谁的地址」，不是「有没有地址」。 */
const EMAIL_PATTERN = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g

/* ---------- 3. 敏感路径 ----------

   逐个「词」判断，不按整条字符串判断：任务标题里正常写到 password
   三个字（「重构密码模块」）不该整条被洗掉，否则模型什么也读不出来。

   词 = 连续的非空白、非标点字符。中英文标点都当分隔符，中文正文里
   路径两边常常没有任何空白。 */
const PATH_TOKEN = /[^\s"'`()<>[\]{},;、，。；：]+/g

const SENSITIVE_PATH =
  /\.env(?:\.\w+)?|id_(?:rsa|dsa|ecdsa|ed25519)|secret|passw(?:or)?d|credential|private[_-]?key|\.pem|\.p12|\.pfx|\.npmrc|\.netrc|\.pgpass|\.htpasswd|terraform\.tfstate/i

/* 「像路径」：带分隔符、以点开头、或带文件扩展名。
   id_rsa / .env 这类没有分隔符但本身就是敏感文件名的词，单独认 */
const LOOKS_LIKE_PATH = /[/\\]|^\.|\.[A-Za-z0-9]{1,6}$/
const BARE_SENSITIVE_FILE =
  /^(?:\.env(?:\.\w+)?|id_(?:rsa|dsa|ecdsa|ed25519)|\.npmrc|\.netrc|\.pgpass|\.htpasswd)$/i

/* ---------- 4. 通用长串 Token ----------

   没有前缀可认的高熵字符串（base64、自定义 token）。判定条件：够长，
   且大写、小写、数字各至少出现一次——真实 token 基本都满足。 */
const LONG_TOKEN = /[A-Za-z0-9_-]{32,}/g

/* 纯十六进制的长串是 git 对象的 SHA（head 是完整 40 位），
   洗掉它等于把「这条证据指向哪个提交」一起洗掉了 */
const GIT_HASH = /^[0-9a-fA-F]{7,64}$/

function redactKeys(text: string): string {
  let result = text
  for (const pattern of KEY_PATTERNS) {
    result = result.replace(pattern, REDACTED_KEY)
  }

  result = result.replace(JWT_PATTERN, REDACTED_TOKEN)
  result = result.replace(BEARER_PATTERN, `$1 ${REDACTED_TOKEN}`)
  result = result.replace(
    KV_PATTERN,
    (match, key: string, sep: string, quote: string, value: string) => {
      if (KV_SKIP_VALUES.has(value.toLowerCase())) return match
      /* 前面几条规则留下的占位符不再洗一遍，否则 key 和 token 的区别就没了 */
      if (value.startsWith('[REDACTED_')) return match
      return `${key}${sep}${quote}${REDACTED_TOKEN}${quote}`
    },
  )

  return result
}

function redactPaths(text: string): string {
  return text.replace(PATH_TOKEN, (token) => {
    if (!SENSITIVE_PATH.test(token)) return token
    if (!LOOKS_LIKE_PATH.test(token) && !BARE_SENSITIVE_FILE.test(token)) return token
    return REDACTED_PATH
  })
}

function redactLongTokens(text: string): string {
  return text.replace(LONG_TOKEN, (token) => {
    if (GIT_HASH.test(token)) return token
    if (!/[A-Z]/.test(token) || !/[a-z]/.test(token) || !/[0-9]/.test(token)) {
      return token
    }
    return REDACTED_TOKEN
  })
}

/* 单条字符串的脱敏，顺序有讲究：
   先认前缀（最准），再认结构化串（邮箱、路径），最后才用通用规则兜底——
   反过来的话，通用规则会先把带前缀的 key 拆成几段，前缀就认不出来了 */
export function redactString(text: string): string {
  let result = redactKeys(text)
  result = result.replace(EMAIL_PATTERN, REDACTED_EMAIL)
  result = redactPaths(result)
  return redactLongTokens(result)
}

/* 深拷贝式遍历：只换字符串的值，对象和数组的结构原样复制一份。
   原地改会污染调用方手里的 pack（重试复用同一份），
   而 pack 在别处还要按原文做一致性校验 */
function redactDeep(value: unknown): unknown {
  if (typeof value === 'string') return redactString(value)
  if (Array.isArray(value)) return value.map(redactDeep)
  if (value !== null && typeof value === 'object') {
    const copy: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value)) {
      copy[key] = redactDeep(item)
    }
    return copy
  }
  return value
}

/** 返回清洗后的新对象，入参不受影响 */
export function redactSensitiveData(pack: EvidencePack): EvidencePack {
  return redactDeep(pack) as EvidencePack
}
