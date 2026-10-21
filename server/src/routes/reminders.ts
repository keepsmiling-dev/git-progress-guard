import { Router } from 'express'
import { parseId, requireProject } from '../utils/http'
import { computeReminders } from '../utils/reminders'

const router = Router()

/* 四条规则的计算在 utils/reminders.ts：M3 的 Evidence Pack 要用同一份结果
   （docs/Agent设计规范.md 2.3），路由只负责 HTTP 那一层：
   解析 projectId、404、状态码和响应体。

   提醒不落表、每次请求现算，理由见 utils/reminders.ts 顶部的注释。 */

// GET /api/projects/:projectId/reminders
router.get('/:projectId/reminders', (req, res) => {
  const project = requireProject(res, parseId(req.params.projectId))
  if (!project) return

  try {
    res.json(computeReminders(project.id))
  } catch (err) {
    console.error('GET /api/projects/:projectId/reminders failed:', err)
    res.status(500).json({ error: '生成提醒失败' })
  }
})

export default router
