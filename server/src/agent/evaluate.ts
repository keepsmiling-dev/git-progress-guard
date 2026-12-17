import { db } from '../db'
import { enrichEvidenceTimeMeta } from '../utils/evidenceTime'
import type { ReviewTrigger } from '../utils/review'
import { utcNowText } from '../utils/time'
import { callLLM, LLMTimeoutError, MODEL_ID } from './adapter'
import { enrichActionItems } from './enrich'
import { buildEvidencePack } from './pack'
import { buildSystemPrompt, buildUserPrompt, PROMPT_VERSION } from './prompt'
import { attachEvidenceSubtext, type EnrichedEvaluation } from './subtext'
import type { EvidencePack } from './types'
import { validateEvaluation } from './validate'

/* 评估的一次完整执行：pack → prompt → 模型 → 解析 → 校验 → 落库。

   规范 4.3 的重试口径：
   - 只有「输出不对」才重试（JSON 解析失败、Zod / 白名单 / 一致性不过），
     第二次把上一轮的原因拼进 user message，让它修而不是重抽；
   - 只重试一次。两次都不过就写「评估不可用」，不存在部分展示；
   - 传输层失败（超时、网络、HTTP 错误、没配 key）不重试：重发同一份
     prompt 拿不到新信息，超时再等一轮会让一次审查拖过一分钟，
     而定时审查的补跑还可能叠上来。

   失败照样落一条 reviews（规范 4.5）：结论字段为 NULL、ai_status 是
   「评估不可用」、error_message 记原因。model_id / rule_version /
   data_scope 仍然写，它们回答「这次是谁、用什么提示词、发了哪些数据」，
   是排查失败原因必需的（需求第 6 节），不属于结论字段。 */

const MAX_ATTEMPTS = 2

/** 与 reviews.trigger_type 同一取值 */
export interface EvaluateOptions {
  snapshotId: number
  triggerType: ReviewTrigger
  /* triggerType = 'feedback' 时指向被反馈的那份报告；其余情况为 null。
     只是溯源信息，不参与 prompt，也不影响校验 */
  parentReviewId?: number | null
}

export type EvaluateProjectResult =
  | { ok: true; evaluation: EnrichedEvaluation; raw: string; reviewId: number }
  | { ok: false; reason: string; raw: string; reviewId: number }

/* reviews 只存版本号，原文按版本存一份到 prompt_versions：
   既不用每次审查重复写几 KB，也不至于版本对不上原文。

   已存在同版本号时不覆盖：原文是随代码发布的，重写只会掩盖「改了 prompt
   却忘了升 PROMPT_VERSION」——那样两次审查的 rule_version 相同、实际发给
   模型的提示词不同，可追溯性就是假的。所以这里只 warn，让问题在日志里露头 */
const selectPromptVersion = db.prepare('SELECT content FROM prompt_versions WHERE version = ?')
const insertPromptVersion = db.prepare(
  'INSERT OR IGNORE INTO prompt_versions (version, content) VALUES (?, ?)',
)

function ensurePromptVersion(version: string, content: string): void {
  const existing = selectPromptVersion.get(version) as { content: string } | undefined

  if (existing === undefined) {
    insertPromptVersion.run(version, content)
    console.log(`[Agent] 记录提示词版本 ${version}`)
    return
  }

  if (existing.content !== content) {
    console.warn(
      `[Agent] 提示词内容已改但 PROMPT_VERSION 仍是 ${version}，本次审查无法追溯到实际发送的 prompt，请升版本号`,
    )
  }
}

const insertReview = db.prepare(`
  INSERT INTO reviews (
    project_id, snapshot_id, plan_snapshot, trigger_type, parent_review_id,
    ai_status, title, summary, concise_evidence, evidence, risks,
    summary_advice, action_items, confidence,
    model_id, rule_version, data_scope, error_message
  ) VALUES (
    @projectId, @snapshotId, @planSnapshot, @triggerType, @parentReviewId,
    @aiStatus, @title, @summary, @conciseEvidence, @evidence, @risks,
    @summaryAdvice, @actionItems, @confidence,
    @modelId, @ruleVersion, @dataScope, @errorMessage
  )
`)

interface ReviewInsert {
  projectId: number
  snapshotId: number
  planSnapshot: string
  triggerType: ReviewTrigger
  parentReviewId: number | null
  aiStatus: string
  title: string | null
  summary: string | null
  conciseEvidence: string | null
  evidence: string | null
  risks: string | null
  summaryAdvice: string | null
  actionItems: string | null
  confidence: string | null
  modelId: string
  ruleVersion: string
  dataScope: string
  errorMessage: string | null
}

/* error_message 落库前再截一次（规范 4.3 上限 500 字）。validate.ts 的
   校验原因已经截过，但传输层错误带的是服务端返回的片段，长度不受控 */
function truncate(text: string): string {
  return text.length <= 500 ? text : `${text.slice(0, 500)}…`
}

/* plan_snapshot 存 pack 里那份计划，不重新查库：
   它就是模型这次看到的输入，失败时也能复现「当时判断的是什么」。
   注意它只含未结束的任务和未完成的里程碑（规范 2.5）——这是有意的，
   全量计划的历史由 snapshots 和任务自己的 updated_at 承担 */
function baseInsert(
  pack: EvidencePack,
  options: EvaluateOptions,
): Pick<
  ReviewInsert,
  | 'projectId'
  | 'snapshotId'
  | 'planSnapshot'
  | 'triggerType'
  | 'parentReviewId'
  | 'modelId'
  | 'ruleVersion'
  | 'dataScope'
> {
  return {
    projectId: pack.project_info.project_id,
    snapshotId: options.snapshotId,
    planSnapshot: JSON.stringify(pack.plan_snapshot),
    triggerType: options.triggerType,
    parentReviewId: options.parentReviewId ?? null,
    modelId: MODEL_ID,
    ruleVersion: PROMPT_VERSION,
    dataScope: JSON.stringify(pack.meta.data_scope),
  }
}

function recordSuccess(
  pack: EvidencePack,
  options: EvaluateOptions,
  evaluation: EnrichedEvaluation,
): number {
  const info = insertReview.run({
    ...baseInsert(pack, options),
    aiStatus: evaluation.status,
    // JSON 字段写入前 stringify（CLAUDE.md 第五节）
    title: evaluation.title,
    summary: evaluation.summary,
    conciseEvidence: evaluation.concise_evidence,
    evidence: JSON.stringify(evaluation.evidence),
    risks: JSON.stringify(evaluation.risks),
    summaryAdvice: evaluation.summary_advice,
    actionItems: JSON.stringify(evaluation.action_items),
    confidence: JSON.stringify(evaluation.confidence),
    errorMessage: null,
  } satisfies ReviewInsert)

  return Number(info.lastInsertRowid)
}

function recordFailure(pack: EvidencePack, options: EvaluateOptions, reason: string): number {
  const info = insertReview.run({
    ...baseInsert(pack, options),
    aiStatus: '评估不可用',
    title: null,
    summary: null,
    conciseEvidence: null,
    evidence: null,
    risks: null,
    summaryAdvice: null,
    actionItems: null,
    confidence: null,
    errorMessage: truncate(reason),
  } satisfies ReviewInsert)

  return Number(info.lastInsertRowid)
}

export async function evaluateProject(
  projectId: number,
  options: EvaluateOptions,
): Promise<EvaluateProjectResult> {
  /* 触发方式和父报告要带进 pack：meta.review_window 靠它们决定窗口
     跟哪两条快照对齐（反馈重评继承父报告，不重新取 NOW()） */
  const pack = await buildEvidencePack(projectId, {
    triggerType: options.triggerType,
    parentReviewId: options.parentReviewId ?? null,
  })

  /* FR-10：计划与 Git 两个数据源都没授权时，包里没有任何可评估的事实。
     不发请求、不烧 token，直接落一条「评估不可用」，原因写清楚，
     让报告页能解释「为什么没有 AI 结论」。 */
  if (pack.plan_snapshot === null && pack.git_evidence === null) {
    const reason =
      '本次未授权分享计划与 Git 数据（share_plan = 0，share_git_meta = 0），已跳过 AI 评估'
    console.warn(`[Agent] 项目 ${projectId} ${reason}`)
    return { ok: false, reason, raw: '', reviewId: recordFailure(pack, options, reason) }
  }

  const systemPrompt = buildSystemPrompt()

  /* 先记原文再落 reviews：本次无论成功还是失败都会写一条 reviews，
     两条路径都带 rule_version，原文必须在那一刻就能查到 */
  ensurePromptVersion(PROMPT_VERSION, systemPrompt)

  let raw = ''
  let reason = ''
  let retryReason: string | undefined

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      raw = await callLLM(systemPrompt, buildUserPrompt(pack, retryReason))
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (err instanceof LLMTimeoutError) {
        console.warn(`[Agent] 项目 ${projectId} 的模型调用超时，不重试`)
      } else {
        console.warn(`[Agent] 项目 ${projectId} 的模型调用失败，不重试：${message}`)
      }
      return {
        ok: false,
        reason: message,
        raw,
        reviewId: recordFailure(pack, options, message),
      }
    }

    /* 解析失败也算闸门 1（规范 4.3）：模型吐了围栏、寒暄或截断的 JSON，
       重试时要告诉它「不是合法 JSON」，否则第二次还是同一个毛病 */
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch (err) {
      reason = err instanceof Error ? err.message : String(err)
      retryReason = '输出不是合法 JSON'
      console.warn(`[Agent] 项目 ${projectId} 第 ${attempt} 次输出不是合法 JSON（${reason}）`)
      continue
    }

    /* 白名单用的是发出去的那一份 pack，不是重新组一次的 pack：
       两次组装之间任务可能被改，重新组会让白名单比模型看到的宽（规范 4.2） */
    const result = validateEvaluation(parsed, pack)
    if (result.ok) {
      /* 校验通过后再补负责人、剩余时间和证据时间元数据：这几步只补数据、
         不改结论，放在校验之后就不用为它们再跑一遍白名单。
         新报告把 time_meta 一起落库（原始 UTC + 事件类型），不再写入
         格式化好的本地时间字符串 */
      const enriched = attachEvidenceSubtext(enrichActionItems(result.value, pack), pack)
      const evidence =
        enrichEvidenceTimeMeta(enriched.evidence, {
          projectId: pack.project_info.project_id,
          reviewCreatedAt: utcNowText(),
          reviewSnapshotId: options.snapshotId,
          triggerType: options.triggerType,
          parentReviewId: options.parentReviewId ?? null,
        }) ?? []
      const evaluation: EnrichedEvaluation = { ...enriched, evidence }
      const reviewId = recordSuccess(pack, options, evaluation)
      console.log(`[Agent] 项目 ${projectId} 评估完成：${evaluation.status}（review ${reviewId}）`)
      return { ok: true, evaluation, raw, reviewId }
    }

    reason = result.reason
    retryReason = result.reason
    console.warn(`[Agent] 项目 ${projectId} 第 ${attempt} 次评估未通过校验：${reason}`)
  }

  const reviewId = recordFailure(pack, options, reason)
  console.warn(`[Agent] 项目 ${projectId} 两次评估均未通过，记为评估不可用（review ${reviewId}）`)

  return { ok: false, reason, raw, reviewId }
}
