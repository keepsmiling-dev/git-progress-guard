import { beforeEach, describe, expect, it, vi } from 'vitest'

/* subtext.ts 在模块加载时 prepare 任务 / 里程碑两条查询。
   用哑语句替换 ../db，按 SQL 分派；不打开真实数据库。 */
const mockState = vi.hoisted(() => ({
  taskRow: null as Record<string, unknown> | null,
  milestoneRow: null as Record<string, unknown> | null,
}))

vi.mock('../db', () => {
  const makeStatement = (kind: 'task' | 'milestone') => ({
    get: () => (kind === 'task' ? mockState.taskRow : mockState.milestoneRow) ?? undefined,
  })
  return {
    db: {
      prepare: (sql: string) =>
        makeStatement(sql.includes('FROM tasks') ? 'task' : 'milestone'),
    },
  }
})

import type { Evaluation } from './schema'
import type { EvidencePack } from './types'
import { attachEvidenceSubtext, sanitizeEvidenceContent } from './subtext'

beforeEach(() => {
  mockState.taskRow = null
  mockState.milestoneRow = null
})

describe('sanitizeEvidenceContent', () => {
  it('去掉完成 / 更新时间，保留不含时间的事实文案', () => {
    expect(sanitizeEvidenceContent('任务#71 于 2026-12-16 16:02:55 被标记为完成。')).toBe(
      '任务#71 被标记为完成。',
    )
    expect(sanitizeEvidenceContent('任务#70 状态为进行中，更新时间为 2026-12-16 16:11:05。')).toBe(
      '任务#70 状态为进行中。',
    )
    expect(sanitizeEvidenceContent('任务#66 状态为受阻，更新时间为 2026-12-15 18:48:53。')).toBe(
      '任务#66 状态为受阻。',
    )
  })

  it('去掉今天 / 昨天加钟点的相对时间', () => {
    expect(sanitizeEvidenceContent('任务#70 更新于 今天 15:11')).toBe('任务#70 更新于')
  })
})

describe('attachEvidenceSubtext', () => {
  it('新证据只写 time_meta 与去时间化 content，不写固定本地时间 subtext', () => {
    mockState.taskRow = {
      assignee: null,
      updated_at: '2026-12-16 08:02:55',
      completed_at: '2026-12-16 08:02:55',
      completed_by: '当前用户',
      completion_source: 'ui',
    }

    const evaluation = {
      status: '推进中',
      title: '本周期完成1项任务',
      concise_evidence: '完成一项任务。',
      summary: '任务#71 已完成。',
      evidence: [
        {
          type: 'fact',
          source_id: 'task:71',
          content: '任务#71 于 2026-12-16 16:02:55 被标记为完成。',
        },
      ],
      risks: [],
      summary_advice: '继续推进',
      action_items: [],
      confidence: { level: '高', missing_info: [] },
    } as Evaluation

    const result = attachEvidenceSubtext(evaluation, {} as EvidencePack)
    const item = result.evidence[0]

    expect(item?.content).toBe('任务#71 被标记为完成。')
    expect(item && 'subtext' in item).toBe(false)
    expect(item?.time_meta).toEqual({
      event_type: 'task_completed',
      at_utc: '2026-12-16 08:02:55',
      completed_by: '当前用户',
      completion_source: 'ui',
    })
  })
})
