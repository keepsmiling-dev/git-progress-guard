import { describe, expect, it } from 'vitest'
import { renderEvidenceTime, resolveEvidenceTimezone } from '@/utils/evidenceTime'
import { defaultExportRange } from '@/utils/exportRange'

const REFERENCE = '2026-12-16 08:03:01'

describe('证据时间动态渲染（报告 #182 验收值）', () => {
  it('任务完成：上海 16:02 / 东京 17:02', () => {
    const item = {
      subtext: '当前用户确认完成，今天 16:02',
      time_meta: {
        event_type: 'task_completed' as const,
        at_utc: '2026-12-16 08:02:55',
        completed_by: '当前用户',
        completion_source: 'ui',
      },
    }

    expect(renderEvidenceTime(item, 'Asia/Shanghai', REFERENCE)).toBe(
      '当前用户确认完成，今天 16:02',
    )
    expect(renderEvidenceTime(item, 'Asia/Tokyo', REFERENCE)).toBe(
      '当前用户确认完成，今天 17:02',
    )
  })

  it('任务更新（#66 昨天）：上海 17:48 / 东京 18:48', () => {
    const item = {
      subtext: '更新于 昨天 17:48',
      time_meta: {
        event_type: 'task_updated' as const,
        at_utc: '2026-12-15 09:48:53',
        assignee: null,
      },
    }

    expect(renderEvidenceTime(item, 'Asia/Shanghai', REFERENCE)).toBe('更新于 昨天 17:48')
    expect(renderEvidenceTime(item, 'Asia/Tokyo', REFERENCE)).toBe('更新于 昨天 18:48')
  })

  it('任务更新（#70 今天）：上海 15:11 / 东京 16:11', () => {
    const item = {
      subtext: '更新于 今天 15:11',
      time_meta: {
        event_type: 'task_updated' as const,
        at_utc: '2026-12-16 07:11:05',
        assignee: null,
      },
    }

    expect(renderEvidenceTime(item, 'Asia/Shanghai', REFERENCE)).toBe('更新于 今天 15:11')
    expect(renderEvidenceTime(item, 'Asia/Tokyo', REFERENCE)).toBe('更新于 今天 16:11')
  })

  it('没有 time_meta 时才降级使用旧 subtext', () => {
    expect(renderEvidenceTime({ subtext: '旧文本', time_meta: null }, 'Asia/Tokyo', REFERENCE)).toBe(
      '旧文本',
    )
  })

  it('项目时区缺失或非法时退回默认时区', () => {
    expect(resolveEvidenceTimezone(null)).toBe('Asia/Shanghai')
    expect(resolveEvidenceTimezone('Not/AZone')).toBe('Asia/Shanghai')
    expect(resolveEvidenceTimezone('America/New_York')).toBe('America/New_York')
  })
})

describe('周期导出默认区间', () => {
  it('按项目时区的今天计算，from = 今天 - 29 天，永远不会倒挂', () => {
    /* UTC 12-15 16:30 = 上海 12-16 00:30 */
    const range = defaultExportRange('Asia/Shanghai', new Date('2026-12-15T16:30:00Z'))
    expect(range).toEqual({ from: '2026-11-17', to: '2026-12-16' })
    expect(range.from <= range.to).toBe(true)
  })

  it('项目时区跨日边界按项目时区取今天', () => {
    /* UTC 12-16 02:00 = 纽约 12-15 21:00 */
    expect(defaultExportRange('America/New_York', new Date('2026-12-16T02:00:00Z'))).toEqual({
      from: '2026-11-16',
      to: '2026-12-15',
    })
  })

  it('非法时区退回默认时区', () => {
    expect(defaultExportRange('Bad/Zone', new Date('2026-12-15T16:30:00Z'))).toEqual({
      from: '2026-11-17',
      to: '2026-12-16',
    })
  })
})
