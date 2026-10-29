import { Router } from 'express'
import { db } from '../db'
import {
  badRequest,
  parseId,
  requireProject,
  toRequiredText,
} from '../utils/http'
import { reevaluateWithFeedback } from '../utils/review'

/* 纠错记录（FR-09「历史与纠错」）：用户标记评估有误并写明原因。

   M3 起写入即重评：POST 存下纠错后立刻带着它重跑一次模型，落一条
   trigger_type = 'feedback' 的新 review，并用 parent_review_id 指回
   用户正在看的那份报告。旧报告一行不改——和 Git 一样，历史只追加。

   为什么单独一张表而不是挂在 reviews 上：纠错是「跨多次评估生效」的
   持续性解释，不该跟着某一次评估级联走——所以独立成表，project_id 定归属。
   但提交的那一次会和新报告建立关联（reviews.parent_review_id 指旧报告，
   新报告读 pack 里的 user_corrections 得到这条纠错本身）。 */

interface Correction {
  id: number
  project_id: number
  task_id: number | null
  /* 这条纠错是在哪份报告上提的（POST 的 reviewId / review_id）。
     选填：直接调接口的人可以不带，那就存 NULL，只做一次无溯源的记录 */
  review_id: number | null
  content: string
  created_at: string
}

/* POST 的响应体：纠错行 + 这次重评的结果。

   新报告的 id 叫 new_review_id 而不是 review_id：纠错行自己的 review_id
   是「被反馈的那份报告」，两个值指向同一条链路的两端（旧 → 新），
   同名的话同一个字段在 GET 和 POST 里含义不同，读的人迟早会把方向看反。
   new_review_id 为 null 表示没能重评（项目还没有快照 / 评估落库出错），
   纠错本身仍然存下了，前端的提示要能分开说这两件事 */
interface CorrectionWithReview extends Correction {
  new_review_id: number | null
  new_snapshot_id: number | null
  ai_status: string | null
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
const selectReviewInProject = db.prepare(
  'SELECT id FROM reviews WHERE id = ? AND project_id = ?'
)
/* 子报告：反馈重评在旧报告下面挂出来的新报告（reviews.parent_review_id）。
   有子报告就说明这份报告已经被一次反馈修正过，它不再是这条链的终点 */
const selectChildReview = db.prepare(
  'SELECT id FROM reviews WHERE parent_review_id = ? LIMIT 1'
)
const insertCorrection = db.prepare(`
  INSERT INTO corrections (project_id, task_id, review_id, content)
  VALUES (@projectId, @taskId, @reviewId, @content)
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

/* 被反馈的那份报告。选填：报告页一定会带上（页面手里就有 review.id），
   直接调接口的人可以不带，那就只做一次没有溯源链接的重评。
   和 taskId 同一套判断：必须是正整数、存在、且属于同一个项目——
   拿别的项目的 review id 当父报告，报告页的「上一版」会跳到别的项目去 */
function resolveParentReview(
  value: unknown,
  projectId: number
): { id: number | null } | { error: string } {
  if (value === undefined || value === null || value === '') return { id: null }

  const id = parseId(value)
  if (id === null) return { error: 'reviewId 必须是正整数' }

  if (!selectReviewInProject.get(id, projectId)) return { error: '评估记录不存在' }

  /* 防线 2：反馈只允许提在当前这条链的最新报告上。

     报告一旦有了子报告，说明用户已经在它上面提过一次反馈、系统据此重评过。
     再在它上面提一次，新报告会挂到这个旧节点下面，版本树从一个单线变成
     分叉——两份并列的「最新修正」，GET 那边顺着 parent_review_id 往下走
     只能挑一条，另一条就永远走不到，报告页也说不清哪份结论才算数。

     拦在这里而不是只靠前端置灰按钮：前端可以绕开，接口不能。
     回 400 带 field: reviewId，前端的 ApiError 会把这句话显示在弹窗里 */
  if (selectChildReview.get(id)) {
    return { error: '该报告已过时，请前往最新版本进行反馈。' }
  }

  return { id }
}

/* POST 会同步等一次模型调用（最长 30 秒超时，失败不重试），
   前端弹窗的「提交中」状态就是为它准备的。
   两步的顺序不能反：纠错必须先落库，重评的 pack 才读得到这条解释 */
// POST /api/projects/:projectId/corrections
router.post('/:projectId/corrections', async (req, res) => {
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

  const rawReviewId = body.reviewId !== undefined ? body.reviewId : body.review_id
  const parent = resolveParentReview(rawReviewId, project.id)
  if ('error' in parent) {
    badRequest(res, parent.error, 'reviewId')
    return
  }

  let created: Correction
  try {
    const info = insertCorrection.run({
      projectId: project.id,
      taskId: task.id,
      /* 溯源链路的下半段：纠错记下自己挂在哪份报告上。上面另一半在
         reevaluateWithFeedback → reviews.parent_review_id，两处都用同一个
         parent.id，方向相反：报告指向旧报告，纠错指向被反馈的那份 */
      reviewId: parent.id,
      content,
    })
    created = selectCorrectionById.get(Number(info.lastInsertRowid)) as Correction
  } catch (err) {
    console.error('POST /api/projects/:projectId/corrections failed:', err)
    res.status(500).json({ error: '保存纠错失败' })
    return
  }

  /* 纠错已落库，下面的重评失败不能再回 500：
     用户会以为反馈没存上而再提一遍，corrections 表里就多一条重复解释，
     而 pack 只取最近 3 条。所以一律回 201，用 new_review_id 是否为空
     告诉前端「这次重评成没成」 */
  try {
    const rerun = await reevaluateWithFeedback(project.id, parent.id)

    /* 项目还没有快照：纠错照常存下，但没有可以挂评估的快照。
       这不是错误，报告页在前端已经在「结论待生成」态下也能提交反馈 */
    if (rerun === null) {
      const body: CorrectionWithReview = {
        ...created,
        new_review_id: null,
        new_snapshot_id: null,
        ai_status: null,
      }
      res.status(201).json(body)
      return
    }

    const body: CorrectionWithReview = {
      ...created,
      new_review_id: rerun.result.reviewId,
      new_snapshot_id: rerun.snapshotId,
      ai_status: rerun.result.ok
        ? rerun.result.evaluation.status
        : '评估不可用',
    }
    res.status(201).json(body)
  } catch (err) {
    console.error(
      'POST /api/projects/:projectId/corrections 重新评估失败:',
      err
    )
    const body: CorrectionWithReview = {
      ...created,
      new_review_id: null,
      new_snapshot_id: null,
      ai_status: null,
    }
    res.status(201).json(body)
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
