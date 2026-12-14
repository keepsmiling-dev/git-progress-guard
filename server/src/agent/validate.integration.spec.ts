/* 校验层的确定性测试（不调模型、不花钱）。

   原先长在 scripts/eval.spec.ts 末尾，和 6 个真实模型调用混在一个文件里：
   常规 CI 用文件级 exclude 挡掉付费用例时，会把这 6 条免费断言一起挡掉。
   拆出来后 eval.spec.ts 只留 RUN_AI_EVAL 控制的那组，这里进常驻套件。

   三道闸门：Zod 形状 → 证据白名单 → 与 pack 的一致性。 */

import { describe, expect, it } from 'vitest'
import type { Evaluation } from './schema'
import type { EvidencePack } from './types'
import { validateEvaluation } from './validate'
import baselineJson from '../scripts/fixtures/01-baseline.json'
import stagnantJson from '../scripts/fixtures/02-stagnant.json'

const baselinePack = baselineJson as unknown as EvidencePack
const stagnantPack = stagnantJson as unknown as EvidencePack

/* 一份必定能通过校验的基线输出，各用例只改一个字段。
   引用都取自 02-stagnant：task:16 / snapshot:11 */
function validEvaluation(overrides: Partial<Evaluation> = {}): Evaluation {
  return {
    status: '存在风险',
    title: '本周期3项任务停滞',
    concise_evidence: '任务 #16 已 5 天未推进。',
    summary: '过去 5 天内任务 #16 等 3 项进行中任务均无更新，完成率维持 50%。',
    evidence: [
      {
        type: 'fact',
        source_id: 'task:16',
        content: '任务#16 Prompt 设计状态为进行中。',
      },
      {
        type: 'fact',
        source_id: 'snapshot:11',
        content: '本周期无新增提交',
      },
    ],
    risks: [
      {
        description: '#16 Prompt 设计',
        severity: 'high',
        target_id: 'task:16',
        trigger: '状态为进行中；超过 5 天无更新；本次审查未发现验收记录。',
        impact: 'M3 交付节点推迟，后续联调无法按期开始。',
      },
    ],
    summary_advice: '确认阻塞原因并重排 M3 交付计划。',
    action_items: [
      {
        action: '确认#16 剩余工作量',
        target: '#16 Prompt 设计',
        target_id: 'task:16',
        assignee: null,
        time_hint: null,
        detail: null,
      },
    ],
    confidence: { level: '中', missing_info: [] },
    ...overrides,
  }
}

describe('校验层：Zod + 白名单 + 上下文一致性', () => {
  it('合规输出通过', () => {
    const result = validateEvaluation(validEvaluation(), stagnantPack)
    if (!result.ok) throw new Error(result.reason)
    expect(result.value.title).toBe('本周期3项任务停滞')
  })

  it('拒绝：首次审查没有 diff 却判「停滞」', () => {
    /* 基线包里的引用是 task:2/3/4 与 snapshot:1，不能沿用 stagnant 的夹具，
       否则会先被白名单拦下，测不到「停滞」这条一致性规则 */
    const result = validateEvaluation(
      validEvaluation({
        status: '停滞',
        title: '本周期无更新',
        evidence: [{ type: 'fact', source_id: 'snapshot:1', content: '本周期无新增提交' }],
        risks: [],
        action_items: [],
      }),
      baselinePack,
    )

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.reason).toContain('停滞')
  })

  it('拒绝：完成率不是 100 却判「已完成」', () => {
    const result = validateEvaluation(
      validEvaluation({ status: '已完成', title: '本周期完成全部任务' }),
      stagnantPack,
    )

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.reason).toContain('100')
  })

  it('拒绝：证据引用 pack 里不存在的 source_id', () => {
    const result = validateEvaluation(
      validEvaluation({
        evidence: [{ type: 'fact', source_id: 'task:999', content: '任务状态为进行中' }],
      }),
      stagnantPack,
    )

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.reason).toContain('task:999')
  })

  it('拒绝：title 超过 20 字硬上限', () => {
    const result = validateEvaluation(
      validEvaluation({ title: '这是一个超过二十个字数的标题用来测试硬上限' }),
      stagnantPack,
    )

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.reason).toContain('title')
  })

  it('拒绝：「证据不足」却给出高置信度', () => {
    const result = validateEvaluation(
      validEvaluation({
        status: '证据不足',
        evidence: [],
        confidence: { level: '高', missing_info: [] },
      }),
      stagnantPack,
    )

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.reason).toContain('confidence')
  })
})

/* FR-10：用户关掉计划或 Git 后，对应区块是 null。校验器必须拒绝
   依赖缺失数据的结论，而不是把 null 当成 0 / 空计划。 */
describe('校验层：数据范围未分享', () => {
  it('未分享计划时拒绝「已完成」', () => {
    const pack = { ...stagnantPack, plan_snapshot: null } as EvidencePack
    const result = validateEvaluation(
      validEvaluation({
        status: '已完成',
        title: '本周期完成',
        evidence: [{ type: 'fact', source_id: 'snapshot:11', content: '本周期无新增提交' }],
        risks: [],
        action_items: [],
      }),
      pack,
    )

    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.reason).toContain('未分享计划')
  })

  it('未分享 Git 时拒绝「停滞」', () => {
    const pack = { ...stagnantPack, git_evidence: null } as EvidencePack
    const result = validateEvaluation(
      validEvaluation({
        status: '停滞',
        title: '本周期无更新',
        evidence: [{ type: 'fact', source_id: 'task:16', content: '任务 #16 仍在进行中' }],
        risks: [],
        action_items: [],
      }),
      pack,
    )

    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.reason).toContain('未分享 Git')
  })
})
