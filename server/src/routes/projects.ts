import { Router } from 'express'
import { db } from '../db'

export interface Project {
  id: number
  name: string
  repo_path: string
  branch: string
  timezone: string
  enabled: number
  created_at: string
  updated_at: string
}

const router = Router()

const selectAll = db.prepare('SELECT * FROM projects ORDER BY id ASC')
const selectById = db.prepare('SELECT * FROM projects WHERE id = ?')
const insertProject = db.prepare(`
  INSERT INTO projects (name, repo_path, branch, timezone)
  VALUES (@name, @repoPath, @branch, @timezone)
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
    res.json(projects)
  } catch (err) {
    console.error('GET /api/projects failed:', err)
    res.status(500).json({ error: '查询项目列表失败' })
  }
})

// POST /api/projects
router.post('/', (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>

  const name = typeof body.name === 'string' ? body.name.trim() : ''
  const repoPath = typeof body.repoPath === 'string' ? body.repoPath.trim() : ''

  if (!name) {
    res.status(400).json({ error: 'name 为必填项' })
    return
  }
  if (!repoPath) {
    res.status(400).json({ error: 'repoPath 为必填项' })
    return
  }

  const branch =
    typeof body.branch === 'string' && body.branch.trim()
      ? body.branch.trim()
      : 'main'
  const timezone =
    typeof body.timezone === 'string' && body.timezone.trim()
      ? body.timezone.trim()
      : 'Asia/Shanghai'

  try {
    const info = insertProject.run({ name, repoPath, branch, timezone })
    const project = selectById.get(Number(info.lastInsertRowid)) as Project
    res.status(201).json(project)
  } catch (err) {
    if (isUniqueViolation(err)) {
      res.status(400).json({ error: 'repoPath 已存在' })
      return
    }
    console.error('POST /api/projects failed:', err)
    res.status(500).json({ error: '创建项目失败' })
  }
})

export default router
