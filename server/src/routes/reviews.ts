import { Router } from 'express'
import { parseId, requireProject } from '../utils/http'
import { runReview } from '../utils/review'

const router = Router()

/* 采集和落快照在 utils/review.ts，定时任务走的是同一个 runReview。
   这个文件只负责 HTTP 那一层：解析 projectId、404、状态码和响应体。 */

// POST /api/projects/:projectId/review
router.post('/:projectId/review', async (req, res) => {
  /* 项目不存在回 404，不假装采集成了一条失败快照：
     project_id 有外键（db.ts），拿一个不存在的 id 去插会直接抛约束错误，
     变成 500——那看着像服务端出了故障，而实际只是 projectId 传错了 */
  const project = requireProject(res, parseId(req.params.projectId))
  if (!project) return

  try {
    const snapshot = await runReview(project.id, 'manual')

    /* requireProject 已经确认过项目在，正常到不了这里。留着是因为
       两条查询之间项目可能被删（M2 会补删除接口），
       runReview 拿不到 repo_path 时返回的是 null 而不是异常 */
    if (!snapshot) {
      res.status(404).json({ error: '项目不存在' })
      return
    }

    /* 采集失败也回 201 而不是 500：这次请求确实成功地新增了一条快照，
       只是这条快照记录的是「采集失败」。前端靠 body 里的 status 区分，
       两者都拿得到 id 和 created_at，也能照常进历史列表 */
    res.status(201).json(snapshot)
  } catch (err) {
    console.error('POST /api/projects/:projectId/review failed:', err)
    res.status(500).json({ error: '审查失败' })
  }
})

export default router
