import { EvaluationSchema, type Evaluation } from './schema'
import type { EvidencePack } from './types'

/* 模型输出的校验器，三道闸门（docs/Agent设计规范.md 4.1）：
   1. 格式：JSON 可解析（调用方负责）+ Zod 形状与跨字段；
   2. 引用：每个 source_id 都在本轮白名单里；
   3. 上下文一致性：结论与 pack 里的数是否自洽（4.4）。

   任何一道不过都是**整条结论无效**，不是逐条删。删掉一条越界的证据、
   把剩下的留下，会让结论变成没有依据的判断——比直接报错更难发现（4.2）。

   失败原因会原样回给模型做重试提示（prompt.ts 的 buildUserPrompt），
   所以每条文案都要写清「哪里不对、为什么、应该怎么办」，只写 invalid
   等于让模型盲猜（4.4 末段）。 */

export type ValidationResult =
  | { ok: true; value: Evaluation }
  | { ok: false; reason: string }

/* 落库的 error_message 上限 500 字（4.3）。Zod 一次能报十几个 issue，
   拼起来可能上千字，截断在这里做，调用方不用各自再截一遍 */
const MAX_REASON_LENGTH = 500

function truncate(text: string): string {
  return text.length <= MAX_REASON_LENGTH
    ? text
    : `${text.slice(0, MAX_REASON_LENGTH)}…`
}

/* title 的硬上限：prompt 要求 15 字内，这里卡 20（schema 的 maxLength
   是 40，只是形状上限）。超长标题在报告页会撑成两行，也说明模型没按
   句式库压缩。按 code point 数，不按 UTF-16 长度——emoji 和扩展区汉字
   在后者里算两个，模型和用户数的都是一个 */
const MAX_TITLE_LENGTH = 20

function checkTitle(value: Evaluation): ValidationResult | null {
  const length = [...value.title].length
  if (length <= MAX_TITLE_LENGTH) return null

  return {
    ok: false,
    reason:
      `title 有 ${length} 个字，超过硬上限 ${MAX_TITLE_LENGTH} 字。` +
      'title 只写本周期的一条增量事实，按句式库压到 15 字内' +
      '（如「本周期完成 2 项任务验收」「本周期无更新」），细节放进 summary。',
  }
}

/* summary 的 100 字和 prompt 的 SUMMARY_RULES 同一口径。
   schema.ts 的 maxLength 现在也是 100，所以超长文本会在 Zod 那道
   先被拒；这里再检查一次是兜底——schema 以后若为了润色余量放宽，
   这条不会跟着失效，提示也比 Zod 默认的英文 message 更像给人看的 */
const MAX_SUMMARY_LENGTH = 100

function checkSummary(value: Evaluation): ValidationResult | null {
  const length = [...value.summary].length
  if (length <= MAX_SUMMARY_LENGTH) return null

  return {
    ok: false,
    reason:
      `summary 有 ${length} 个字，超过 ${MAX_SUMMARY_LENGTH} 字上限。` +
      'summary 只写本周期发生了什么、与计划的关系：' +
      '砍掉铺垫和复述 title 的内容，保留结论和依据。',
  }
}

/* 白名单只从「实际发出去的那份 pack」建，不回查数据库：
   组装和校验之间任务可能被改，回查会让白名单比模型看到的宽，
   模型引用了一个它根本没见过的对象也能过 */
export function buildWhitelist(pack: EvidencePack): Set<string> {
  const ids = new Set<string>()

  for (const milestone of pack.plan_snapshot.milestones) ids.add(milestone.source_id)
  for (const task of pack.plan_snapshot.tasks) ids.add(task.source_id)

  for (const snapshot of [
    pack.git_evidence.latest_snapshot,
    pack.git_evidence.last_success_snapshot,
  ]) {
    if (!snapshot) continue
    ids.add(snapshot.source_id)
    for (const commit of snapshot.commits) ids.add(commit.source_id)
  }

  const diff = pack.git_evidence.diff
  if (diff) {
    if (diff.from.source_id) ids.add(diff.from.source_id)
    if (diff.to) ids.add(diff.to.source_id)
    for (const commit of diff.commits_added) ids.add(commit.source_id)
    for (const task of diff.tasks_completed) ids.add(task.source_id)
  }

  for (const reminder of pack.system_reminders) ids.add(reminder.source_id)
  for (const correction of pack.user_corrections) ids.add(correction.source_id)

  return ids
}

/* Zod 的 issue 列表 → 一行中文。不带 zod 的原始 code 和 union 展开：
   那些是给开发者看的，回给模型只会增加噪音 */
function formatIssues(error: { issues: Array<{ path: PropertyKey[]; message: string }> }): string {
  return error.issues
    .map((issue) => {
      const path = issue.path.length === 0 ? '(root)' : issue.path.join('.')
      return `${path}: ${issue.message}`
    })
    .join('；')
}

/* 「本次采集失败」这条要求（4.4 规则 4）只能用关键字近似判断：
   模型写「本次 Git 采集失败」或「最近一次采集失败」都算，写「数据可能过期」
   不算。判断放宽松——这里误杀一条本来有效的结论，代价比放过一次更隐蔽 */
function mentionsCollectionFailure(missingInfo: string[]): boolean {
  return missingInfo.some(
    (item) => item.includes('采集') && item.includes('失败')
  )
}

/* 闸门 3：结论与 pack 的自洽性（4.4 规则 1–4）。
   规则 5（证据不足 vs 至少一条 fact）是 Zod 的 superRefine，不在这里 */
function checkAgainstPack(
  value: Evaluation,
  pack: EvidencePack
): ValidationResult {
  const { completion_rate } = pack.plan_snapshot
  const latest = pack.git_evidence.latest_snapshot
  const diff = pack.git_evidence.diff

  if (value.status === '已完成' && completion_rate !== 100) {
    return {
      ok: false,
      reason:
        `status 为「已完成」，但 plan_snapshot.completion_rate 是 ${completion_rate}，不是 100。` +
        '完成只能由用户确认，不能凭「看起来做完了」宣布完成。' +
        '请改用「推进中」或「存在风险」来描述实际进展。',
    }
  }

  if (value.status === '停滞' && diff?.status !== 'diff') {
    return {
      ok: false,
      reason:
        `status 为「停滞」，但 git_evidence.diff.status 是 ${diff?.status ?? 'null'}，` +
        '需要至少两次成功快照才能判断「连续多个周期无活动」。' +
        '没有对比数据时请用「证据不足」。',
    }
  }

  if (latest?.status === 'failed' && value.confidence.level === '高') {
    return {
      ok: false,
      reason:
        'latest_snapshot.status 是 failed，本次没有有效的 Git 数据，' +
        'confidence.level 不能是「高」。请降低置信度。',
    }
  }

  if (
    latest?.status === 'failed' &&
    !mentionsCollectionFailure(value.confidence.missing_info)
  ) {
    return {
      ok: false,
      reason:
        'latest_snapshot.status 是 failed，confidence.missing_info 必须说明本次采集失败' +
        '（例如「本次 Git 采集失败，Git 数据来自上一次成功快照」），' +
        '让用户看得见结论建立在过期数据上。',
    }
  }

  return { ok: true, value }
}

export function validateEvaluation(
  raw: unknown,
  pack: EvidencePack
): ValidationResult {
  // 闸门 1：格式与跨字段
  const parsed = EvaluationSchema.safeParse(raw)
  if (!parsed.success) {
    return { ok: false, reason: truncate(formatIssues(parsed.error)) }
  }
  const value = parsed.data

  /* 闸门 1 的补充：形状对了但标题没压缩，也判无效。
     放在白名单之前——它是纯文本规则，不需要 pack，先卡掉能少走一步 */
  const titleIssue = checkTitle(value)
  if (titleIssue) return titleIssue

  const summaryIssue = checkSummary(value)
  if (summaryIssue) return summaryIssue

  // 闸门 2：引用白名单
  const allowed = buildWhitelist(pack)
  for (const item of value.evidence) {
    if (!allowed.has(item.source_id)) {
      return {
        ok: false,
        reason: `evidence 引用了本轮数据中不存在的对象：${item.source_id}。只能引用 Evidence Pack 里出现过的 source_id。`,
      }
    }
  }
  /* risks[].target_id 是前端查 due_date 的唯一线索。
     形状已由 schema 卡成 task / milestone，这里再查它是否真在 pack 里：
     引用一个不存在的编号，前端查不到日期，卡片就只剩标题 */
  for (const risk of value.risks) {
    if (!allowed.has(risk.target_id)) {
      return {
        ok: false,
        reason: `risks 引用了本轮数据中不存在的对象：${risk.target_id}。target_id 只能取 Evidence Pack 里出现过的 task / milestone。`,
      }
    }
  }
  for (const action of value.action_items) {
    if (action.target_id !== null && !allowed.has(action.target_id)) {
      return {
        ok: false,
        reason: `action_items 引用了本轮数据中不存在的对象：${action.target_id}。只能引用 Evidence Pack 里出现过的 source_id。`,
      }
    }
  }

  // 闸门 3：上下文一致性
  return checkAgainstPack(value, pack)
}
