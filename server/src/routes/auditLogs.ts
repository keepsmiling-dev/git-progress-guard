import { Router } from 'express'
import { db } from '../db'
import { badRequest, parseId, requireProject } from '../utils/http'

/* 计划修改记录的只读接口（FR-02）。
   写入在 tasks.ts / milestones.ts 的 PUT 里，这里只负责按实体查历史。

   它不参与完成率、提醒和 AI 评估：Evidence Pack 的组装代码不读这张表
   （audit_logs 本身也不在 buildEvidencePack 的任何查询里）。 */

const ENTITY_TYPES = ['task', 'milestone'] as const

export type AuditEntityType = (typeof ENTITY_TYPES)[number]

/* 查询参数来自 URL，可能是 string / string[] / undefined，所以收 unknown */
function isAuditEntityType(value: unknown): value is AuditEntityType {
  return typeof value === 'string' && (ENTITY_TYPES as readonly string[]).includes(value)
}

interface AuditLogRow {
  id: number
  project_id: number
  entity_type: AuditEntityType
  entity_id: number
  field_changed: string
  old_value: string | null
  new_value: string | null
  operator: string
  created_at: string
}

const DEFAULT_LIMIT = 20
/* 上限用来防「一次拉全表」：修改记录会长期累积，弹窗里最多展示有限几条，
   真要翻更早的历史再加分页，而不是把 limit 开到无限 */
const MAX_LIMIT = 100

const selectByEntity = db.prepare(`
  SELECT id, project_id, entity_type, entity_id, field_changed, old_value, new_value, operator, created_at
  FROM audit_logs
  WHERE project_id = ? AND entity_type = ? AND entity_id = ?
  ORDER BY created_at DESC, id DESC
  LIMIT ?
`)

const router = Router()

// GET /api/projects/:projectId/audit-logs
router.get('/projects/:projectId/audit-logs', (req, res) => {
  /* 项目不存在回 404，不回空数组：空数组看着像「这条任务没有修改记录」，
     和「projectId 传错了」长得一模一样 */
  const project = requireProject(res, parseId(req.params.projectId))
  if (!project) return

  const entityType = req.query.entityType
  if (!isAuditEntityType(entityType)) {
    badRequest(res, 'entityType 只能是 task / milestone', 'entityType')
    return
  }

  const entityId = parseId(req.query.entityId)
  if (entityId === null) {
    badRequest(res, 'entityId 必须是正整数', 'entityId')
    return
  }

  /* limit 不传就用默认值；显式传了非法值（0、负数、小数、非数字）回 400，
     不静默退回默认值——用户以为自己在看全部，其实只拿到 20 条更难发现 */
  let limit = DEFAULT_LIMIT
  if (req.query.limit !== undefined) {
    const parsed = parseId(req.query.limit)
    if (parsed === null) {
      badRequest(res, 'limit 必须是正整数', 'limit')
      return
    }
    limit = Math.min(parsed, MAX_LIMIT)
  }

  try {
    /* created_at 只精确到秒，同一秒内的多条修改靠 id DESC 兜底（第八节）。
       归属条件同时带 project_id：entity_id 不自增跨表唯一，
       只按 id 查会把另一个项目里同号任务的记录也捞出来 */
    const rows = selectByEntity.all(project.id, entityType, entityId, limit) as AuditLogRow[]
    res.json(rows)
  } catch (err) {
    console.error('GET /api/projects/:projectId/audit-logs failed:', err)
    res.status(500).json({ error: '查询修改记录失败' })
  }
})

export default router
