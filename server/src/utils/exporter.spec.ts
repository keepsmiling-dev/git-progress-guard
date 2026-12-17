import { describe, expect, it } from 'vitest'
import { formatReviewsToMarkdown, type MarkdownReview } from './exporter'

function makeReview(overrides: Partial<MarkdownReview> = {}): MarkdownReview {
  return {
    id: 1,
    created_at: '2026-12-01 02:00:00',
    ai_status: '推进中',
    title: '正常推进',
    summary: '已完成一个任务',
    summary_advice: '继续推进',
    evidence: [],
    risks: [],
    action_items: [],
    confidence: { level: '高' },
    ...overrides,
  }
}

describe('formatReviewsToMarkdown', () => {
  it('时间段内没有报告时返回说明，不抛错', () => {
    const text = formatReviewsToMarkdown([], '测试项目', 'Asia/Shanghai', {
      from: '2026-12-01',
      to: '2026-12-07',
    })

    expect(text).toContain('测试项目')
    expect(text).toContain('2026-12-01 至 2026-12-07')
    expect(text).toContain('该时间段没有审查报告')
  })

  it('按传入顺序拼接多份报告，时间按项目时区换算', () => {
    const text = formatReviewsToMarkdown(
      [makeReview({ id: 1 }), makeReview({ id: 2 })],
      '测试项目',
      'Asia/Shanghai',
    )

    expect(text.indexOf('审查报告 #1')).toBeLessThan(text.indexOf('审查报告 #2'))
    /* 2026-12-01 02:00 UTC = 上海 10:00 */
    expect(text).toContain('2026-12-01 10:00')
    expect(text).not.toContain('2026-12-01 02:00')
  })
})
