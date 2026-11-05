import { beforeEach, describe, expect, it, vi } from 'vitest'

/* stats.ts 在模块加载时就 db.prepare 一条聚合 SQL（原子取分子分母）。
   这里用一个内存库替换 ../db，让测试跑的是**真实的 SQL**：
   done 进分子、cancelled 从分子分母同时排掉这些规则写在 CASE 里，
   换成手写常量再断言，测的就只是测试自己了。 */
vi.mock('../db', async () => {
  const { default: Database } = await import('better-sqlite3')
  const mem = new Database(':memory:')
  mem.exec(`
    CREATE TABLE tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL,
      status TEXT NOT NULL,
      weight REAL NOT NULL DEFAULT 1
    )
  `)
  return { db: mem }
})

import { db } from '../db'
import { calcCompletionRate } from './stats'

const insertTask = db.prepare(
  'INSERT INTO tasks (project_id, status, weight) VALUES (?, ?, ?)'
)

function seed(projectId: number, tasks: Array<[string, number]>): void {
  for (const [status, weight] of tasks) {
    insertTask.run(projectId, status, weight)
  }
}

describe('calcCompletionRate', () => {
  beforeEach(() => {
    db.exec('DELETE FROM tasks')
  })

  it('按权重算完成率，取消的任务不进分母也不进分子', () => {
    seed(1, [
      ['done', 3],
      ['done', 1],
      ['in_progress', 2],
      ['cancelled', 100],
    ])

    // 4 / (3 + 1 + 2) = 66.67% → 67
    expect(calcCompletionRate(1)).toBe(67)
  })

  it('无权重任务按等权 1 计算', () => {
    seed(1, [
      ['done', 1],
      ['not_started', 1],
      ['blocked', 1],
      ['cancelled', 1],
    ])

    // 1 / 3 = 33.33% → 33
    expect(calcCompletionRate(1)).toBe(33)
  })

  it('没有任务时返回 0，不做除法', () => {
    expect(calcCompletionRate(1)).toBe(0)
  })

  it('任务全被取消时分母为 0，返回 0', () => {
    seed(1, [
      ['cancelled', 5],
      ['cancelled', 2],
    ])

    expect(calcCompletionRate(1)).toBe(0)
  })

  it('没有已完成任务时返回 0', () => {
    seed(1, [
      ['in_progress', 4],
      ['not_started', 6],
    ])

    expect(calcCompletionRate(1)).toBe(0)
  })

  it('只统计传入项目自己的任务', () => {
    seed(1, [
      ['done', 1],
      ['not_started', 1],
    ])
    seed(2, [
      ['done', 9],
      ['not_started', 1],
    ])

    expect(calcCompletionRate(1)).toBe(50)
    expect(calcCompletionRate(2)).toBe(90)
  })
})
