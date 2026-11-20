import { describe, expect, it } from 'vitest'
// import type { Evaluation } from './schema'
import { mergeDuplicateEvidence } from './validate'

/* 合并规则写在 validate.ts 末尾（调用时机在三道闸门之后）：
   同 source_id + 同 type 合成一条，跨 type 不合并。
   这两条是「推断不能被伪装成事实」和「一条证据不能被拆成两条」的分界，
   改错任何一边报告页的语义都会变。 */

// type Evidence = Evaluation['evidence']

describe('mergeDuplicateEvidence', () => {
  it('同 source_id + 同 type 合并为一条，同 source_id 的 fact / inference 保持两条', () => {
    const merged = mergeDuplicateEvidence([
      { source_id: 'task:16', type: 'fact', content: '任务状态为进行中' },
      { source_id: 'snapshot:1', type: 'fact', content: '工作区新增 4 个变更' },
      { source_id: 'task:16', type: 'fact', content: '完成标准已补充' },
      { source_id: 'snapshot:1', type: 'inference', content: '提交可能推进了任务' },
    ])

    expect(merged).toHaveLength(3)

    // 合并后的条目留在首次出现的位置，证据顺序不打乱
    expect(merged[0]).toEqual({
      source_id: 'task:16',
      type: 'fact',
      content: '任务状态为进行中。完成标准已补充。',
    })

    // 跨 type 不合并：一条是事实，一条是推断
    expect(merged.filter((item) => item.source_id === 'snapshot:1')).toEqual([
      { source_id: 'snapshot:1', type: 'fact', content: '工作区新增 4 个变更' },
      { source_id: 'snapshot:1', type: 'inference', content: '提交可能推进了任务' },
    ])
  })

  it('合并后超过 200 字时截断为 200 字 + "..."', () => {
    const longA = 'A'.repeat(150)
    const longB = 'B'.repeat(150)

    const merged = mergeDuplicateEvidence([
      { source_id: 'task:7', type: 'fact', content: longA },
      { source_id: 'task:7', type: 'fact', content: longB },
    ])

    expect(merged).toHaveLength(1)
    const content = merged[0]?.content ?? ''
    // 按 code point 数，和报告页 / schema 的口径一致
    expect([...content]).toHaveLength(203)
    expect(content.endsWith('...')).toBe(true)
    expect(content.startsWith('A'.repeat(150))).toBe(true)
  })

  it('不合并不同 type 的同 source_id，也不合并同 type 的不同 source_id', () => {
    const merged = mergeDuplicateEvidence([
      { source_id: 'task:1', type: 'fact', content: '事实' },
      { source_id: 'task:1', type: 'inference', content: '推断' },
      { source_id: 'task:2', type: 'fact', content: '另一个任务' },
    ])

    expect(merged).toHaveLength(3)
  })

  it('完全重复的 content 只保留一份', () => {
    const merged = mergeDuplicateEvidence([
      { source_id: 'task:3', type: 'fact', content: '同一句话' },
      { source_id: 'task:3', type: 'fact', content: '同一句话' },
    ])

    expect(merged).toHaveLength(1)
    expect(merged[0]?.content).toBe('同一句话。')
  })
})
