import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/* pack.ts 在模块加载时 prepare 一批 SQL。这里只测纯筛选函数
   selectFocusTasks，不碰数据库，所以把 ../db 换成一个哑语句：
   prepare 能返回对象即可，任何查询都不会被真正执行。 */
vi.mock('../db', () => {
  const statement = {
    all: () => [],
    get: () => undefined,
    run: () => ({ changes: 0, lastInsertRowid: 0 }),
  }
  return { db: { prepare: () => statement } }
})

import { deriveDataScope, filterReminders, selectFocusTasks } from './pack'
import type { EvidencePack, ReminderEvidence } from './types'

type FocusTask = Parameters<typeof selectFocusTasks>[0][number]

/* 只填漏斗会用到的字段；其余按 TaskRow 的形状补默认值 */
function makeTask(overrides: Partial<FocusTask> & { id: number }): FocusTask {
  return {
    milestone_id: null,
    title: `任务 ${overrides.id}`,
    status: 'not_started',
    weight: 1,
    due_date: null,
    done_criteria: null,
    assignee: null,
    updated_at: '2026-11-05 00:00:00',
    days_left: null,
    ...overrides,
  }
}

describe('selectFocusTasks', () => {
  beforeEach(() => {
    // 漏斗砍掉任务时会打日志，测试里不需要
    vi.spyOn(console, 'log').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('第一层精准：逾期 / 受阻 / 进行中 / 7 天内未开始进，已完成和远期未开始不进', () => {
    const picked = selectFocusTasks(
      [
        makeTask({ id: 1, status: 'in_progress', days_left: -2, due_date: '2026-11-03' }),
        makeTask({ id: 2, status: 'blocked' }),
        makeTask({ id: 3, status: 'in_progress', days_left: 3, due_date: '2026-11-08' }),
        makeTask({ id: 4, status: 'not_started', days_left: 5, due_date: '2026-11-10' }),
        makeTask({ id: 5, status: 'not_started', days_left: 30, due_date: '2026-12-05' }),
        makeTask({ id: 6, status: 'done', days_left: null, due_date: '2026-10-01' }),
      ],
      1,
    )

    // 逾期和受阻必发；进行中按到期日排；7 天内未开始填空
    expect(picked.map((task) => task.id)).toEqual([1, 2, 3, 4])
  })

  it('同一任务同时逾期且受阻时只出现一次，排在高优先级位置', () => {
    const picked = selectFocusTasks(
      [
        makeTask({ id: 1, status: 'blocked', days_left: -1, due_date: '2026-11-04' }),
        makeTask({ id: 2, status: 'in_progress', days_left: 2, due_date: '2026-11-07' }),
      ],
      1,
    )

    expect(picked.map((task) => task.id)).toEqual([1, 2])
  })

  it('第一层不足 3 条时用最近到期的未开始任务兜底，没有 due_date 的不补', () => {
    const picked = selectFocusTasks(
      [
        makeTask({ id: 1, status: 'in_progress', days_left: 2, due_date: '2026-11-07' }),
        makeTask({ id: 2, status: 'not_started', days_left: 20, due_date: '2026-11-25' }),
        makeTask({ id: 3, status: 'not_started', days_left: 10, due_date: '2026-11-15' }),
        makeTask({ id: 4, status: 'not_started', days_left: null, due_date: null }),
        makeTask({ id: 5, status: 'done', days_left: null }),
      ],
      1,
    )

    // 第一层只有 1 条（< 3），兜底按 due_date 从早到晚补：3 → 2
    expect(picked.map((task) => task.id)).toEqual([1, 3, 2])
    // 没有到期日的那条不补：没有期限谈不上「最近到期」
    expect(picked.map((task) => task.id)).not.toContain(4)
  })

  it('兜底最多补到 5 条', () => {
    const picked = selectFocusTasks(
      [
        makeTask({ id: 1, status: 'in_progress', days_left: 2, due_date: '2026-11-07' }),
        ...Array.from({ length: 8 }, (_, index) =>
          makeTask({
            id: index + 2,
            status: 'not_started',
            days_left: 20 + index,
            due_date: `2026-12-${String(index + 1).padStart(2, '0')}`,
          }),
        ),
      ],
      1,
    )

    expect(picked).toHaveLength(5)
  })
})

/* FR-10：数据范围只从包里真实存在的区块推，不能把 null 读成空计划 / 空 Git */
function makeScopePack(overrides: Partial<EvidencePack> = {}): EvidencePack {
  return {
    plan_snapshot: null,
    git_evidence: null,
    external_evidence: null,
    ...overrides,
  } as unknown as EvidencePack
}

function makeReminder(type: ReminderEvidence['type'], sourceId = 'task:1'): ReminderEvidence {
  return {
    source_id: sourceId as ReminderEvidence['source_id'],
    type,
    level: 'warning',
    title: '提醒',
    message: '说明',
  }
}

describe('deriveDataScope（FR-10）', () => {
  it('计划与 Git 都未分享时返回空数组', () => {
    expect(deriveDataScope(makeScopePack())).toEqual([])
  })

  it('外部平台 PR 归入 git_meta，而不是 remote_status', () => {
    const pack = makeScopePack({
      external_evidence: {
        platform: 'github',
        repo: 'owner/repo',
        fetched_at: '2026-12-07 10:00:00',
        pull_requests: [],
      } as unknown as EvidencePack['external_evidence'],
    })

    expect(deriveDataScope(pack)).toEqual(['git_meta'])
  })
})

describe('filterReminders（FR-10）', () => {
  const reminders = [
    makeReminder('stale_task'),
    makeReminder('git_collection_failed', 'snapshot:1'),
    makeReminder('ai_evaluation_failed', 'snapshot:1'),
  ]

  it('关闭计划时去掉计划类提醒，保留 Git 与 AI 提醒', () => {
    expect(filterReminders(reminders, false, true).map((item) => item.type)).toEqual([
      'git_collection_failed',
      'ai_evaluation_failed',
    ])
  })

  it('关闭 Git 时去掉 Git 类提醒，保留计划与 AI 提醒', () => {
    expect(filterReminders(reminders, true, false).map((item) => item.type)).toEqual([
      'stale_task',
      'ai_evaluation_failed',
    ])
  })
})
