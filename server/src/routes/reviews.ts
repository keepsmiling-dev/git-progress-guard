import { Router, type Request, type Response } from 'express'
import { db } from '../db'
import { evaluateProject } from '../agent/evaluate'
import type { Evaluation } from '../agent/schema'
import type { StoredEvidenceItem } from '../agent/subtext'
import type { DataScope } from '../agent/types'
import { isProjectReviewing } from '../jobs/scheduler'
import { formatReviewsToMarkdown, formatReviewToMarkdown, type MarkdownReview } from '../utils/exporter'
import { loadPlatformCredential, sendCredentialDecryptFailed } from '../utils/credentials'
import { enrichEvidenceTimeMeta } from '../utils/evidenceTime'
import { badRequest, parseId, requireProject } from '../utils/http'
import { runReview } from '../utils/review'
import { getLatestSnapshot } from '../utils/snapshots'
import { localDateStartUtc } from '../utils/time'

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

  /* 外部项目的凭据解不开时直接回 422 + CREDENTIAL_DECRYPT_FAILED，
     不落一条「读取凭据失败」的失败快照：这是需要用户重新授权的配置问题，
     和平台临时报错不是一回事。定时审查没有 HTTP 响应，仍会在
     collectExternalSnapshot 里把它记成失败快照的原因 */
  if (project.external_platform !== null) {
    const credential = loadPlatformCredential(project.external_platform)
    if (!credential.ok && credential.reason === 'decrypt_failed') {
      sendCredentialDecryptFailed(res)
      return
    }
  }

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

/* 正在重跑评估的项目。和调度器的 runningProjects 分开记：
   那里只标记定时审查，这里的请求不采集、不落快照，只多一条 review，
   两件事互不影响。作用是挡住重复点击 / 多标签页同时发起的并发评估——
   每次都要真实调用模型，并发只会重复烧额度，且分不清哪条结果是最后点的 */
const evaluatingProjects = new Set<number>()

/* POST /api/projects/:projectId/evaluate

   正式的重评入口（验收场景 6）：不采新快照，只把最新快照上的评估重跑一次。
   和 POST /review 的区别就是「不采集」——Git 快照和规则提醒照常展示，
   AI 失败时用户能单独重试模型，不用为了重试模型再落一条重复快照。

   快照取该项目最新一条（成功失败都算）：评估的是「现在」这份数据，
   和定时审查在同一份快照上追加的 review 口径一致。
   项目还没有任何快照时回 400——没有快照就没有 reviews.snapshot_id 可挂，
   这不是故障，是「还没审查过」这个状态。

   成功和 AI 失败都回 200：
   - 请求本身成功地把一次评估写进了 reviews；
   - ai_status = 评估不可用 时 error_message 带原因，前端在页面内展示并允许再试。
   只有落库本身出错这类意外才回 500，否则前端会把「模型输出无效」
   误报成服务端故障。 */
router.post('/:projectId/evaluate', async (req, res) => {
  const projectId = parseId(req.params.projectId)

  if (projectId !== null && (isProjectReviewing(projectId) || evaluatingProjects.has(projectId))) {
    res.status(409).json({ error: '该项目的评估正在进行中，请稍后再试' })
    return
  }

  const project = requireProject(res, projectId)
  if (!project) return

  const snapshot = getLatestSnapshot(project.id)
  if (snapshot === null) {
    badRequest(res, '项目还没有任何快照，无法重新评估')
    return
  }

  evaluatingProjects.add(project.id)
  try {
    const result = await evaluateProject(project.id, {
      snapshotId: snapshot.id,
      triggerType: 'manual',
    })

    res.json({
      review_id: result.reviewId,
      snapshot_id: snapshot.id,
      ai_status: result.ok ? result.evaluation.status : '评估不可用',
      error_message: result.ok ? null : result.reason,
    })
  } catch (err) {
    console.error('POST /api/projects/:projectId/evaluate failed:', err)
    res.status(500).json({ error: '重新评估失败' })
  } finally {
    evaluatingProjects.delete(project.id)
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
  /* 那次审查真正发给模型的计划快照（Agent设计规范 2.2）。
     NOT NULL，每条报告都有；形状随提示词版本演过几轮（见下） */
  plan_snapshot: string
  /* manual / scheduled / feedback */
  trigger_type: string
  /* 反馈重评时指向被反馈的那份报告，其余为 NULL */
  parent_review_id: number | null
  /* 父报告挂在哪条快照上。报告页的「查看上一版」要靠它拼地址——
     父报告和这份报告可能不在同一条快照（重评时用的是最新快照），
     只拿到 parent_review_id 的话前端不知道该跳去哪个 URL */
  parent_snapshot_id: number | null
  ai_status: string | null
  title: string | null
  summary: string | null
  /* 项目详情页「本次审查」卡片的一段纯事实摘要；老行为 NULL */
  concise_evidence: string | null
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
interface ReviewResponse extends Omit<
  ReviewRow,
  | 'plan_snapshot'
  | 'evidence'
  | 'risks'
  | 'summary_advice'
  | 'action_items'
  | 'next_actions'
  | 'confidence'
  | 'data_scope'
> {
  /* 原样回给报告页的「原始快照」弹窗。不按当前 EvidencePack 的类型收窄：
     completion_rate 在 2026-10-30 前是数字，stats / recently_completed
     是后来才加的，按新形状声明等于对老行撒谎。前端逐字段判存在 */
  plan_snapshot: unknown
  evidence: StoredEvidenceItem[] | null
  risks: Evaluation['risks'] | null
  /* v3.0 起 summary_advice 是字符串列，不是 JSON */
  summary_advice: Evaluation['summary_advice'] | null
  action_items: Evaluation['action_items'] | null
  confidence: Evaluation['confidence'] | null
  data_scope: DataScope[] | null
  /* 这条反馈链上最新的那份报告（含当前这份）。等于 id 说明当前就是最新版；
     不等说明后面还有由它派生出来的修正报告，前端据此禁用「反馈结论」，
     并提供一个跳到最新版的入口。

     快照 id 也要带上：报告页的地址是 /report/:snapshotId?review=...，
     光有 review id 拼不出最新报告的 URL——重评挂在「当时最新的快照」上，
     父报告和新报告可能不是同一条快照 */
  latest_leaf_review_id: number
  latest_leaf_snapshot_id: number
  /* 报告所属项目的名称。报告页的副标题是「项目 · 审查方式 · 生成时间」，
     项目名要跟着报告一起回来：前端手上只有一个写死的项目 id，
     自己再查一遍列表不但多一跳，还会把「报告属于哪个项目」变成前端说了算 */
  project_name: string
  /* 报告所属项目的时区（IANA）。报告页的时间按它展示（铁律 9），
     老库里的项目可能为 NULL，前端退回浏览器本地时区。
     和 project_name 一起回来，理由相同：前端不该为这一列再拉一次项目列表 */
  project_timezone: string | null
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
   Evaluation 契约走，少一个「有时有、有时没有」的字段。

   导出接口也走这一个函数：回退规则只写一遍，报告页和导出的 .md
   不会出现「页面有行动项、文件里没有」这种对不上的情况 */
function parseActionItems(
  row: Pick<ReviewRow, 'action_items' | 'next_actions'>,
): Evaluation['action_items'] | null {
  return (
    parseJsonColumn<Evaluation['action_items']>(row.action_items) ??
    parseJsonColumn<Evaluation['action_items']>(row.next_actions)
  )
}

function toReviewResponse(
  row: ReviewRow,
  leaf: ReviewLeaf,
  project: { name: string; timezone: string | null },
): ReviewResponse {
  /* next_actions 只用于回退、plan_snapshot 要换成解析后的结构：
     两者都先拆出来，让 ...rest 里没有它们 */
  const { next_actions: _legacyActions, plan_snapshot: rawPlanSnapshot, ...rest } = row

  const evidence = enrichEvidenceTimeMeta(
    parseJsonColumn<StoredEvidenceItem[]>(row.evidence),
    {
      projectId: row.project_id,
      reviewCreatedAt: row.created_at,
      reviewSnapshotId: row.snapshot_id,
      triggerType: row.trigger_type,
      parentReviewId: row.parent_review_id,
    },
  )

  return {
    ...rest,
    project_name: project.name,
    project_timezone: project.timezone,
    plan_snapshot: parseJsonColumn<unknown>(rawPlanSnapshot),
    evidence,
    risks: parseJsonColumn<Evaluation['risks']>(row.risks),
    summary_advice: row.summary_advice,
    action_items: parseActionItems(row),
    confidence: parseJsonColumn<Evaluation['confidence']>(row.confidence),
    data_scope: parseJsonColumn<DataScope[]>(row.data_scope),
    latest_leaf_review_id: leaf.id,
    latest_leaf_snapshot_id: leaf.snapshot_id,
  }
}

/* 快照必须属于这个项目：光按 snapshot_id 查会让 A 项目的报告页
   读到 B 项目挂在同一条快照上的结论，前端看不出串了 */
const selectSnapshotInProject = db.prepare(
  'SELECT id FROM snapshots WHERE id = ? AND project_id = ?',
)

/* 一次快照可能有多条 reviews（重试、调试接口、反馈重评都会再插一行），
   不带 reviewId 时取最新一条：报告页默认展示最后一次评估。同秒落的两行靠
   id DESC 兜底（CLAUDE.md 第八节：created_at 精度到秒，不带 id 排序时
   谁在前由查询计划决定）。

   父报告的 snapshot_id 用自连接取，不在前端再查一次：
   反馈重评挂在「当时最新的快照」上，可能和父报告不是同一条，
   前端只有 review id 拼不出父报告的地址 */
const REVIEW_COLUMNS = `
  SELECT r.id, r.project_id, r.snapshot_id, r.trigger_type,
         r.parent_review_id, p.snapshot_id AS parent_snapshot_id,
         r.plan_snapshot,
         r.ai_status, r.title, r.summary, r.concise_evidence,
         r.evidence, r.risks,
         r.summary_advice, r.action_items, r.next_actions,
         r.confidence, r.model_id, r.rule_version, r.data_scope,
         r.error_message, r.created_at
  FROM reviews r
  LEFT JOIN reviews p ON p.id = r.parent_review_id
`

const selectLatestReview = db.prepare(`
  ${REVIEW_COLUMNS}
  WHERE r.snapshot_id = ?
  ORDER BY r.created_at DESC, r.id DESC
  LIMIT 1
`)

/* 指定版本：历史报告要靠 review id 才能打开——同一快照上的多条评估里，
   只有最新一条能被「取最新」这条路径读到，旧报告不能被覆盖掉 */
const selectReviewById = db.prepare(`
  ${REVIEW_COLUMNS}
  WHERE r.id = ? AND r.snapshot_id = ? AND r.project_id = ?
`)

/* ---------- 版本树：找到这条链的最新叶子 ---------- */

interface ReviewLeaf {
  id: number
  snapshot_id: number
}

/* 反馈重评只往一个方向长：旧报告 → 新报告（parent_review_id 指向被反馈的那份）。
   一个父报告只允许有一个子报告（POST /corrections 的防线 2 保证），所以整条
   链是一条单线，不会有分支。顺着子指针一路走到没有子报告为止，终点就是
   这份报告所在版本树的最新版。

   按 id DESC 取子报告：同一父报告理论上可能有多个子报告（防线 2 上线前
   写进库的历史数据），取最后生成的那条，和「最新」在直觉上一致。
   project_id 条件不能省：parent_review_id 用的是全局自增 id，
   不加项目限定，一份报告的叶子可能落到别的项目里去。

   visited 防环：外键挡得住不存在的 id，挡不住手工改库造出来的 A→B→A。
   真撞上环就停在原地返回当前节点，不在这里死循环。 */
const selectLatestChild = db.prepare(`
  SELECT id, snapshot_id FROM reviews
  WHERE parent_review_id = ? AND project_id = ?
  ORDER BY id DESC
  LIMIT 1
`)

function findLatestLeaf(row: ReviewRow, projectId: number): ReviewLeaf {
  const visited = new Set<number>([row.id])
  let current: ReviewLeaf = { id: row.id, snapshot_id: row.snapshot_id }

  for (;;) {
    const child = selectLatestChild.get(current.id, projectId) as ReviewLeaf | undefined

    if (child === undefined || visited.has(child.id)) return current

    visited.add(child.id)
    current = child
  }
}

/* 两条报告路由共用的取值与响应：解析 reviewId、按快照取最新或指定版本、
   组装响应。项目 id 用于校验「这条评估属于这个项目」和找反馈链的叶子，
   项目本身由调用方先查好（路径参数，或从快照反查） */
function sendReview(
  req: Request,
  res: Response,
  snapshotId: number,
  project: { id: number; name: string; timezone: string | null },
): void {
  /* 只认 reviewId（请求侧 camelCase，CLAUDE.md 第八节）。
     非法值回 400：静默退回「最新一条」会让链接看着能点、打开的是另一份
     报告，用户根本发现不了 */
  let reviewId: number | null = null
  if (req.query.reviewId !== undefined && req.query.reviewId !== '') {
    reviewId = parseId(req.query.reviewId)
    if (reviewId === null) {
      res.status(400).json({ error: 'reviewId 必须是正整数', field: 'reviewId' })
      return
    }
  }

  try {
    const row =
      reviewId === null
        ? (selectLatestReview.get(snapshotId) as ReviewRow | undefined)
        : (selectReviewById.get(reviewId, snapshotId, project.id) as ReviewRow | undefined)

    /* 指定了 reviewId 却查不到：不是「还没评估过」，是那个版本不存在 /
       不属于这条快照。回 404，不退回最新一条——退回等于把「打开 A」
       变成「悄悄打开 B」 */
    if (reviewId !== null && row === undefined) {
      res.status(404).json({ error: '评估记录不存在' })
      return
    }

    /* 没有评估过回 200 + null，不回 404：报告页对「还没有结论」有独立的
       占位状态（结论待生成），而 404 已经被「项目 / 快照不存在」占用。
       两者都回 404 的话，前端只能靠 error 文案区分，文案一改就静默失效。

       有评估时顺带把「这条链的最新版」算好一起发出去：前端的
       「历史版本 / 最新版本」两套 UI 都只认 latest_leaf_review_id 一个字段 */
    res.json(row ? toReviewResponse(row, findLatestLeaf(row, project.id), project) : null)
  } catch (err) {
    console.error('GET snapshot review failed:', {
      snapshotId,
      projectId: project.id,
      err,
    })
    res.status(500).json({ error: '查询 AI 评估失败' })
  }
}

/* GET /api/projects/:projectId/snapshots/:snapshotId/review[?reviewId=]

   按快照取最新一条评估（带 reviewId 时取指定版本），并校验这条快照确实
   属于这个项目。报告页本身不走这条：它的地址里没有项目 id，见下面
   「按快照打开报告」。这条留给已经知道项目、还要顺带校验归属的调用方
   （测试脚本等）。 */
router.get('/:projectId/snapshots/:snapshotId/review', (req, res) => {
  const project = requireProject(res, parseId(req.params.projectId))
  if (!project) return

  const snapshotId = parseId(req.params.snapshotId)
  if (snapshotId === null || !selectSnapshotInProject.get(snapshotId, project.id)) {
    res.status(404).json({ error: '快照不存在' })
    return
  }

  sendReview(req, res, snapshotId, project)
})

/* ---------- 审查历史列表 ---------- */

/* 列表只需要这几列。不带 evidence / risks 这些大 JSON 列：列表不显示它们，
   100 条一起拉回来会让响应从几 KB 涨到几百 KB，而前端一个字段都用不上。

   snapshot_status 是附带的一次 JOIN：主行要把「这次采集就失败了」和
   「采到了、模型给了结论」区分开——前者根本没有可分析的数据，
   只有 ai_status 的话两种行看起来一模一样 */
interface ReviewListRow {
  id: number
  project_id: number
  snapshot_id: number
  parent_review_id: number | null
  trigger_type: string
  ai_status: string | null
  /* 快照那侧的字段，JOIN 带出来。采集失败时 branch 也是 NULL */
  snapshot_status: string | null
  branch: string | null
  created_at: string
}

const LIST_DEFAULT_LIMIT = 50
const LIST_MAX_LIMIT = 100

/* 同 snapshots.ts 的 parseLimit：非法值回 400，不静默退回默认。
   默认 50 而不是 20：反馈重评每提交一次就多一条报告，
   历史页要把整条修正链一起带出来，20 条盖不住几轮反馈 */
function parseListLimit(value: unknown): number | null {
  if (value === undefined || value === '') return LIST_DEFAULT_LIMIT
  if (typeof value !== 'string') return null
  const n = Number(value)
  if (!Number.isInteger(n) || n < 1 || n > LIST_MAX_LIMIT) return null
  return n
}

/* 按 id DESC 取最近的一批。id 是自增主键，插入顺序就是业务上的先后
   （反馈重评必然晚于被反馈的报告），单这一列就够，不必再拿 created_at
   排一次——它精度只到秒，同一秒落的两行还要靠 id 兜底，两列一起写
   反而让「到底按哪个排」有两个说法 */
const selectReviewList = db.prepare(`
  SELECT r.id, r.project_id, r.snapshot_id, r.parent_review_id, r.trigger_type,
         r.ai_status, s.status AS snapshot_status, s.branch, r.created_at
  FROM reviews r
  LEFT JOIN snapshots s ON s.id = r.snapshot_id
  WHERE r.project_id = ?
  ORDER BY r.id DESC
  LIMIT ?
`)

/* 周期导出：项目内、项目时区日期范围对应 UTC 区间内的全部报告，按时间正序。
   导出件的排版和单份导出共用 exporter.ts，不在这里写第二套格式 */
const selectReviewsForRangeExport = db.prepare(`
  SELECT r.id, r.project_id, r.snapshot_id, r.trigger_type, r.parent_review_id,
         r.ai_status, r.title, r.summary, r.summary_advice,
         r.next_actions, r.evidence, r.risks, r.action_items,
         r.confidence, r.error_message, r.created_at,
         p.name AS project_name, p.timezone AS project_timezone
  FROM reviews r
  JOIN projects p ON p.id = r.project_id
  WHERE r.project_id = ?
    AND r.created_at >= ?
    AND r.created_at < ?
  ORDER BY r.created_at ASC, r.id ASC
`)

/* 日期 +1 天，仅用于把「结束日期（含）」变成左闭右开区间的上界。
   入参已经过 YYYY-MM-DD 与真实日期校验，这里不再重复 */
function nextDateText(date: string): string {
  const [year = 0, month = 1, day = 1] = date.split('-').map(Number)
  const next = new Date(Date.UTC(year, month - 1, day))
  next.setUTCDate(next.getUTCDate() + 1)
  return next.toISOString().slice(0, 10)
}

function parseDateQuery(value: unknown): string | null {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null
}

/* GET /api/projects/:projectId/reviews/export?from=YYYY-MM-DD&to=YYYY-MM-DD

   周期报告导出（FR-11）。from / to 按项目时区的自然日解释（铁律 9），
   起止两端都包含；返回 text/markdown 文件流，前端用 fetch 拿文本再触发下载。
   时间段内没有报告时仍回 200 + 一段 Markdown 说明，不把空结果当错误。 */
router.get('/:projectId/reviews/export', (req, res) => {
  const project = requireProject(res, parseId(req.params.projectId))
  if (!project) return

  const from = parseDateQuery(req.query.from)
  const to = parseDateQuery(req.query.to)
  if (from === null || to === null) {
    badRequest(res, 'from 和 to 必须是 YYYY-MM-DD 格式的日期', from === null ? 'from' : 'to')
    return
  }
  if (from > to) {
    badRequest(res, '开始日期不能晚于结束日期', 'from')
    return
  }

  const fromUtc = localDateStartUtc(project.timezone, from)
  const toExclusiveUtc = localDateStartUtc(project.timezone, nextDateText(to))
  if (fromUtc === null) {
    badRequest(res, '开始日期不是合法日期', 'from')
    return
  }
  if (toExclusiveUtc === null) {
    badRequest(res, '结束日期不是合法日期', 'to')
    return
  }

  try {
    const rows = selectReviewsForRangeExport.all(
      project.id,
      fromUtc,
      toExclusiveUtc,
    ) as ExportReviewRow[]
    const markdown = formatReviewsToMarkdown(
      rows.map(toMarkdownReview),
      project.name,
      project.timezone,
      { from, to },
    )

    res.setHeader('Content-Type', 'text/markdown; charset=utf-8')
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="reviews-${project.id}-${from}-${to}.md"`,
    )
    res.send(markdown)
  } catch (err) {
    console.error('GET /api/projects/:projectId/reviews/export failed:', err)
    res.status(500).json({ error: '导出审查报告失败' })
  }
})

/* GET /api/projects/:projectId/reviews

   审查历史列表。和快照列表不是同一张表：一次审查落一条快照，但一份快照上
   可能有多条评估（重试、调试接口、反馈重评都会再插一行），历史页要列的是
   「报告」而不是「采集」。

   不做「只返回最新叶子」的过滤：反馈链的父子关系由前端按 parent_review_id
   分组，接口只保证每一行都在。在 SQL 里过滤要顺着父子指针递归走到终点，
   SQLite 没有可读的递归写法，而前端本来就要按家族分组，多给几行不增加它的
   工作；反过来，在这里砍掉祖先，前端就再也拿不到了 */
router.get('/:projectId/reviews', (req, res) => {
  const project = requireProject(res, parseId(req.params.projectId))
  if (!project) return

  const limit = parseListLimit(req.query.limit)
  if (limit === null) {
    badRequest(res, `limit 必须是 1 到 ${LIST_MAX_LIMIT} 之间的整数`, 'limit')
    return
  }

  try {
    const rows = selectReviewList.all(project.id, limit) as ReviewListRow[]
    /* 列名在 SQL 里已经是对外的 snake_case，不再过一层 mapper：
       中间再抄一份形状，改 SQL 时那份不会跟着报错 */
    res.json(rows)
  } catch (err) {
    console.error('GET /api/projects/:projectId/reviews failed:', err)
    res.status(500).json({ error: '查询审查历史失败' })
  }
})

/* ---------- 按快照打开报告（地址不带项目） ---------- */

/* 报告页地址 /report/:id 只有快照主键。用户直接粘贴链接、或刷新后全局的
   当前项目是另一个时，前端拼不出项目路径下的那条请求；拿错的项目去查
   只会得到「快照不存在」。这条路由从快照反查项目，响应里的 project_id
   让前端把侧栏和后续页面切到报告所属的项目。

   和上面项目路径下那条返回同一份数据、同一套校验（reviewId 非法 400、
   指定版本不存在 404、没评估过 200 + null），区别只在于不需要调用方
   先知道项目。快照不存在回 404，不退回任何项目的数据。 */
const selectSnapshotProject = db.prepare(`
  SELECT s.project_id, p.name AS project_name, p.timezone AS project_timezone
  FROM snapshots s
  JOIN projects p ON p.id = s.project_id
  WHERE s.id = ?
`)

interface SnapshotProjectRow {
  project_id: number
  project_name: string
  /* 老库里的项目可能为 NULL，前端退回浏览器本地时区 */
  project_timezone: string | null
}

/* 挂在 /api/snapshots 下（见 index.ts）：/api/snapshots/:snapshotId/review */
export const snapshotReportsRouter = Router()

snapshotReportsRouter.get('/:snapshotId/review', (req, res) => {
  const snapshotId = parseId(req.params.snapshotId)
  const snapshot =
    snapshotId === null
      ? undefined
      : (selectSnapshotProject.get(snapshotId) as SnapshotProjectRow | undefined)

  if (snapshotId === null || snapshot === undefined) {
    res.status(404).json({ error: '快照不存在' })
    return
  }

  sendReview(req, res, snapshotId, {
    id: snapshot.project_id,
    name: snapshot.project_name,
    timezone: snapshot.project_timezone,
  })
})

/* ---------- 导出单份报告（FR-11） ---------- */

/* 报告导出按 review id 取，不按快照：同一份快照上可能挂多条评估
   （重试、反馈重评），用户要导的是眼前这一份。地址不带项目，
   项目名和时区从 reviews.project_id JOIN 回来——前端手上只有报告 id，
   项目名不能靠它再拼一次请求去查。

   timezone 一起带出来，交给 formatReviewToMarkdown 把 created_at
   从 UTC 转成项目时区的本地时间（铁律 9）；不传的话导出件会标成 UTC，
   和报告页显示的时间对不上 */
interface ExportReviewRow {
  id: number
  project_id: number
  snapshot_id: number
  trigger_type: string
  parent_review_id: number | null
  ai_status: string | null
  title: string | null
  summary: string | null
  summary_advice: string | null
  next_actions: string | null
  evidence: string | null
  risks: string | null
  action_items: string | null
  confidence: string | null
  error_message: string | null
  created_at: string
  project_name: string
  project_timezone: string | null
}

const selectReviewForExport = db.prepare(`
  SELECT r.id, r.project_id, r.snapshot_id, r.trigger_type, r.parent_review_id,
         r.ai_status, r.title, r.summary, r.summary_advice,
         r.next_actions, r.evidence, r.risks, r.action_items,
         r.confidence, r.error_message, r.created_at,
         p.name AS project_name, p.timezone AS project_timezone
  FROM reviews r
  JOIN projects p ON p.id = r.project_id
  WHERE r.id = ?
`)

/* 库里的 JSON 列还原成结构，行形状收窄成导出器真正读的字段。
   和报告接口共用 parseActionItems 的 next_actions 回退，
   页面有的行动项导出件里一定有。证据时间同样补结构化 UTC 元数据，
   导出件里的证据副文本就会按项目时区动态排版，不再沿用落库时写死的文本 */
function toMarkdownReview(row: ExportReviewRow): MarkdownReview {
  const evidence = enrichEvidenceTimeMeta(
    parseJsonColumn<StoredEvidenceItem[]>(row.evidence),
    {
      projectId: row.project_id,
      reviewCreatedAt: row.created_at,
      reviewSnapshotId: row.snapshot_id,
      triggerType: row.trigger_type,
      parentReviewId: row.parent_review_id,
    },
  )

  return {
    id: row.id,
    created_at: row.created_at,
    project_timezone: row.project_timezone,
    ai_status: row.ai_status,
    title: row.title,
    summary: row.summary,
    summary_advice: row.summary_advice,
    error_message: row.error_message,
    evidence,
    risks: parseJsonColumn<Evaluation['risks']>(row.risks),
    action_items: parseActionItems(row),
    confidence: parseJsonColumn<Evaluation['confidence']>(row.confidence),
  }
}

/* GET /api/reviews/:id/export

   直接回 Markdown 文件流，前端用一个 <a href> 就能触发浏览器下载
   （方案 A）：不用先 fetch 成字符串再拼 Blob，也就没有读取响应体
   和文件名那一圈事。本地单人使用，接口本来就不鉴权。

   挂在 /api/reviews 而不是 /api/projects/:projectId 下：导出件本身
   就是一份完整报告，地址带上项目反而要求调用方先知道报告属于哪个项目，
   而报告页手上只有 review id。

   Content-Type 带 charset=utf-8：文件里有中文和 emoji，少了这一句
   某些系统会按 latin-1 猜编码，打开是一堆问号。Content-Disposition
   用 attachment 强制下载，不在浏览器里直接渲染。 */
export const reviewExportRouter = Router()

reviewExportRouter.get('/:id/export', (req, res) => {
  const reviewId = parseId(req.params.id)

  /* 非正整数和查不到走同一个 404：id 是自增主键，0 / 负数 / 小数
     不可能对应任何一行，对用户来说都是「这份报告不存在」，
     没必要多开一条 400 的分支 */
  if (reviewId === null) {
    res.status(404).json({ error: '报告不存在' })
    return
  }

  try {
    const row = selectReviewForExport.get(reviewId) as ExportReviewRow | undefined

    if (row === undefined) {
      res.status(404).json({ error: '报告不存在' })
      return
    }

    const markdown = formatReviewToMarkdown(
      toMarkdownReview(row),
      row.project_name,
      row.project_timezone,
    )

    res.setHeader('Content-Type', 'text/markdown; charset=utf-8')
    res.setHeader('Content-Disposition', `attachment; filename="review-${row.id}.md"`)
    res.send(markdown)
  } catch (err) {
    console.error('GET /api/reviews/:id/export failed:', err)
    res.status(500).json({ error: '导出报告失败' })
  }
})

export default router
