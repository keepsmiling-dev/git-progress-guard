import { z } from 'zod'

/* 评估结论的 Zod 契约，逐条对应 docs/Agent设计规范.md 3.2。
   这份 schema 有两个用处：
   1. 服务端校验（validate.ts，尚未接）；
   2. 生成给模型看的 JSON Schema（prompt.ts）。
   两处同源，所以这里不写第二份手抄版结构说明（规范 5.6）。 */

export const EVALUATION_STATUS = [
  '推进中',
  '存在风险',
  '停滞',
  '已完成',
  '证据不足',
] as const
export const CONFIDENCE_LEVEL = ['高', '中', '低'] as const
export const RISK_SEVERITY = ['high', 'medium', 'low'] as const

/** 与 types.ts 的 SourceId 保持同一形状；提交只认 7 位短 hash */
export const SOURCE_ID_PATTERN =
  /^(?:task|milestone|snapshot|correction):\d+|commit:[0-9a-f]{7}$/

const SourceIdSchema = z
  .string()
  .regex(SOURCE_ID_PATTERN, 'source_id 必须是 pack 中的合法引用')

const EvidenceItemSchema = z.object({
  type: z.enum(['fact', 'inference']),
  source_id: SourceIdSchema,
  content: z.string().min(1).max(200),
})

const RiskSchema = z.object({
  description: z.string().min(1).max(120),
  severity: z.enum(RISK_SEVERITY),
  trigger: z.string().min(1).max(200),
  impact: z.string().min(1).max(200),
})

const NextActionSchema = z.object({
  action: z.string().min(1).max(120),
  target: z.string().min(1).max(80),
  // 能落到具体对象时必须给引用；纯流程建议（如「补充完成标准」）可为 null
  target_id: SourceIdSchema.nullable(),
})

/* superRefine 里的跨字段规则表达不进 JSON Schema（规范 3.4），
   只在服务端生效，Prompt 里用自然语言再说一遍（prompt.ts 第五段）。
   z.toJSONSchema 会忽略这一段，生成的结构仍然完整（zod 4.6.5 实测） */
export const EvaluationSchema = z
  .object({
    status: z.enum(EVALUATION_STATUS),
    /* 报告页的大字标题。summary 的第一句通常带铺垫，直接当标题不够凝练，
       所以单独要一句结论。这里的 40 只是形状上限，真正的口子在
       validate.ts 的 20 字硬上限（prompt 要求 15 字内）：
       模型偶尔会把两句拼一起，靠 maxLength 直接判整次输出无效太糙，
       留给 validate 带一句可操作的提示去重试 */
    title: z
      .string()
      .min(1)
      .max(40)
      .describe(
        '一句话说清本周期发生了什么，15 字内，必须带「本周期」，例如：本周期完成2项任务验收／本周期无更新／连续3天无任务更新'
      ),
    /* 100 字和 prompt 的 SUMMARY_RULES 同一口径，不再留润色余量：
       上限放宽的结果是模型稳定写超，报告页正文变长，而 prompt 里的
       「100 字」变成一句没人执行的话。超长时这里先拒，validate.ts 的
       checkSummary 兜底并给出可操作的提示 */
    summary: z
      .string()
      .min(1)
      .max(100, '超过 100 字上限，请压缩到 100 字以内重试'),
    evidence: z.array(EvidenceItemSchema).max(12), // 空数组只在「证据不足」下合法
    risks: z.array(RiskSchema).max(5),
    next_actions: z.array(NextActionSchema).max(3),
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
