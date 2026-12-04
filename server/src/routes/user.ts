import { Router } from 'express'
import { db } from '../db'
import { badRequest } from '../utils/http'
import { updateUserProfileSchema } from '../validators/user'

/* 当前用户资料（单用户本地工具，固定一行 id = 1）。

   安全边界：更新目标在 SQL 里写死 WHERE id = 1，请求体里的任何 id
   都不会进语句；z.object 默认丢弃未知字段，传 id 既不会报错也不会生效。

   better-sqlite3 是同步 API，这里不需要 async/await；UPDATE 之后再读一次，
   返回给前端的就是落库后的真实值（含数据库生成的 updated_at），
   不让前端拿请求体里的 name 自己拼一个「看起来成功」的响应。 */

interface UserProfileRow {
  id: number
  name: string
  updated_at: string
}

const selectProfile = db.prepare(
  'SELECT id, name, updated_at FROM user_profile WHERE id = 1',
)

const updateProfile = db.prepare(
  "UPDATE user_profile SET name = ?, updated_at = datetime('now') WHERE id = 1",
)

const router = Router()

// GET /api/user/profile
router.get('/profile', (_req, res) => {
  const row = selectProfile.get() as UserProfileRow | undefined
  if (!row) {
    /* 正常启动时 db.ts 已经种过这一行；走到这里说明库结构被外部改过，
       是服务端状态问题，不是请求问题 */
    res.status(500).json({ error: '用户资料尚未初始化' })
    return
  }
  res.json(row)
})

// PUT /api/user/profile
router.put('/profile', (req, res) => {
  const parsed = updateUserProfileSchema.safeParse(req.body ?? {})
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    const field = issue?.path[0]
    badRequest(
      res,
      issue?.message ?? '请求参数不合法',
      typeof field === 'string' && field !== '' ? field : undefined,
    )
    return
  }

  try {
    const changes = updateProfile.run(parsed.data.name).changes
    if (changes === 0) {
      res.status(500).json({ error: '用户资料尚未初始化' })
      return
    }

    const row = selectProfile.get() as UserProfileRow | undefined
    if (!row) {
      res.status(500).json({ error: '读取用户资料失败' })
      return
    }
    res.json(row)
  } catch (err) {
    console.error(
      'PUT /api/user/profile failed:',
      err instanceof Error ? err.message : String(err),
    )
    res.status(500).json({ error: '保存用户资料失败' })
  }
})

export default router
