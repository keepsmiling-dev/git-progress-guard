import { Router } from 'express'
import { db } from '../db'

export interface Project {
  id: number
  name: string
  repo_path: string
  branch: string
  timezone: string
  /* 选填说明。SQLite 里没填就是 NULL，所以是 string | null，不是可选属性——
     「字段存在、值是空」和「字段不存在」在这里是两件不同的事 */
  description: string | null
  enabled: number
  created_at: string
  updated_at: string
}

const router = Router()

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

  /* 400 一律带上 field，指名是哪个字段有问题。
     前端要靠它把错误钉到对应的输入框下面，
     否则只能去猜文案——文案一改就失效（见 client/src/views/AddProjectView.vue）。
     500 不带：那是服务端自己的问题，改哪个输入框都没用 */
  if (!name) {
    res.status(400).json({ error: 'name 为必填项', field: 'name' })
    return
  }
  if (!repoPath) {
    res.status(400).json({ error: 'repoPath 为必填项', field: 'repoPath' })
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

  /* 和 name / repoPath 的写法不一样：那两个是必填，空就报错；
     这个是选填，所以空着不报错，转成 null 存进去。
     没走同一套 ? : '默认值' 是因为它的「默认值」就是 NULL */
  const description =
    typeof body.description === 'string' && body.description.trim()
      ? body.description.trim()
      : null

  try {
    const info = insertProject.run({ name, repoPath, branch, timezone, description })
    const project = selectById.get(Number(info.lastInsertRowid)) as Project
    res.status(201).json(project)
  } catch (err) {
    if (isUniqueViolation(err)) {
      res.status(400).json({ error: 'repoPath 已存在', field: 'repoPath' })
      return
    }
    console.error('POST /api/projects failed:', err)
    res.status(500).json({ error: '创建项目失败' })
  }
})

export default router
