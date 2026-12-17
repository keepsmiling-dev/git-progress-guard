import { formatEvidenceSubtext, type EvidenceTimeMeta } from './evidenceTimeFormat'
import { toLocalIn } from './time'

/* 单次审查报告 → Markdown（FR-11）。
   放在 utils/ 而不是 routes/：这里不碰 req / res，也不查库，
   路由只负责取数和设置响应头（Content-Type / Content-Disposition）。
   纯函数还有个好处——`npm run test:prompt` 一类脚本能直接拿一份 review
   喂进来，不用起服务、不用造 HTTP 请求。

   输入形状在这里单独声明，不去 import routes/reviews.ts 的 ReviewResponse：
   那个模块要 import 本文件，反过来 import 会形成循环依赖。字段按「这个
   函数实际读到的」收窄，ReviewResponse 结构上比它宽，传进来不受影响。

   时间：库里的 created_at 是 UTC（铁律 9）。调用方应当把项目时区传进来，
   导出件里的时间才是用户看到的那个时间；不传时按 UTC 输出并显式标注，
   不拿服务器本机时区冒充项目时区。 */

/** 证据条目：和 agent/schema.ts 的 EvidenceItemSchema 对齐，subtext 由
    agent/subtext.ts 落库时补上，老报告没有这一项 */
export interface MarkdownReviewEvidence {
  /* fact / inference */
  type: string
  source_id?: string
  content: string
  subtext?: string | null
  time_meta?: EvidenceTimeMeta | null
}

export interface MarkdownReviewRisk {
  description: string
  /* high / medium / low（schema.ts 的 RISK_SEVERITY） */
  severity: string
  trigger: string
  /* 不处理的后果。2026-10-26 曾删、2026-12-14 恢复；更早的报告没有这一项 */
  impact?: string | null
}

export interface MarkdownReviewActionItem {
  action: string
  target?: string | null
  assignee?: string | null
  /* 「已逾期」「今天内」「X天内」 */
  time_hint?: string | null
}

/** formatReviewToMarkdown 实际读取的字段。允许 null 的字段和响应契约一致：
    评估不可用的报告也会落一行，结论字段全是 NULL */
export interface MarkdownReview {
  id: number
  created_at: string
  /* 项目时区（IANA）：导出件里的证据时间和生成时间统一按它换算；
     老标记或未提供时按 UTC 输出 */
  project_timezone?: string | null
  ai_status: string | null
  title: string | null
  summary: string | null
  summary_advice: string | null
  error_message?: string | null
  evidence: MarkdownReviewEvidence[] | null
  risks: MarkdownReviewRisk[] | null
  action_items: MarkdownReviewActionItem[] | null
  confidence: { level: string } | null
}

/* 状态 → emoji。颜色语义和报告页的 .status 三档一致：
   绿=顺利、红=有问题、灰=没有结论；停滞用橙色和「存在风险」区分开，
   但两者都是需要处理的状态。认不出的状态落到中性灰，不染成红色 */
const STATUS_EMOJI: Record<string, string> = {
  推进中: '🟢',
  已完成: '✅',
  存在风险: '🔴',
  停滞: '🟠',
  证据不足: '⚪',
  评估不可用: '⚫',
}

/* 严重度是英文枚举（铁律 10），导出件给人看，这里翻成中文 */
const SEVERITY_TEXT: Record<string, string> = {
  high: '高',
  medium: '中',
  low: '低',
}

/* 列表项里的文字必须保持单行：模型输出或历史数据里偶尔带换行，
   原样拼进去会把一条风险 / 证据拆成两行，Markdown 的列表结构就断了 */
function singleLine(value: string | null | undefined): string {
  if (typeof value !== 'string') return ''
  return value.replace(/\s+/g, ' ').trim()
}

/* 模板要求风险行以「。」收尾。模型已经写了句号时不再补一个，
   否则导出的报告里会出现「。。」 */
function endWithPeriod(text: string): string {
  return /[。！？!?；;]$/.test(text) ? text : `${text}。`
}

/* created_at 是 UTC 文本（'YYYY-MM-DD HH:mm:ss'）。传了项目时区就转成
   本地时间；没传就原样输出并标注 UTC，不按服务器本机时区换算。
   本地时间截到分钟：报告头的生成时间不需要精确到秒 */
function formatGeneratedAt(createdAt: string, timezone: string | null | undefined): string {
  if (typeof timezone === 'string' && timezone.trim() !== '') {
    const local = toLocalIn(timezone, createdAt)
    return local.length >= 16 ? local.slice(0, 16) : local
  }

  const utc = createdAt.length >= 19 ? createdAt.slice(0, 16) : createdAt
  return `${utc}（UTC）`
}

function renderStatusLine(review: MarkdownReview): string {
  const status = singleLine(review.ai_status) || '未评估'
  const emoji = STATUS_EMOJI[status] ?? '⚪'
  const level = singleLine(review.confidence?.level ?? null) || '未知'

  return `**审查状态**：${emoji} ${status}（置信度：${level}）`
}

/* 大字标题和正文。评估不可用的报告 title / summary 都是 NULL，
   用 error_message 交代原因——留一句「暂无摘要」会让读者以为
   模型什么都没写，而不是这次评估失败了 */
function renderConclusion(review: MarkdownReview): string {
  const title =
    singleLine(review.title) ||
    (review.ai_status === '评估不可用'
      ? 'AI 评估不可用'
      : review.ai_status === null
        ? '结论待生成'
        : '评估已生成')

  const summary = singleLine(review.summary) || singleLine(review.error_message) || '暂无摘要'

  return `**${title}**\n${summary}`
}

function renderRisks(risks: MarkdownReviewRisk[] | null): string {
  const list = (risks ?? []).filter((risk) => singleLine(risk.description) !== '')

  if (list.length === 0) return '暂无发现明显风险'

  return list
    .map((risk, index) => {
      const description = singleLine(risk.description)
      const severity = SEVERITY_TEXT[risk.severity] ?? risk.severity ?? '未知'
      const trigger = singleLine(risk.trigger)
      const impact = singleLine(risk.impact ?? null)

      /* 没有 trigger 时只留「[高风险]」，不补一个空冒号 */
      const detail = trigger === '' ? '' : `：${endWithPeriod(trigger)}`
      /* impact 是独立的一句后果，老报告没有这一项时整段不出现 */
      const impactText = impact === '' ? '' : ` 影响：${endWithPeriod(impact)}`
      return `${index + 1}. **${description}** [${severity}风险]${detail}${impactText}`
    })
    .join('\n')
}

function renderEvidence(
  evidence: MarkdownReviewEvidence[] | null,
  timezone: string | null | undefined,
  referenceUtc: string,
): string {
  const list = evidence ?? []
  if (list.length === 0) return '本次评估没有提供可追溯的证据'

  return list
    .map((item) => {
      const kind = item.type === 'fact' ? '事实' : '推断'
      const content = singleLine(item.content) || '（无内容）'
      const subtext =
        singleLine(formatEvidenceSubtext(item, timezone, referenceUtc)) || '无附加信息'

      return `- **[${kind}]** ${content} (${subtext})`
    })
    .join('\n')
}

function renderActionItems(items: MarkdownReviewActionItem[] | null): string {
  const list = (items ?? []).filter((item) => singleLine(item.action) !== '')
  if (list.length === 0) return '暂无待办事项'

  return list
    .map((item) => {
      const action = singleLine(item.action)

      /* 三段小字都是选填：老报告只有 target，新报告才有 assignee / time_hint。
         三样都缺时连括号一起省掉，不留一个空括号 */
      const parts: string[] = []
      const target = singleLine(item.target ?? null)
      const assignee = singleLine(item.assignee ?? null)
      const timeHint = singleLine(item.time_hint ?? null)

      if (target !== '') parts.push(`目标：${target}`)
      if (assignee !== '') parts.push(`负责人：${assignee}`)
      if (timeHint !== '') parts.push(`时间提示：${timeHint}`)

      const meta = parts.length === 0 ? '' : `（${parts.join('，')}）`
      return `- [ ] ${action}${meta}`
    })
    .join('\n')
}

/** 把一条 review 渲染成 Markdown 报告。

    @param review    routes/reviews.ts 的 ReviewResponse（或任何同形状对象）
    @param projectName 报告所属项目名，由调用方查库带上
    @param timezone 项目时区（projects.timezone）。不传时生成时间按 UTC 输出 */
export function formatReviewToMarkdown(
  review: MarkdownReview,
  projectName: string,
  timezone?: string | null,
): string {
  const advice = singleLine(review.summary_advice) || '暂无核心建议'

  return [
    `# 审查报告 #${review.id}`,
    '',
    `**项目**：${singleLine(projectName) || '未命名项目'}`,
    `**生成时间**：${formatGeneratedAt(review.created_at, timezone)}`,
    renderStatusLine(review),
    '',
    '## 📌 结论',
    '',
    renderConclusion(review),
    '',
    '## 💡 核心建议',
    '',
    advice,
    '',
    '## ⚠️ 风险清单',
    '',
    renderRisks(review.risks),
    '',
    '## 📝 证据链',
    '',
    renderEvidence(review.evidence, timezone, review.created_at),
    '',
    '## ✅ 待办操作',
    '',
    renderActionItems(review.action_items),
    '',
    '---',
    '*由 GitProgressGuard 自动生成*',
    '',
  ].join('\n')
}

/** 周期报告导出（FR-11）：按调用方给定顺序拼接多份报告。
    没有报告时也返回一段 Markdown 说明，调用方按 200 文件返回即可，
    不把「这段时间没审查」当成错误。 */
export function formatReviewsToMarkdown(
  reviews: MarkdownReview[],
  projectName: string,
  timezone?: string | null,
  range?: { from: string; to: string },
): string {
  if (reviews.length === 0) {
    const lines = ['# 审查报告导出', '', `**项目**：${singleLine(projectName) || '未命名项目'}`]
    if (range !== undefined) {
      lines.push(`**时间段**：${range.from} 至 ${range.to}`)
    }
    lines.push('', '该时间段没有审查报告。', '')
    return lines.join('\n')
  }

  return reviews.map((review) => formatReviewToMarkdown(review, projectName, timezone)).join('\n---\n\n')
}
