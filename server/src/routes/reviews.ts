import { Router } from 'express'
import { db } from '../db'
import type { Evaluation } from '../agent/schema'
import type { DataScope } from '../agent/types'
import { isProjectReviewing } from '../jobs/scheduler'
import { parseId, requireProject } from '../utils/http'
import { runReview } from '../utils/review'

const router = Router()

/* 采集和落快照在 utils/review.ts，定时任务走的是同一个 runReview。
   这个文件只负责 HTTP 那一层：解析 projectId、404、状态码和响应体。 */

// POST /api/projects/:projectId/review
router.post('/:projectId/review', async (req, res) => {
  const projectId = parseId(req.params.projectId)

  /* 定时审查正在跑同一个项目时直接 409，不再叠一次采集和评估。
     两次 runReview 并行不会互相卡死（Node 单线程 + await git），
     但会落两条几乎一样的快照、发两次大模型调用，而且分不清哪条是哪次的结果。
     放在 requireProject 之前：能不能进由调度器状态决定，
     和项目存不存在是两件事，先判这个才不用为一个必被拒的请求多查一次库。
     projectId 解析不出来（null）时跳过，交给下面的 requireProject 回 400/404——
     不做预处理，就不会出现「格式错的 id 报成并发冲突」 */
  if (projectId !== null && isProjectReviewing(projectId)) {
    res.status(409).json({ error: '定时审查正在进行中，请稍后再试' })
    return
  }

  /* 项目不存在回 404，不假装采集成了一条失败快照：
     project_id 有外键（db.ts），拿一个不存在的 id 去插会直接抛约束错误，
     变成 500——那看着像服务端出了故障，而实际只是 projectId 传错了 */
  const project = requireProject(res, projectId)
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

/* ---------- 单次报告的 AI 结论 ---------- */
  
/* reviews 表的一行。JSON 列同样写成 string 而不是数组，
   让「忘了 parse」在类型上过不去（见 utils/response.ts 的同一约定）。

   title 是 2026-10-22 加的：报告页的大字标题，模型单独给的一句 20 字内的结论。
   老库里的行没有这个值，读出来是 NULL，前端降级到 summary */
interface ReviewRow {
  id: number
  project_id: number
  snapshot_id: number
  trigger_type: string
  ai_status: string | null
  title: string | null
  summary: string | null
  evidence: string | null
  risks: string | null
  summary_advice: string | null
  action_items: string | null
  /* v3.0 之前的建议列，只为老行回读，新行恒为 NULL */
  next_actions: string | null
  confidence: string | null
  model_id: string | null
  rule_version: string | null
  data_scope: string | null
  error_message: string | null
  created_at: string
}

/* 对外的形状：JSON 列还原成结构，字段类型直接取 Evaluation，
   不在这里手抄一份——契约改字段时（Agent设计规范 3.2）这边跟着变 */
interface ReviewResponse
  extends Omit<
    ReviewRow,
    | 'evidence'
    | 'risks'
    | 'summary_advice'
    | 'action_items'
    | 'next_actions'
    | 'confidence'
    | 'data_scope'
  > {
  evidence: Evaluation['evidence'] | null
  risks: Evaluation['risks'] | null
  /* v3.0 起 summary_advice 是字符串列，不是 JSON */
  summary_advice: Evaluation['summary_advice'] | null
  action_items: Evaluation['action_items'] | null
  confidence: Evaluation['confidence'] | null
  data_scope: DataScope[] | null
}

/* 与 utils/response.ts 同理：不吞 JSON.parse 的异常。这些列只由
   agent/evaluate.ts 写入，要么 NULL，要么是 stringify 出来的合法 JSON；
   解析失败说明库被外部改过，该让 500 暴露出来 */
function parseJsonColumn<T>(raw: string | null): T | null {
  return raw === null ? null : (JSON.parse(raw) as T)
}

/* action_items 对老行回退到 next_actions：v3.0 之前的评估把建议存在那一列，
   结构完全相同（action / target / target_id），报告页不该因为升级了一版提示词
   就看不到历史报告的待办。next_actions 不对外返回，响应体只跟当前的
   Evaluation 契约走，少一个「有时有、有时没有」的字段 */
function toReviewResponse(row: ReviewRow): ReviewResponse {
  const { next_actions: legacyActions, ...rest } = row

  return {
    ...rest,
    evidence: parseJsonColumn<Evaluation['evidence']>(row.evidence),
    risks: parseJsonColumn<Evaluation['risks']>(row.risks),
    summary_advice: row.summary_advice,
    action_items:
      parseJsonColumn<Evaluation['action_items']>(row.action_items) ??
      parseJsonColumn<Evaluation['action_items']>(legacyActions),
    confidence: parseJsonColumn<Evaluation['confidence']>(row.confidence),
    data_scope: parseJsonColumn<DataScope[]>(row.data_scope),
  }
}

/* 快照必须属于这个项目：光按 snapshot_id 查会让 A 项目的报告页
   读到 B 项目挂在同一条快照上的结论，前端看不出串了 */
const selectSnapshotInProject = db.prepare(
  'SELECT id FROM snapshots WHERE id = ? AND project_id = ?'
)

/* 一次快照可能有多条 reviews（调试接口、失败后手动重试都会再插一行），
   取最新一条：报告页展示的是最后一次评估。同秒落的两行靠 id DESC 兜底
   （CLAUDE.md 第八节：created_at 精度到秒，不带 id 排序时谁在前由查询计划决定） */
const selectLatestReview = db.prepare(`
  SELECT id, project_id, snapshot_id, trigger_type, ai_status, title, summary,
         evidence, risks, summary_advice, action_items, next_actions,
         confidence, model_id, rule_version, data_scope, error_message, created_at
  FROM reviews
  WHERE snapshot_id = ?
  ORDER BY created_at DESC, id DESC
  LIMIT 1
`)

/* GET /api/projects/:projectId/snapshots/:snapshotId/review

   按快照取而不是按 review id：前端的 /report/:id 里那个 id 就是快照主键
   （docs/接口清单.md「审查」），页面手上没有 review id，
   也不该为了拼 URL 先去列表里找一次 */
router.get('/:projectId/snapshots/:snapshotId/review', (req, res) => {
  const project = requireProject(res, parseId(req.params.projectId))
  if (!project) return

  const snapshotId = parseId(req.params.snapshotId)
  if (
    snapshotId === null ||
    !selectSnapshotInProject.get(snapshotId, project.id)
  ) {
    res.status(404).json({ error: '快照不存在' })
    return
  }

  try {
    const row = selectLatestReview.get(snapshotId) as ReviewRow | undefined

    /* 没有评估过回 200 + null，不回 404：报告页对「还没有结论」有独立的
       占位状态（结论待生成），而 404 已经被「项目 / 快照不存在」占用。
       两者都回 404 的话，前端只能靠 error 文案区分，文案一改就静默失效 */
    res.json(row ? toReviewResponse(row) : null)
  } catch (err) {
    console.error(
      'GET /api/projects/:projectId/snapshots/:snapshotId/review failed:',
      err
    )
    res.status(500).json({ error: '查询 AI 评估失败' })
  }
})

export default router
