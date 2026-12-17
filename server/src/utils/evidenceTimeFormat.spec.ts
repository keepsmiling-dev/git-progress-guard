import { describe, expect, it } from 'vitest'
import { formatEvidenceSubtext } from './evidenceTimeFormat'

const REFERENCE = '2026-12-16 08:03:01'

describe('formatEvidenceSubtext', () => {
  it('任务完成时间按传入的项目时区渲染（上海 / 东京相差 1 小时）', () => {
    const item = {
      subtext: '当前用户确认完成，今天 16:02',
      time_meta: {
        event_type: 'task_completed' as const,
        at_utc: '2026-12-16 08:02:55',
        completed_by: '当前用户',
        completion_source: 'ui',
      },
    }

    expect(formatEvidenceSubtext(item, 'Asia/Shanghai', REFERENCE)).toBe(
      '当前用户确认完成，今天 16:02',
    )
    expect(formatEvidenceSubtext(item, 'Asia/Tokyo', REFERENCE)).toBe(
      '当前用户确认完成，今天 17:02',
    )
  })

  it('任务更新时间按报告生成日判断今天 / 昨天', () => {
    const item = {
      subtext: '更新于 昨天 17:48',
      time_meta: {
        event_type: 'task_updated' as const,
        at_utc: '2026-12-15 09:48:53',
        assignee: null,
      },
    }

    expect(formatEvidenceSubtext(item, 'Asia/Shanghai', REFERENCE)).toBe('更新于 昨天 17:48')
    expect(formatEvidenceSubtext(item, 'Asia/Tokyo', REFERENCE)).toBe('更新于 昨天 18:48')
  })

  it('里程碑更新与完成共用 event_type=milestone', () => {
    expect(
      formatEvidenceSubtext(
        {
          time_meta: {
            event_type: 'milestone',
            at_utc: '2026-12-16 08:02:55',
            completed: false,
            completed_by: null,
            completion_source: null,
          },
        },
        'Asia/Tokyo',
        REFERENCE,
      ),
    ).toBe('更新于 今天 17:02')

    expect(
      formatEvidenceSubtext(
        {
          time_meta: {
            event_type: 'milestone',
            at_utc: '2026-12-16 08:02:55',
            completed: true,
            completed_by: '当前用户',
            completion_source: 'ui',
          },
        },
        'Asia/Tokyo',
        REFERENCE,
      ),
    ).toBe('当前用户确认完成，今天 17:02')
  })

  it('快照窗口按项目时区切日', () => {
    expect(
      formatEvidenceSubtext(
        {
          time_meta: {
            event_type: 'snapshot_window',
            at_utc: '2026-12-15 16:30:00',
            start_utc: '2026-12-14 16:30:00',
            end_utc: '2026-12-15 16:30:00',
          },
        },
        'Asia/Shanghai',
        REFERENCE,
      ),
    ).toBe('12月15日与12月16日的计划版本比较')
  })

  it('没有结构化元数据时退回历史 subtext', () => {
    expect(
      formatEvidenceSubtext({ subtext: '旧文本', time_meta: null }, 'Asia/Shanghai', REFERENCE),
    ).toBe('旧文本')
  })
})
