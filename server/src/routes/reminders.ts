import { Router } from 'express'
import { badRequest, parseId, requireProject } from '../utils/http'
import {
  batchResolveReminders,
  listReminders,
  markAllRemindersRead,
  resolveReminderById,
  revertReminderById,
  type ReminderStatusFilter,
  type ReminderTimeRange,
} from '../utils/reminders'

const router = Router()

/* 提醒的读写在 utils/reminders.ts，路由只负责 HTTP 那一层：
   解析参数、404 / 400、状态码和响应体。

   两条挂载前缀：
   - GET  /api/projects/:projectId/reminders —— 项目下的列表（这个 router）
   - PUT  /api/reminders/:id/resolve 等 —— 操作的是 reminders 表的行，
     请求里不需要项目 id，所以单独挂在 /api/reminders（reminderActionsRouter）。

   提醒已经落表（2026-11-12），GET 不再现算：status / keyword / timeRange
   都直接进 SQL。 */

const STATUS_FILTERS: readonly ReminderStatusFilter[] = [
  'pending',
  'resolved',
  'all',
]

const TIME_RANGES: readonly ReminderTimeRange[] = ['7d', '30d']

/* 查询参数允许缺省；给了非法值回 400，不静默退回默认值——
   静默退回会让前端以为筛选生效了，实际看到的是全量 */
function parseStatus(value: unknown): ReminderStatusFilter | null {
  if (value === undefined || value === '') return 'pending'
  if (typeof value !== 'string') return null
  return STATUS_FILTERS.includes(value as ReminderStatusFilter)
    ? (value as ReminderStatusFilter)
    : null
}

function parseTimeRange(value: unknown): ReminderTimeRange | null {
  if (value === undefined || value === '') return null
  if (typeof value !== 'string') return null
  return TIME_RANGES.includes(value as ReminderTimeRange)
    ? (value as ReminderTimeRange)
    : null
}

// GET /api/projects/:projectId/reminders?status=&keyword=&timeRange=
router.get('/:projectId/reminders', (req, res) => {
  const project = requireProject(res, parseId(req.params.projectId))
  if (!project) return

  const status = parseStatus(req.query.status)
  if (status === null) {
    badRequest(res, 'status 只能是 pending / resolved / all', 'status')
    return
  }

  const timeRange = parseTimeRange(req.query.timeRange)
  if (timeRange === null && req.query.timeRange !== undefined && req.query.timeRange !== '') {
    badRequest(res, 'timeRange 只能是 7d / 30d', 'timeRange')
    return
  }

  const keyword = req.query.keyword
  if (keyword !== undefined && typeof keyword !== 'string') {
    badRequest(res, 'keyword 必须是字符串', 'keyword')
    return
  }

  try {
    res.json(
      listReminders(project.id, {
        status,
        keyword: keyword?.trim() ?? '',
        timeRange,
      })
    )
  } catch (err) {
    console.error('GET /api/projects/:projectId/reminders failed:', err)
    res.status(500).json({ error: '加载提醒失败' })
  }
})

export default router

/* ---------- 提醒自身的操作（/api/reminders） ---------- */

export const reminderActionsRouter = Router()

/* 批量处理：请求体 { ids: number[] }，也可用 reminderIds。
   一次最多 500 条——再多就该用「全部标记已读」，也避免 SQL 占位符堆太长 */
const MAX_BATCH_SIZE = 500

function parseIds(value: unknown): number[] | null {
  if (!Array.isArray(value)) return null

  const ids = new Set<number>()
  for (const item of value) {
    const id = parseId(item)
    if (id === null) return null
    ids.add(id)
  }

  return [...ids]
}

// PUT /api/reminders/batch-resolve
reminderActionsRouter.put('/batch-resolve', (req, res) => {
  const ids = parseIds(req.body?.ids ?? req.body?.reminderIds)
  if (ids === null) {
    badRequest(res, 'ids 必须是正整数数组', 'ids')
    return
  }
  if (ids.length === 0) {
    badRequest(res, '请至少选择一条提醒', 'ids')
    return
  }
  if (ids.length > MAX_BATCH_SIZE) {
    badRequest(res, `一次最多处理 ${MAX_BATCH_SIZE} 条提醒`, 'ids')
    return
  }

  try {
    res.json({ updated: batchResolveReminders(ids) })
  } catch (err) {
    console.error('PUT /api/reminders/batch-resolve failed:', err)
    res.status(500).json({ error: '批量处理提醒失败' })
  }
})

// PUT /api/reminders/mark-all-read
/* 请求体 { projectId }（也收 project_id）。把该项目所有待处理转成已处理 */
reminderActionsRouter.put('/mark-all-read', (req, res) => {
  const project = requireProject(
    res,
    parseId(req.body?.projectId ?? req.body?.project_id)
  )
  if (!project) return

  try {
    res.json({ updated: markAllRemindersRead(project.id) })
  } catch (err) {
    console.error('PUT /api/reminders/mark-all-read failed:', err)
    res.status(500).json({ error: '全部标记已读失败' })
  }
})

// PUT /api/reminders/:id/resolve
reminderActionsRouter.put('/:id/resolve', (req, res) => {
  const id = parseId(req.params.id)
  if (id === null) {
    badRequest(res, '提醒不存在', 'id')
    return
  }

  try {
    const reminder = resolveReminderById(id)
    if (!reminder) {
      res.status(404).json({ error: '提醒不存在' })
      return
    }
    res.json(reminder)
  } catch (err) {
    console.error('PUT /api/reminders/:id/resolve failed:', err)
    res.status(500).json({ error: '标记已处理失败' })
  }
})

// PUT /api/reminders/:id/revert
reminderActionsRouter.put('/:id/revert', (req, res) => {
  const id = parseId(req.params.id)
  if (id === null) {
    badRequest(res, '提醒不存在', 'id')
    return
  }

  try {
    const reminder = revertReminderById(id)
    if (!reminder) {
      res.status(404).json({ error: '提醒不存在' })
      return
    }
    res.json(reminder)
  } catch (err) {
    console.error('PUT /api/reminders/:id/revert failed:', err)
    res.status(500).json({ error: '撤销处理失败' })
  }
})
