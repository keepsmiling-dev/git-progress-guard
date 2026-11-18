import { describe, expect, it } from 'vitest'
import { parseCommitLine, parseGitDate } from './commitLine'

/* 提交行同时要喂给 diffs.ts（拿 hash 做比对键）和 pack.ts（拿作者 / 时间
   发给模型）。这里把两种历史格式和脏数据都钉住：解析器一旦把「没采集过」
   写成空串，或者把旧 oneline 的第二段当成作者，上层就会出现
   「差异里 3 条提交、证据包里 2 条」这类对不上的问题。 */

describe('parseCommitLine', () => {
  it('解析 Tab 分隔的四段：hash、作者、提交时刻、标题', () => {
    const parsed = parseCommitLine(
      'a1b2c3d\tAlice\t2026-11-03 11:50:13 +0800\tfeat: 支持外部仓库',
    )

    expect(parsed).toEqual({
      hash: 'a1b2c3d',
      author: 'Alice',
      /* +0800 → UTC 03:50:13，和库里 created_at 同一种文本口径 */
      committedAtUtc: '2026-11-03 03:50:13',
      subject: 'feat: 支持外部仓库',
    })
  })

  it('兼容 2026-11-04 之前的 oneline 格式，作者和时间留 null', () => {
    expect(parseCommitLine('abc1234 fix: 老格式')).toEqual({
      hash: 'abc1234',
      author: null,
      committedAtUtc: null,
      subject: 'fix: 老格式',
    })
  })

  it('oneline 没有标题时 subject 是空串，不是整行', () => {
    expect(parseCommitLine('abc1234')).toEqual({
      hash: 'abc1234',
      author: null,
      committedAtUtc: null,
      subject: '',
    })
  })

  it('old oneline 的 hash 长度由 git 决定，按第一个空白切而不是写死 7 位', () => {
    expect(parseCommitLine('abcdef123456 提交')).toEqual({
      hash: 'abcdef123456',
      author: null,
      committedAtUtc: null,
      subject: '提交',
    })
  })

  it('字段不足四段时整体按 oneline 解析，不猜作者和时间', () => {
    /* 只采到三段可能是采集命令被改坏、或老版本落库的脏数据。
       不能把第二段当作者——那会把时间串塞进 author */
    expect(parseCommitLine('abc1234\tAlice\t2026-11-03 11:50:13 +0800')).toEqual({
      hash: 'abc1234',
      author: null,
      committedAtUtc: null,
      subject: 'Alice\t2026-11-03 11:50:13 +0800',
    })
  })

  it('空字符串返回空结构，不抛异常', () => {
    expect(parseCommitLine('')).toEqual({
      hash: '',
      author: null,
      committedAtUtc: null,
      subject: '',
    })
  })

  it('作者为空串时返回 null——「没采集到」和「作者叫空字符串」是两回事', () => {
    const parsed = parseCommitLine('abc1234\t\t2026-11-03 11:50:13 +0800\tmsg')

    expect(parsed.author).toBeNull()
    expect(parsed.committedAtUtc).toBe('2026-11-03 03:50:13')
  })

  it('时间格式无法解析时 committedAtUtc 为 null，不编一个时刻', () => {
    const parsed = parseCommitLine('abc1234\tAlice\tnot-a-date\tmsg')

    expect(parsed.author).toBe('Alice')
    expect(parsed.committedAtUtc).toBeNull()
  })

  it('标题里带 Tab 时整段保留，不把第 5 段当成新字段', () => {
    const parsed = parseCommitLine(
      'abc1234\tAlice\t2026-11-03 11:50:13 +0800\tfeat:\t分页\t与筛选',
    )

    expect(parsed.hash).toBe('abc1234')
    expect(parsed.subject).toBe('feat:\t分页\t与筛选')
  })
})

describe('parseGitDate', () => {
  it('解析 --date=iso 的「空格 + 无冒号偏移」', () => {
    expect(parseGitDate('2026-11-03 11:50:13 +0800')).toBe('2026-11-03 03:50:13')
  })

  it('解析 iso-strict 的「T + 带冒号偏移」，两种格式共用一套规则', () => {
    expect(parseGitDate('2026-11-03T11:50:13+08:00')).toBe('2026-11-03 03:50:13')
  })

  it('负偏移按「本地时间 − UTC」反向加回去', () => {
    /* -0500 表示本地比 UTC 慢 5 小时，UTC = 本地 + 5h */
    expect(parseGitDate('2026-11-03 07:00:00 -0500')).toBe('2026-11-03 12:00:00')
  })

  it('跨 UTC 日期边界时正确落到前一天', () => {
    expect(parseGitDate('2026-11-03 01:30:00 +0800')).toBe('2026-11-02 17:30:00')
  })

  it('首尾空白不影响解析', () => {
    expect(parseGitDate('  2026-11-03 11:50:13 +0800  ')).toBe('2026-11-03 03:50:13')
  })

  it('非法输入返回 null：缺偏移、缺秒、纯文本、空串', () => {
    expect(parseGitDate('2026-11-03 11:50:13')).toBeNull()
    expect(parseGitDate('2026-11-03 11:50 +0800')).toBeNull()
    expect(parseGitDate('yesterday')).toBeNull()
    expect(parseGitDate('')).toBeNull()
  })
})
