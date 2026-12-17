import { beforeEach, describe, expect, it, vi } from 'vitest'

/* diffs.ts 在模块加载时就 prepare 了三条 SQL。这里用哑语句替换 ../db，
   按 SQL 内容分派，既能控制返回值，也能断言查询参数——
   不打开 server/data.db，更不往真实库里写任何东西。
   mock 路径必须是 '../db'，也不要给 vitest 换 root：mock 失效时
   查询会落到真实库上（2026-11-16 的事故）。 */
const mockState = vi.hoisted(() => ({
  snapshots: [] as Array<Record<string, unknown>>,
  completedTasks: [] as Array<{ id: number; title: string; completed_at: string }>,
  statusChanges: [] as Array<{
    task_id: number
    title: string | null
    old_status: string | null
    new_status: string | null
  }>,
  addedCount: 0,
  calls: [] as Array<{
    query: 'snapshots' | 'completed' | 'count' | 'statusChanges'
    args: unknown[]
  }>,
}))

vi.mock('../db', () => {
  const prepare = (sql: string) => {
    if (sql.includes('FROM snapshots')) {
      return {
        all: (projectId: number) => {
          mockState.calls.push({ query: 'snapshots', args: [projectId] })
          return mockState.snapshots
        },
      }
    }

    if (sql.includes('COUNT(*)')) {
      return {
        get: (...args: unknown[]) => {
          mockState.calls.push({ query: 'count', args })
          return { count: mockState.addedCount }
        },
      }
    }

    if (sql.includes('FROM audit_logs')) {
      return {
        all: (...args: unknown[]) => {
          mockState.calls.push({ query: 'statusChanges', args })
          return mockState.statusChanges
        },
      }
    }

    return {
      all: (...args: unknown[]) => {
        mockState.calls.push({ query: 'completed', args })
        return mockState.completedTasks
      },
    }
  }

  return { db: { prepare } }
})

import { computeSnapshotDiff, selectTasksCompletedBetween } from './diffs'

function makeSnapshot(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 1,
    project_id: 1,
    branch: 'main',
    head: 'abc1234',
    status: 'success',
    created_at: '2026-11-03 02:00:00',
    recent_commits: '[]',
    changed_files: '[]',
    ...overrides,
  }
}

beforeEach(() => {
  mockState.snapshots = []
  mockState.completedTasks = []
  mockState.statusChanges = []
  mockState.addedCount = 0
  mockState.calls = []
})

describe('computeSnapshotDiff', () => {
  it('没有成功快照时返回 no_records，而不是抛错', () => {
    const result = computeSnapshotDiff(1)

    expect(result).toMatchObject({
      status: 'no_records',
      current: null,
      previous: null,
      commits_added: [],
      changed_files_added: [],
      changed_files_removed: [],
      branch_changed: false,
      tasks_completed: [],
      task_status_changes: [],
      tasks_added_count: 0,
    })
    /* 没有快照就不该再查任务区间 */
    expect(mockState.calls).toEqual([{ query: 'snapshots', args: [1] }])
  })

  it('只有一条成功快照时返回 baseline，不计算任务变化', () => {
    const only = makeSnapshot({ id: 7 })
    mockState.snapshots = [only]

    const result = computeSnapshotDiff(1)

    expect(result.status).toBe('baseline')
    if (result.status !== 'baseline') return
    expect(result.current).toBe(only)
    expect(result.previous).toBeNull()
    expect(result.commits_added).toEqual([])
    expect(mockState.calls.map((call) => call.query)).toEqual(['snapshots'])
  })

  it('两条快照时按 hash 前缀比对提交，并给出文件与任务的区间变化', () => {
    mockState.snapshots = [
      makeSnapshot({
        id: 2,
        branch: 'feat/x',
        created_at: '2026-11-04 02:00:00',
        recent_commits: JSON.stringify([
          'aaaaaaa\tAlice\t2026-11-04 09:00:00 +0800\tfeat: 新功能',
          'bbbbbbb\tAlice\t2026-11-04 09:10:00 +0800\tfix: 修复',
          'cccccccc\tBob\t2026-11-04 09:20:00 +0800\tchore: 清理',
        ]),
        changed_files: JSON.stringify([' M src/a.ts', 'A  src/b.ts']),
      }),
      makeSnapshot({
        id: 1,
        branch: 'main',
        created_at: '2026-11-03 02:00:00',
        recent_commits: JSON.stringify([
          'aaaaaaa\tAlice\t2026-11-03 09:00:00 +0800\t旧标题',
          /* 旧快照是 oneline 格式：同一条提交仍然要认出来 */
          'bbbbbbb 旧提交',
        ]),
        changed_files: JSON.stringify([' M src/a.ts', ' M src/c.ts']),
      }),
    ]
    mockState.completedTasks = [
      { id: 16, title: 'Prompt 设计', completed_at: '2026-11-03 10:00:00' },
    ]
    mockState.addedCount = 2

    const result = computeSnapshotDiff(1)

    expect(result.status).toBe('diff')
    if (result.status !== 'diff') return

    /* aaaaaaa 两次都有、bbbbbbb 换了格式但 hash 前缀相同，只剩 cccccccc 是新增 */
    expect(result.commits_added).toEqual(['cccccccc\tBob\t2026-11-04 09:20:00 +0800\tchore: 清理'])
    expect(result.changed_files_added).toEqual(['A  src/b.ts'])
    expect(result.changed_files_removed).toEqual([' M src/c.ts'])
    expect(result.branch_changed).toBe(true)
    expect(result.tasks_completed).toEqual(mockState.completedTasks)
    expect(result.tasks_added_count).toBe(2)

    /* 区间是左开右闭，参数必须来自两条快照的 created_at（UTC 文本） */
    expect(mockState.calls).toEqual([
      { query: 'snapshots', args: [1] },
      { query: 'completed', args: [1, '2026-11-03 02:00:00', '2026-11-04 02:00:00'] },
      { query: 'count', args: [1, '2026-11-03 02:00:00', '2026-11-04 02:00:00'] },
      { query: 'statusChanges', args: [1, '2026-11-03 02:00:00', '2026-11-04 02:00:00'] },
    ])
  })

  it('返回全部任务状态变化，done 与已完成列表去重，删除任务标题回退 #id', () => {
    mockState.snapshots = [
      makeSnapshot({ id: 2, created_at: '2026-11-04 02:00:00' }),
      makeSnapshot({ id: 1, created_at: '2026-11-03 02:00:00' }),
    ]
    mockState.completedTasks = [
      { id: 16, title: 'Prompt 设计', completed_at: '2026-11-03 10:00:00' },
    ]
    mockState.statusChanges = [
      { task_id: 16, title: 'Prompt 设计', old_status: 'in_progress', new_status: 'done' },
      { task_id: 17, title: '接入模型', old_status: 'in_progress', new_status: 'blocked' },
      { task_id: 18, title: null, old_status: 'not_started', new_status: 'in_progress' },
    ]

    const result = computeSnapshotDiff(1)

    expect(result.status).toBe('diff')
    if (result.status !== 'diff') return
    expect(result.task_status_changes).toEqual([
      { task_id: 17, title: '接入模型', old_status: 'in_progress', new_status: 'blocked' },
      { task_id: 18, title: '#18', old_status: 'not_started', new_status: 'in_progress' },
    ])
    /* tasks_completed 语义不变，16 号任务仍由 completed 列表代表 */
    expect(result.tasks_completed).toEqual(mockState.completedTasks)
  })

  it('老库行的 recent_commits / changed_files 为 NULL 时按空数组处理', () => {
    mockState.snapshots = [
      makeSnapshot({
        id: 2,
        created_at: '2026-11-04 02:00:00',
        recent_commits: null,
        changed_files: null,
      }),
      makeSnapshot({
        id: 1,
        created_at: '2026-11-03 02:00:00',
        recent_commits: null,
        changed_files: null,
      }),
    ]

    const result = computeSnapshotDiff(1)

    expect(result.status).toBe('diff')
    if (result.status !== 'diff') return
    expect(result.commits_added).toEqual([])
    expect(result.changed_files_added).toEqual([])
    expect(result.changed_files_removed).toEqual([])
  })

  it('同一条提交的 hash 缩写变长时仍按前 7 位认成同一条', () => {
    mockState.snapshots = [
      makeSnapshot({
        id: 2,
        created_at: '2026-11-04 02:00:00',
        recent_commits: JSON.stringify(['abcdef123456\tAlice\t2026-11-04 09:00:00 +0800\tmsg']),
      }),
      makeSnapshot({
        id: 1,
        created_at: '2026-11-03 02:00:00',
        recent_commits: JSON.stringify(['abcdef1 旧提交']),
      }),
    ]

    const result = computeSnapshotDiff(1)

    expect(result.status).toBe('diff')
    if (result.status !== 'diff') return
    expect(result.commits_added).toEqual([])
  })
})

describe('selectTasksCompletedBetween', () => {
  it('任一端为 null（首次审查没有起点）时直接返回空数组，不查库', () => {
    expect(selectTasksCompletedBetween(1, null, '2026-11-04 00:00:00')).toEqual([])
    expect(selectTasksCompletedBetween(1, '2026-11-03 00:00:00', null)).toEqual([])
    expect(mockState.calls).toEqual([])
  })

  it('两端都有值时按左开右闭的区间查询，并原样返回完成记录', () => {
    mockState.completedTasks = [
      { id: 16, title: 'Prompt 设计', completed_at: '2026-11-03 10:00:00' },
    ]

    const result = selectTasksCompletedBetween(1, '2026-11-03 02:00:00', '2026-11-04 02:00:00')

    expect(result).toEqual(mockState.completedTasks)
    expect(mockState.calls).toEqual([
      { query: 'completed', args: [1, '2026-11-03 02:00:00', '2026-11-04 02:00:00'] },
    ])
  })
})
