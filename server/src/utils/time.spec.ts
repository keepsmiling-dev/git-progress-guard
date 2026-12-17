import { describe, expect, it } from 'vitest'
import {
  dateIn,
  daysUntil,
  localDateStartUtc,
  localNowIn,
  parseUtcText,
  toLocalIn,
  todayIn,
  utcNowText,
} from './time'

/* 时间口径是铁律 9：库里存 UTC、界面和 Evidence Pack 按项目时区。
   这里不测「机器本地时区」——测试机在哪都该得到同一组结果。
   跨天和夏令时是这条规则最容易破的两处边界。 */

describe('todayIn / dateIn', () => {
  it('按项目时区切日：UTC 16:30 在上海已经是第二天', () => {
    const at = new Date('2026-11-03T16:30:00Z')

    expect(todayIn('Asia/Shanghai', at)).toBe('2026-11-04')
    expect(todayIn('UTC', at)).toBe('2026-11-03')
    /* dateIn 和 todayIn 同一条路径，只是显式传时刻 */
    expect(dateIn('Asia/Shanghai', at)).toBe('2026-11-04')
  })

  it('时区为 null 时按 UTC 处理', () => {
    expect(todayIn(null, new Date('2026-11-03T16:30:00Z'))).toBe('2026-11-03')
  })

  it('非法时区兜底成 UTC，不让一条脏数据把整次计算打成 500', () => {
    const at = new Date('2026-11-03T16:30:00Z')

    expect(todayIn('Not/AZone', at)).toBe('2026-11-03')
    expect(localNowIn('Not/AZone', at)).toBe('2026-11-03 16:30')
    /* toLocalIn 走带秒的分支，兜底同样不能抛 */
    expect(toLocalIn('Not/AZone', '2026-11-03 02:00:00')).toBe('2026-11-03 02:00:00')
  })

  it('夏令时开始日：跳过的 2 点不出现，日期不偏移', () => {
    /* 2026-03-08 07:00Z，纽约从 EST(-5) 跳到 EDT(-4)：02:00 → 03:00 */
    expect(localNowIn('America/New_York', new Date('2026-03-08T06:59:00Z'))).toBe(
      '2026-03-08 01:59',
    )
    expect(localNowIn('America/New_York', new Date('2026-03-08T07:00:00Z'))).toBe(
      '2026-03-08 03:00',
    )
    expect(dateIn('America/New_York', new Date('2026-03-08T07:00:00Z'))).toBe('2026-03-08')
  })

  it('夏令时结束日：回拨后的同一墙钟时间出现两次，日期仍只有一天', () => {
    /* 2026-11-01 06:00Z，纽约从 EDT(-4) 回到 EST(-5)：
       01:30 EDT 和 01:30 EST 的墙钟相同，UTC 差一小时 */
    expect(localNowIn('America/New_York', new Date('2026-11-01T05:30:00Z'))).toBe(
      '2026-11-01 01:30',
    )
    expect(localNowIn('America/New_York', new Date('2026-11-01T06:30:00Z'))).toBe(
      '2026-11-01 01:30',
    )
    expect(dateIn('America/New_York', new Date('2026-11-01T06:30:00Z'))).toBe('2026-11-01')
  })
})

describe('localNowIn', () => {
  it('午夜用 00:00 而不是 24:00，否则 local_now 会多出一天', () => {
    /* 上海 2026-11-04 00:00（UTC 前一天 16:00） */
    expect(localNowIn('Asia/Shanghai', new Date('2026-11-03T16:00:00Z'))).toBe('2026-11-04 00:00')
  })
})

describe('utcNowText / parseUtcText', () => {
  it('UTC 文本格式和库里 created_at 一致，精确到秒', () => {
    expect(utcNowText(new Date('2026-11-03T02:00:05.123Z'))).toBe('2026-11-03 02:00:05')
  })

  it('库里的 UTC 文本能解析回同一时刻', () => {
    const parsed = parseUtcText('2026-11-03 02:00:00')

    expect(parsed?.toISOString()).toBe('2026-11-03T02:00:00.000Z')
  })

  it('格式不对返回 null，交给调用方兜底', () => {
    expect(parseUtcText('不是时间')).toBeNull()
    expect(parseUtcText('')).toBeNull()
  })
})

describe('toLocalIn', () => {
  it('把库里的 UTC 文本转成项目时区，带秒', () => {
    expect(toLocalIn('Asia/Shanghai', '2026-11-03 16:30:00')).toBe('2026-11-04 00:30:00')
  })

  it('接受外部平台原样存的 ISO 8601（带 Z），不再重复拼 Z', () => {
    expect(toLocalIn('Asia/Shanghai', '2026-11-16T08:00:00.000Z')).toBe('2026-11-16 16:00:00')
  })

  it('接受带偏移的 ISO 8601', () => {
    expect(toLocalIn('Asia/Shanghai', '2026-11-16T08:00:00+08:00')).toBe('2026-11-16 08:00:00')
  })

  it('解析不了时原样返回，不让一条可疑时间把整次评估变成「不可用」', () => {
    expect(toLocalIn('Asia/Shanghai', 'not-a-time')).toBe('not-a-time')
  })
})

describe('daysUntil', () => {
  it('未来为正、今天为 0、逾期为负', () => {
    expect(daysUntil('2026-11-03', '2026-11-05')).toBe(2)
    expect(daysUntil('2026-11-03', '2026-11-03')).toBe(0)
    expect(daysUntil('2026-11-03', '2026-10-31')).toBe(-3)
  })

  it('跨月按真实天数算，不受月份长度影响', () => {
    expect(daysUntil('2026-11-28', '2026-12-02')).toBe(4)
  })

  it('到期日格式不对返回 null，调用方跳过这条', () => {
    expect(daysUntil('2026-11-03', '下周五')).toBeNull()
  })
})

describe('localDateStartUtc', () => {
  it('按项目时区把自然日零点换算成 UTC 文本', () => {
    expect(localDateStartUtc('Asia/Shanghai', '2026-12-01')).toBe('2026-11-30 16:00:00')
    expect(localDateStartUtc('America/New_York', '2026-12-01')).toBe('2026-12-01 05:00:00')
    expect(localDateStartUtc('UTC', '2026-12-01')).toBe('2026-12-01 00:00:00')
  })

  it('夏令时切换日按当天实际偏移换算', () => {
    /* 2026-03-08 纽约在 07:00Z 切到 EDT(-4)，当天零点仍是 EST(-5) */
    expect(localDateStartUtc('America/New_York', '2026-03-08')).toBe('2026-03-08 05:00:00')
    /* 2026-11-01 之后回到 EST(-5) */
    expect(localDateStartUtc('America/New_York', '2026-11-01')).toBe('2026-11-01 04:00:00')
  })

  it('非法日期或格式返回 null，时区非法兜底 UTC', () => {
    expect(localDateStartUtc('Asia/Shanghai', '2026-02-31')).toBeNull()
    expect(localDateStartUtc('Asia/Shanghai', '2026/12/01')).toBeNull()
    expect(localDateStartUtc('Not/AZone', '2026-12-01')).toBe('2026-12-01 00:00:00')
  })
})
