import { Router } from 'express'
import { db } from '../db'
import {
  badRequest,
  parseId,
  requireProject,
  toRequiredText,
} from '../utils/http'

/* 纠错记录（FR-09「历史与纠错」）：用户标记评估有误并写明原因，
   后续评估可参考。当前只做写入与查询，M3 接 AI 时再把 recent 纠错
   拼进 Evidence Pack 的输入。

   为什么单独一张表而不是挂在 reviews 上：M1/M2 的审查只落 snapshots，
   reviews 至今没有写入方（见 docs/数据模型.md），现在没有稳定的评估行
   可以挂纠错。等 M3 写入 reviews 后，纠错仍然是「跨多次评估生效」的
   规则性反馈，不该跟着某一次评估级联走——所以独立成表，project_id 定归属。 */

interface Correction {
  id: number
  project_id: number
  task_id: number | null
  content: string
  created_at: string
}

/* 默认条数和上限沿用 snapshots.ts 的口径（默认 20 → 这里 10），
   理由相同：非法 limit 回 400，不静默退回默认值 */
const DEFAULT_LIMIT = 10
const MAX_LIMIT = 100

/* limit 取值：不传用默认，非法或超上限返回 null 由调用方回 400 */
function parseLimit(value: unknown): number | null {
  if (value === undefined || value === '') return DEFAULT_LIMIT
  if (typeof value !== 'string') return null
  const n = Number(value)
  if (!Number.isInteger(n) || n < 1 || n > MAX_LIMIT) return null
  return n
}

const router = Router()

/* created_at 只到秒 */
const selectByProject = db.prepare(`
  SELECT * FROM corrections
  WHERE project_id = ?
  ORDER BY created_at DESC, id DESC
  LIMIT ?
`)
const selectCorrectionById = db.prepare('SELECT * FROM corrections WHERE id = ?')
const selectTaskById = db.prepare('SELECT project_id FROM tasks WHERE id = ?')
const insertCorrection = db.prepare(`
  INSERT INTO corrections (project_id, task_id, content)
  VALUES (@projectId, @taskId, @content)
`)

/* task_id 是选填的。传了就必须是正整数、存在、且属于同一个项目——
   外键只能保证 tasks 表里有这一行，保证不了它归谁；
   a 项目的纠错挂到 b 项目的任务上，要等 M3 按任务汇总纠错时才看得出来。
   和 tasks.ts 的 resolveMilestone 同一种判断（返回 { error }，由调用方发 400） */
function resolveTask(
  value: unknown,
  projectId: number
): { id: number | null } | { error: string } {
  if (value === undefined || value === null || value === '') return { id: null }

  const id = parseId(value)
  if (id === null) return { error: 'taskId 必须是正整数' }

  const task = selectTaskById.get(id) as { project_id: number } | undefined
  if (!task) return { error: '任务不存在' }
  if (task.project_id !== projectId) return { error: '任务不属于该项目' }

  return { id }
}

// POST /api/projects/:projectId/corrections
router.post('/:projectId/corrections', (req, res) => {
  const project = requireProject(res, parseId(req.params.projectId))
  if (!project) return

  const body = (req.body ?? {}) as Record<string, unknown>

  const content = toRequiredText(body.content)
  if (!content) {
    badRequest(res, 'content 为必填项', 'content')
    return
  }

  /* 请求体按约定收 camelCase（CLAUDE.md 第八节），但需求里写的是
     task_id；两种都认，取值口径和 projects.ts 的 repo_path / repoPath 一致。
     undefined 时才回落到 snake_case，避免 taskId: null + task_id: 3 时
     选哪个说不清 */
  const rawTaskId = body.taskId !== undefined ? body.taskId : body.task_id
  const task = resolveTask(rawTaskId, project.id)
  if ('error' in task) {
    badRequest(res, task.error, 'taskId')
    return
  }

  try {
    const info = insertCorrection.run({
      projectId: project.id,
      taskId: task.id,
      content,
    })
    const created = selectCorrectionById.get(
      Number(info.lastInsertRowid)
    ) as Correction
    res.status(201).json(created)
  } catch (err) {
    console.error('POST /api/projects/:projectId/corrections failed:', err)
    res.status(500).json({ error: '保存纠错失败' })
  }
})

// GET /api/projects/:projectId/corrections
router.get('/:projectId/corrections', (req, res) => {
  const project = requireProject(res, parseId(req.params.projectId))
  if (!project) return

  const limit = parseLimit(req.query.limit)
  if (limit === null) {
    badRequest(res, `limit 必须是 1 到 ${MAX_LIMIT} 之间的整数`, 'limit')
    return
  }

  try {
    const rows = selectByProject.all(project.id, limit) as Correction[]
    res.json(rows)
  } catch (err) {
    console.error('GET /api/projects/:projectId/corrections failed:', err)
    res.status(500).json({ error: '查询纠错记录失败' })
  }
})

export default router
