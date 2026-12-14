import { z } from 'zod'

/* 评估结论的 Zod 契约，逐条对应 docs/Agent设计规范.md 3.2。
   这份 schema 有两个用处：
   1. 服务端校验（validate.ts，尚未接）；
   2. 生成给模型看的 JSON Schema（prompt.ts）。
   两处同源，所以这里不写第二份手抄版结构说明（规范 5.6）。 */

export const EVALUATION_STATUS = ['推进中', '存在风险', '停滞', '已完成', '证据不足'] as const
export const CONFIDENCE_LEVEL = ['高', '中', '低'] as const
export const RISK_SEVERITY = ['high', 'medium', 'low'] as const

/** 与 types.ts 的 SourceId 保持同一形状；提交只认 7 位短 hash；
    外部 PR 必须带平台（三个平台的 #12 是三条不同记录） */
export const SOURCE_ID_PATTERN =
  /^(?:(?:task|milestone|snapshot|correction):\d+|commit:[0-9a-f]{7}|pr:(?:github|gitlab|gitee):\d+)$/

/* 风险只允许指向任务或里程碑：风险说的是「哪条计划记录出了问题」，
   快照 / 提交 / 纠错都不是可跟踪的对象，写进 target_id 前端也查不出到期日。
   形状在这里卡死，是否真在 pack 里由 validate.ts 的白名单检查 */
export const RISK_TARGET_PATTERN = /^(?:task|milestone):\d+$/

const SourceIdSchema = z.string().regex(SOURCE_ID_PATTERN, 'source_id 必须是 pack 中的合法引用')

const RiskTargetSchema = z
  .string()
  .regex(RISK_TARGET_PATTERN, 'target_id 必须指向任务或里程碑（task:16 / milestone:3）')
  .describe('风险指向的任务或里程碑，如 task:16 / milestone:3')

const EvidenceItemSchema = z.object({
  type: z.enum(['fact', 'inference']),
  source_id: SourceIdSchema,
  content: z.string().min(1).max(200),
})

/* target_id 让风险落到具体任务 / 里程碑，前端靠它查 due_date；
   impact 是需求 4.3 要求的「可能影响」，2026-10-26 曾删除，2026-12-14 恢复：
   报告页风险卡片要能回答「不处理会怎样」 */
const RiskSchema = z.object({
  description: z
    .string()
    .min(1)
    .max(120)
    .describe('风险名，点名具体任务或里程碑，如：任务#16 逾期'),
  severity: z.enum(RISK_SEVERITY),
  target_id: RiskTargetSchema,
  trigger: z
    .string()
    .min(1)
    .max(200)
    .describe('一句话写清当前具体情况，如：状态为进行中；已逾期2天'),
  /* 必填的错误文案也写成中文：校验原因会原样拼进重试提示，
     Zod 默认的英文「expected string, received undefined」模型读不懂 */
  impact: z
    .string({ error: 'impact 必填：写一句不处理这条风险的具体后果' })
    .min(1, 'impact 不能为空')
    .max(120, 'impact 超过 120 字上限，请压缩成一句具体后果')
    .describe('不处理该风险会造成什么影响，写具体后果，如：M4 交付节点推迟，后续联调无法按期开始'),
})

/* 建议的小字由服务端补全：assignee / time_hint 需要查 pack 里的任务和算
   days_left，模型只管说「做什么」，这两栏固定填 null，落库前由
   enrich.ts 按 target_id 覆盖。detail 留给宏观 / 流程类建议自己写。

   time_hint 用正则而不是枚举：「X天内」的 X 随 days_left 变，
   枚举不出来；正则同时把「本周内」「10月30日前」这类编造的日期挡在门外 */
const ActionItemSchema = z.object({
  action: z.string().min(1).max(120),
  target: z.string().min(1).max(80),
  // 能落到具体对象时必须给引用；纯流程建议（如「补充完成标准」）可为 null
  target_id: SourceIdSchema.nullable(),
  assignee: z
    .string()
    .min(1)
    .max(40)
    .nullable()
    .describe('固定填 null，服务端按 target_id 补全负责人'),
  time_hint: z
    .string()
    .regex(/^(?:已逾期|今天内|[1-9]\d*天内)$/, 'time_hint 只能是「已逾期」「今天内」或「X天内」')
    .nullable()
    .describe('固定填 null，服务端按 target_id 的 days_left 补全'),
  detail: z
    .string()
    .min(1)
    .max(20)
    .nullable()
    .describe('宏观/流程类建议的操作指导，20 字以内；具体任务类为 null'),
})

export type ActionItem = z.infer<typeof ActionItemSchema>

/* superRefine 里的跨字段规则表达不进 JSON Schema（规范 3.4），
   只在服务端生效，Prompt 里用自然语言再说一遍（prompt.ts 第五段）。
   z.toJSONSchema 会忽略这一段，生成的结构仍然完整（zod 4.6.5 实测） */
export const EvaluationSchema = z
  .object({
    status: z.enum(EVALUATION_STATUS),
    /* 报告页的结论标题 */
    /* 20 是硬上限，和 validate.ts 的 MAX_TITLE_LENGTH 同一口径。
       原先写 40 是留润色余量，结果 prompt 里说 15、schema 说 40、
       validate 卡 20，三处上限谁都不服谁；现在只留 schema 这一处 */
    title: z
      .string()
      .min(1)
      .max(20, 'title 超过 20 字硬上限，请压缩成一句话')
      .describe(
        '一句话说清本周期发生了什么，通常 15 字内，必须带「本周期」，例如：本周期完成2项任务验收／本周期无更新／连续3天无任务更新',
      ),
    /* 项目详情页「本次审查」卡片的纯事实摘要：一整段连贯正文，像高管周报的
      正文，不承担点击溯源（那是 evidence 的职责）。写法和禁止项见
      prompt.ts 的 CONCISE_EVIDENCE_RULES */
    concise_evidence: z
      .string()
      .min(1)
      .max(50, 'concise_evidence 超过 50 字上限，请压缩成一段话重试'),
    /* 100 字和 prompt 的 SUMMARY_RULES 同一口径，不再留润色余量：
       上限放宽的结果是模型稳定写超，报告页正文变长，而 prompt 里的
       「100 字」变成一句没人执行的话。超长时这里先拒，validate.ts 的
       checkSummary 兜底并给出可操作的提示 */
    summary: z.string().min(1).max(100, '超过 100 字上限，请压缩到 100 字以内重试'),
    evidence: z.array(EvidenceItemSchema).max(12), // 空数组只在「证据不足」下合法
    risks: z.array(RiskSchema).max(5),
    /* 2026-10-26 起建议拆成「总结性建议 + 具体行动项」（v3.0）：
       前者是给负责人看的一句话方向，后者是能直接照做的动作短语。
       原先的 next_actions 把两件事塞进同一个数组，报告页只能取第一条，
       后面的条目从来没露过面 */
    summary_advice: z
      .string()
      .min(1)
      .max(100, 'summary_advice 超过 100 字上限，请压缩成一句话重试'),
    action_items: z.array(ActionItemSchema).max(3),
    confidence: z.object({
      level: z.enum(CONFIDENCE_LEVEL),
      missing_info: z.array(z.string().min(1).max(120)).max(5),
    }),
  })
  .superRefine((value, ctx) => {
    if (value.status === '证据不足') {
      if (value.confidence.level !== '低') {
        ctx.addIssue({
          code: 'custom',
          path: ['confidence', 'level'],
          message: '「证据不足」时置信度必须是低',
        })
      }
      if (value.confidence.missing_info.length === 0) {
        ctx.addIssue({
          code: 'custom',
          path: ['confidence', 'missing_info'],
          message: '「证据不足」必须说明缺少哪些信息',
        })
      }
      return
    }

    if (!value.evidence.some((item) => item.type === 'fact')) {
      ctx.addIssue({
        code: 'custom',
        path: ['evidence'],
        message: '非「证据不足」的结论至少需要一条 fact 证据',
      })
    }
  })

export type Evaluation = z.infer<typeof EvaluationSchema>
