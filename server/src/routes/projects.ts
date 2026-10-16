import { Router } from 'express'
import { db } from '../db'
import { badRequest, toNullableText, toRequiredText } from '../utils/http'

export interface Project {
  id: number
  name: string
  repo_path: string
  branch: string
  timezone: string
  description: string | null
  enabled: number
  created_at: string
  updated_at: string
}

const router = Router()

// sql预编译语句对象
const selectAll = db.prepare('SELECT * FROM projects ORDER BY id ASC')
const selectById = db.prepare('SELECT * FROM projects WHERE id = ?')
const insertProject = db.prepare(`
  INSERT INTO projects (name, repo_path, branch, timezone, description)
  VALUES (@name, @repoPath, @branch, @timezone, @description)
`)

// better-sqlite3 抛出的错误带 code 字段，唯一约束冲突是客户端问题
function isUniqueViolation(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err as { code?: string }).code === 'SQLITE_CONSTRAINT_UNIQUE'
  )
}

// GET /api/projects
router.get('/', (_req, res) => {
  try {
    const projects = selectAll.all() as Project[]
    // 将项目数组转成json发送
    res.json(projects)
  } catch (err) {
    console.error('GET /api/projects failed:', err)
    res.status(500).json({ error: '查询项目列表失败' })
  }
})

// POST /api/projects
router.post('/', (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>

  // 判断类型正确并去空赋值
  const name = toRequiredText(body.name)
  const repoPath = toRequiredText(body.repoPath)

  // 安全判断
  if (!name) {
    badRequest(res, 'name 为必填项', 'name')
    return
  }
  if (!repoPath) {
    badRequest(res, 'repoPath 为必填项', 'repoPath')
    return
  }

  /* 选填字段没传时给什么：branch / timezone 补默认值，description 存 NULL
     ——「没填」和「填了空串」在库里是两回事。
     toNullableText 把空串和只有空白的都归到 null，所以 ?? 两边一起兜住 */
  const branch = toNullableText(body.branch) ?? 'main'
  const timezone = toNullableText(body.timezone) ?? 'Asia/Shanghai'
  const description = toNullableText(body.description)

  try {
    const info = insertProject.run({ name, repoPath, branch, timezone, description })
    const project = selectById.get(Number(info.lastInsertRowid)) as Project
    res.status(201).json(project)
  } catch (err) {
    if (isUniqueViolation(err)) {
      badRequest(res, 'repoPath 已存在', 'repoPath')
      return
    }
    console.error('POST /api/projects failed:', err)
    res.status(500).json({ error: '创建项目失败' })
  }
})

export default router
