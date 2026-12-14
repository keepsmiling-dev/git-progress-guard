import { beforeEach, describe, expect, it, vi } from 'vitest'

/* reminders.ts 在模块加载时就 prepare 一批 SQL，所以这里用内存库替换
   ../db，让测试跑的是真实 SQL。表结构只包含这些 SQL 实际读写的列——
   和建表语句的一致性由 db.spec.ts 负责，这里只测开关过滤行为。 */
vi.mock('../db', async () => {
  const { default: Database } = await import('better-sqlite3')
  const mem = new Database(':memory:')
  mem.exec(`
    CREATE TABLE projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      timezone TEXT,
      milestone_reminder_days INTEGER NOT NULL DEFAULT 7,
      task_stale_days INTEGER NOT NULL DEFAULT 5,
      review_failed_reminder_enabled INTEGER NOT NULL DEFAULT 1,
      reminder_milestone_deadline_enabled INTEGER NOT NULL DEFAULT 1,
      reminder_stale_task_enabled INTEGER NOT NULL DEFAULT 1,
      reminder_overdue_task_enabled INTEGER NOT NULL DEFAULT 1,
      reminder_many_changes_enabled INTEGER NOT NULL DEFAULT 1,
      reminder_ai_failed_enabled INTEGER NOT NULL DEFAULT 1,
      external_platform TEXT
    );

    CREATE TABLE milestones (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      due_date TEXT,
      status TEXT NOT NULL DEFAULT 'not_started'
    );

    CREATE TABLE tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'not_started',
      due_date TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL,
      status TEXT NOT NULL,
      changed_files TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE reviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL,
      snapshot_id INTEGER NOT NULL,
      ai_status TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE reminders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL,
      source_id TEXT,
      type TEXT NOT NULL,
      level TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      resolved_at TEXT,
      condition_active INTEGER NOT NULL DEFAULT 1
    )
  `)
  return { db: mem }
})

import { db } from '../db'
import { syncReminders } from './reminders'

const insertProjectStmt = db.prepare(`
  INSERT INTO projects (
    timezone, reminder_milestone_deadline_enabled, reminder_stale_task_enabled,
    reminder_overdue_task_enabled, reminder_many_changes_enabled,
    reminder_ai_failed_enabled
  ) VALUES (
    'UTC', @milestone, @stale, @overdue, @many, @ai
  )
`)

interface Switches {
  milestone?: number
  stale?: number
  overdue?: number
  many?: number
  ai?: number
}

function insertProject(switches: Switches = {}): number {
  const info = insertProjectStmt.run({
    milestone: switches.milestone ?? 1,
    stale: switches.stale ?? 1,
    overdue: switches.overdue ?? 1,
    many: switches.many ?? 1,
    ai: switches.ai ?? 1,
  })
  return Number(info.lastInsertRowid)
}

function setSwitch(projectId: number, column: string, value: number): void {
  db.prepare(`UPDATE projects SET ${column} = ? WHERE id = ?`).run(value, projectId)
}

/* 一条 10 天没更新的进行中任务：足够命中停滞规则 */
function insertStaleTask(projectId: number, dueDate: string | null = null): number {
  const info = db
    .prepare(
      `INSERT INTO tasks (project_id, title, status, due_date, updated_at)
       VALUES (?, '老任务', 'in_progress', ?, datetime('now', '-10 days'))`,
    )
    .run(projectId, dueDate)
  return Number(info.lastInsertRowid)
}

function insertSuccessSnapshot(projectId: number, changedFiles: string[]): number {
  const info = db
    .prepare("INSERT INTO snapshots (project_id, status, changed_files) VALUES (?, 'success', ?)")
    .run(projectId, JSON.stringify(changedFiles))
  return Number(info.lastInsertRowid)
}

function pendingTypes(projectId: number): string[] {
  return (
    db
      .prepare("SELECT type FROM reminders WHERE project_id = ? AND status = 'pending'")
      .all(projectId) as { type: string }[]
  ).map((row) => row.type)
}

beforeEach(() => {
  db.exec('DELETE FROM reminders; DELETE FROM reviews; DELETE FROM snapshots;')
  db.exec('DELETE FROM tasks; DELETE FROM milestones; DELETE FROM projects;')
})

describe('提醒规则单项开关', () => {
  it('关闭任务停滞开关后不生成 stale_task，重新打开后恢复', () => {
    const projectId = insertProject({ stale: 0 })
    insertStaleTask(projectId)

    syncReminders(projectId)
    expect(pendingTypes(projectId)).not.toContain('stale_task')

    setSwitch(projectId, 'reminder_stale_task_enabled', 1)
    syncReminders(projectId)
    expect(pendingTypes(projectId)).toContain('stale_task')
  })

  it('关闭开关后已有的 pending 行自动关闭', () => {
    const projectId = insertProject({ stale: 1 })
    insertStaleTask(projectId)

    syncReminders(projectId)
    expect(pendingTypes(projectId)).toContain('stale_task')

    setSwitch(projectId, 'reminder_stale_task_enabled', 0)
    syncReminders(projectId)

    const row = db
      .prepare(
        "SELECT status, condition_active FROM reminders WHERE project_id = ? AND type = 'stale_task'",
      )
      .get(projectId) as { status: string; condition_active: number }
    expect(row.status).toBe('resolved')
    expect(row.condition_active).toBe(0)
  })

  it('关闭停滞开关不影响任务逾期规则', () => {
    const projectId = insertProject({ stale: 0 })
    insertStaleTask(projectId, '2000-01-01')

    syncReminders(projectId)
    const types = pendingTypes(projectId)
    expect(types).toContain('overdue_task')
    expect(types).not.toContain('stale_task')
  })

  it('关闭未提交变更开关后，超过 10 处变更也不提醒', () => {
    const projectId = insertProject({ many: 0 })
    insertSuccessSnapshot(
      projectId,
      Array.from({ length: 11 }, (_, index) => `f${index}.ts`),
    )

    syncReminders(projectId)
    expect(pendingTypes(projectId)).not.toContain('many_uncommitted_changes')

    setSwitch(projectId, 'reminder_many_changes_enabled', 1)
    syncReminders(projectId)
    expect(pendingTypes(projectId)).toContain('many_uncommitted_changes')
  })

  it('关闭 AI 评估开关后不生成 ai_evaluation_failed', () => {
    const projectId = insertProject({ ai: 0 })
    const snapshotId = insertSuccessSnapshot(projectId, [])
    db.prepare(
      "INSERT INTO reviews (project_id, snapshot_id, ai_status) VALUES (?, ?, '评估不可用')",
    ).run(projectId, snapshotId)

    syncReminders(projectId)
    expect(pendingTypes(projectId)).not.toContain('ai_evaluation_failed')

    setSwitch(projectId, 'reminder_ai_failed_enabled', 1)
    syncReminders(projectId)
    expect(pendingTypes(projectId)).toContain('ai_evaluation_failed')
  })

  it('关闭里程碑开关后临期 / 逾期都不生成', () => {
    const projectId = insertProject({ milestone: 0 })
    db.prepare(
      "INSERT INTO milestones (project_id, title, due_date, status) VALUES (?, '里程碑', '2000-01-01', 'in_progress')",
    ).run(projectId)

    syncReminders(projectId)
    const types = pendingTypes(projectId)
    expect(types).not.toContain('overdue_milestone')
    expect(types).not.toContain('milestone_due_soon')

    setSwitch(projectId, 'reminder_milestone_deadline_enabled', 1)
    syncReminders(projectId)
    expect(pendingTypes(projectId)).toContain('overdue_milestone')
  })
})

/* ---------- 严重度升高（FR-07，2026-12-14） ---------- */

/* 项目时区是 UTC（见 insertProject），按 UTC 日期算相对今天的天数 */
function utcDay(offsetDays: number): string {
  const day = new Date()
  day.setUTCDate(day.getUTCDate() + offsetDays)
  return day.toISOString().slice(0, 10)
}

function insertMilestone(projectId: number, dueDate: string): number {
  const info = db
    .prepare(
      "INSERT INTO milestones (project_id, title, due_date, status) VALUES (?, '里程碑', ?, 'in_progress')",
    )
    .run(projectId, dueDate)
  return Number(info.lastInsertRowid)
}

/* 模拟用户点「标记已处理」：把当前 pending 全部转成已处理 */
function resolvePending(projectId: number): void {
  db.prepare(
    "UPDATE reminders SET status = 'resolved', resolved_at = datetime('now') WHERE project_id = ? AND status = 'pending'",
  ).run(projectId)
}

function pendingRows(projectId: number): { type: string; level: string }[] {
  return db
    .prepare(
      "SELECT type, level FROM reminders WHERE project_id = ? AND status = 'pending' ORDER BY id",
    )
    .all(projectId) as { type: string; level: string }[]
}

describe('严重度升高后重新提醒', () => {
  it('里程碑从临期处理掉后变成逾期，会重新生成 pending', () => {
    const projectId = insertProject()
    const milestoneId = insertMilestone(projectId, utcDay(3))

    syncReminders(projectId)
    expect(pendingRows(projectId)).toEqual([
      { type: 'milestone_due_soon', level: 'warning' },
    ])

    resolvePending(projectId)
    expect(pendingRows(projectId)).toEqual([])

    /* 用户处理完临期提醒后，日期越过到期日 */
    db.prepare('UPDATE milestones SET due_date = ? WHERE id = ?').run(utcDay(-3), milestoneId)
    syncReminders(projectId)

    /* warning → danger 属于升级，要重新提醒 */
    expect(pendingRows(projectId)).toEqual([{ type: 'overdue_milestone', level: 'danger' }])
  })

  it('严重度没变时，处理过的提醒不再出现', () => {
    const projectId = insertProject()
    insertMilestone(projectId, utcDay(3))

    syncReminders(projectId)
    resolvePending(projectId)
    syncReminders(projectId)

    expect(pendingRows(projectId)).toEqual([])
  })

  it('严重度降低（danger → warning）不算升级，不重新提醒', () => {
    const projectId = insertProject()
    const milestoneId = insertMilestone(projectId, utcDay(-3))

    syncReminders(projectId)
    resolvePending(projectId)
    /* 目标日期被往后改，风险从逾期降成临期 */
    db.prepare('UPDATE milestones SET due_date = ? WHERE id = ?').run(utcDay(3), milestoneId)
    syncReminders(projectId)

    expect(pendingRows(projectId)).toEqual([])
  })

  it('条件解除后复发，仍会生成新的 pending', () => {
    const projectId = insertProject()
    const milestoneId = insertMilestone(projectId, utcDay(3))

    syncReminders(projectId)
    resolvePending(projectId)

    /* 条件解除：里程碑完成 */
    db.prepare("UPDATE milestones SET status = 'done' WHERE id = ?").run(milestoneId)
    syncReminders(projectId)

    /* 又改回进行中，条件复发 */
    db.prepare("UPDATE milestones SET status = 'in_progress' WHERE id = ?").run(milestoneId)
    syncReminders(projectId)

    expect(pendingRows(projectId)).toEqual([
      { type: 'milestone_due_soon', level: 'warning' },
    ])
  })
})
