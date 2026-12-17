import { Router } from 'express'
import { db } from '../db'
import { getProvider } from '../external/providers/factory'
import { isCredentialDecryptable } from '../utils/credentials'
import { encryptToken } from '../utils/crypto'
import { badRequest, parseId, toRequiredText } from '../utils/http'

/* 全局平台授权（FR-13）：一个平台一份 Token，所有项目复用（表结构见
   db.ts 的 platform_credentials）。保存接口（POST /credentials）在落库前
   一定先拿 Token 问一次远端，问不通就不存——它是「已授权」这三个字唯一的
   来源，不能由请求体自己声称。「测试连接」（POST /credentials/test）保留
   给「只测不存」的场景，同样用请求体里的明文 Token 现探一次，不落库。

   三条安全底线在这里落地（铁律 8）：
   1. 明文 Token 只在请求体里出现一次，加密后就地丢掉，不写日志。
   2. 任何响应都不含 access_token_encrypted，前端只能看到「已授权」。
   3. 本文件不 import 任何组装 Evidence Pack 的模块，也不把 token 往外传。 */

const PLATFORMS = ['github', 'gitlab', 'gitee'] as const
type PlatformId = (typeof PLATFORMS)[number]

function isPlatform(value: string): value is PlatformId {
  return (PLATFORMS as readonly string[]).includes(value)
}

/* 响应体的行。密文只用于后端判断能否用当前 ENCRYPTION_KEY 解密，
   映射响应时剥掉，永远不出接口 */
interface CredentialRow {
  id: number
  platform: string
  account_name: string | null
  created_at: string
  updated_at: string
}

interface CredentialDbRow extends CredentialRow {
  access_token_encrypted: string
}

const selectCredentials = db.prepare(`
  SELECT id, platform, account_name, created_at, updated_at, access_token_encrypted
  FROM platform_credentials
  ORDER BY id
`)

/* 重新授权 = 覆盖同一个 platform 的那一行，不是插第二条：
   platform 有 UNIQUE 约束，INSERT 撞上时改走 UPDATE。
   updated_at 要显式写——SQLite 的 DEFAULT 只在 INSERT 时生效 */
const upsertCredential = db.prepare(`
  INSERT INTO platform_credentials (platform, account_name, access_token_encrypted)
  VALUES (?, ?, ?)
  ON CONFLICT(platform) DO UPDATE SET
    account_name = excluded.account_name,
    access_token_encrypted = excluded.access_token_encrypted,
    updated_at = datetime('now')
`)

const deleteCredentialById = db.prepare('DELETE FROM platform_credentials WHERE id = ?')

const router = Router()

// GET /api/settings/credentials
/* 每行多回一个 is_valid：密文当前能不能用 ENCRYPTION_KEY 解开。
   解不开（换过密钥 / 密文损坏）只标 false，不抛异常——
   设置页据此显示「凭据已失效，请重新保存」，其余行照常展示 */
router.get('/credentials', (_req, res) => {
  const rows = selectCredentials.all() as CredentialDbRow[]
  res.json(
    rows.map(({ access_token_encrypted, ...row }) => ({
      ...row,
      is_valid: isCredentialDecryptable(access_token_encrypted),
    })),
  )
})

/* POST /api/settings/credentials —— 保存 = 真实验证 + 落库，一步做完。

   以前这个接口不碰远端，请求体里填什么就存什么，随便一串字符都能换来
   一条「已授权」。前端虽然先调 /test 再保存，但那只是前端自觉：
   直接打接口、或者 /test 挂掉时走兜底逻辑，假 Token 照样能进库（2026-11-16 修）。
   现在验证在服务端这一层，绕过前端也绕不过去。

   请求体只认 platform 和 access_token；account_name 不再接收——
   账号名由远端返回（GitHub 的 login），用户手填的字符串和 Token 之间
   没有任何绑定关系，存下来只能误导人。 */
router.post('/credentials', async (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>

  const platform = toRequiredText(body.platform)
  if (!platform) {
    badRequest(res, 'platform 为必填项', 'platform')
    return
  }
  if (!isPlatform(platform)) {
    badRequest(res, `platform 只支持 ${PLATFORMS.join(' / ')}`, 'platform')
    return
  }

  /* trim 过的 Token：从网页复制时经常带换行，末尾多一个 \n 会让请求头
     变成非法值，远端报的错误和真正的原因对不上 */
  const accessToken = toRequiredText(body.access_token)
  if (!accessToken) {
    badRequest(res, 'access_token 为必填项', 'access_token')
    return
  }

  try {
    /* 三个平台都先验证再落库，走同一个工厂：账号名只能来自远端，
       不拿请求体里的 account_name 顶替——那等于把「未验证的字符串」
       伪装成「已确认的账号」 */
    const provider = getProvider(platform, accessToken)
    const result = await provider.testConnection()
    if (!result.ok) {
      /* 400 而不是 500：问题在请求体里的 Token，不在服务端。
         field 指向输入框，前端据此把错误显示在 Token 那一格下面 */
      badRequest(res, result.error ?? 'Token 无效或无法获取账号信息，请检查。', 'access_token')
      return
    }

    /* 一票否决：ok:true 但没拿到账号名，说明远端没确认这串 Token 属于谁，
       这种「验证了个寂寞」的结果不能存——存下去就是一条 account_name 为
       NULL 的假授权，界面上还得靠文案去圆。宁可这次保存失败，也不留脏行 */
    const accountName = result.username?.trim()
    if (!accountName) {
      badRequest(res, 'Token 无效或无法获取账号信息，请检查。', 'access_token')
      return
    }

    upsertCredential.run(platform, accountName, encryptToken(accessToken))
    /* 不回整行、不回密文：用户名就是这次保存的结果，前端要用的是它 */
    res.json({ ok: true, username: accountName })
  } catch (err) {
    /* 最常见的是没配 ENCRYPTION_KEY。把原因带回去——它只提变量名，
       不含密钥本身；明文 Token 无论如何不进日志、不进响应 */
    const message = err instanceof Error ? err.message : '保存授权失败'
    console.error('POST /api/settings/credentials failed:', message)
    res.status(500).json({ error: message })
  }
})

/* POST /api/settings/credentials/test
   用请求体里的明文 Token 请求一次 GET /user，回答「这串 Token 现在还能不能用」，
   顺带回一个 username。不落库、不读已保存的密文：测的必须是输入框里的新值。
   保存接口已经内置同样的验证，这个端点留给「先看看这串 Token 是谁的」的场景。

   远端失败回 200 + `{ ok: false, error }`，而不是 401：401 是「后端拒绝了
   这次请求」，这里是「后端替你去问远端，远端说 Token 不行」，
   两者前端处理方式不同（后者要显示在表单下方，不是弹登录框）。

   三个平台走同一个工厂（../external/providers/factory），不按平台写分支：
   加平台时只改工厂，这里不用跟着动。 */
router.post('/credentials/test', async (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>

  const platform = toRequiredText(body.platform)
  if (!platform) {
    badRequest(res, 'platform 为必填项', 'platform')
    return
  }
  if (!isPlatform(platform)) {
    badRequest(res, `platform 只支持 ${PLATFORMS.join(' / ')}`, 'platform')
    return
  }
  const accessToken = toRequiredText(body.access_token)
  if (!accessToken) {
    badRequest(res, 'access_token 为必填项', 'access_token')
    return
  }

  try {
    const provider = getProvider(platform, accessToken)
    /* 只回 ok / error，绝不把 Token 回显或写日志（铁律 8） */
    res.json(await provider.testConnection())
  } catch (err) {
    /* 构造函数为空 token 会抛，但那在上面的 toRequiredText 已经挡掉；
       走到这里的是不可预期的错误 */
    console.error(
      'POST /api/settings/credentials/test failed:',
      err instanceof Error ? err.message : err,
    )
    res.status(500).json({ error: '测试连接失败' })
  }
})

// DELETE /api/settings/credentials/:id
router.delete('/credentials/:id', (req, res) => {
  const id = parseId(req.params.id)
  if (id === null) {
    badRequest(res, 'id 不合法', 'id')
    return
  }

  const changes = deleteCredentialById.run(id).changes
  if (changes === 0) {
    res.status(404).json({ error: '授权不存在' })
    return
  }

  /* 用对象而不是 204 空响应：前端 request() 统一读 JSON，
     204 没有响应体会在 res.json() 那里抛解析错误 */
  res.json({ ok: true })
})

export default router
