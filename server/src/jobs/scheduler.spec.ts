import { describe, expect, it } from 'vitest'
import { catchUpIntervalSeconds } from './scheduler'

/* 补跑间隔按 cron 频率区分（FR-05 / 验收场景 8）：
   日 / 工作日 24 小时、每周（周一）7 天、自定义表达式不自动补跑。
   这里只测纯函数，不启动 node-cron 定时任务 */
describe('catchUpIntervalSeconds', () => {
  const DAY = 24 * 60 * 60
  const WEEK = 7 * DAY

  it('每个工作日（1-5）按 24 小时判断', () => {
    expect(catchUpIntervalSeconds('0 9 * * 1-5')).toBe(DAY)
  })

  it('每天（*）按 24 小时判断', () => {
    expect(catchUpIntervalSeconds('30 14 * * *')).toBe(DAY)
  })

  it('每周（周一）按 7 天判断', () => {
    expect(catchUpIntervalSeconds('30 14 * * 1')).toBe(WEEK)
  })

  it('表达式为空时按默认工作日表达式处理', () => {
    expect(catchUpIntervalSeconds(null)).toBe(DAY)
    expect(catchUpIntervalSeconds('   ')).toBe(DAY)
  })

  it('自定义表达式不自动补跑', () => {
    expect(catchUpIntervalSeconds('*/5 * * * *')).toBeNull()
    expect(catchUpIntervalSeconds('0 9 1 * *')).toBeNull()
    expect(catchUpIntervalSeconds('0 9 * * 2')).toBeNull()
    expect(catchUpIntervalSeconds('0 9 * * 1,3,5')).toBeNull()
    expect(catchUpIntervalSeconds('0 9 * * 1-5,0')).toBeNull()
    expect(catchUpIntervalSeconds('0 9 * *')).toBeNull()
  })

  it('超出范围的小时 / 分钟不认作标准频率', () => {
    expect(catchUpIntervalSeconds('60 9 * * *')).toBeNull()
    expect(catchUpIntervalSeconds('0 24 * * *')).toBeNull()
  })

  it('带前导零的合法时间仍按标准频率处理', () => {
    expect(catchUpIntervalSeconds('09 09 * * *')).toBe(DAY)
  })
})
