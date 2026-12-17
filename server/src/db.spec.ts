import Database from 'better-sqlite3'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { db as singletonDb, getDb, initDb } from './db'

/* 这里测的是 db.ts 自己的初始化 / 迁移 / 约束，不是业务函数。
   连接一律显式用 ':memory:'；唯一一个文件库用例把临时目录建在系统
   tmp 下，用完立刻删，绝不按默认路径建库。项目里因此不会留下任何
   .db / .db-wal / .db-shm。 */
const connections: Database.Database[] = []

function freshDb(): Database.Database {
  const instance = initDb(':memory:')
  connections.push(instance)
  return instance
}

function track(instance: Database.Database): Database.Database {
  connections.push(instance)
  return instance
}

afterEach(() => {
  for (const instance of connections) {
    if (instance.open) instance.close()
  }
  connections.length = 0
})

function tableNames(instance: Database.Database): string[] {
  return (
    instance.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as {
      name: string
    }[]
  ).map((row) => row.name)
}

function indexNames(instance: Database.Database): string[] {
  return (
    instance.prepare("SELECT name FROM sqlite_master WHERE type = 'index' ORDER BY name").all() as {
      name: string
    }[]
  ).map((row) => row.name)
}

function columnNames(instance: Database.Database, table: string): string[] {
  return (instance.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map(
    (row) => row.name,
  )
}

function countRows(instance: Database.Database, table: string): number {
  return (instance.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get() as { count: number })
    .count
}

function insertProject(instance: Database.Database, name: string, repoPath: string): number {
  const result = instance
    .prepare('INSERT INTO projects (name, repo_path) VALUES (?, ?)')
    .run(name, repoPath)
  return Number(result.lastInsertRowid)
}

describe('全新初始化', () => {
  it('建出全部核心表', () => {
    const fresh = freshDb()

    expect(tableNames(fresh)).toEqual(
      expect.arrayContaining([
        'projects',
        'milestones',
        'tasks',
        'snapshots',
        'reviews',
        'prompt_versions',
        'corrections',
        'reminders',
        'project_integrations',
        'platform_credentials',
        'user_profile',
        'audit_logs',
      ]),
    )
  })

  it('user_profile 只有一行默认数据，重复初始化不覆盖已改姓名', () => {
    const fresh = freshDb()

    expect(fresh.prepare('SELECT id, name FROM user_profile').all()).toEqual([
      { id: 1, name: '林远' },
    ])

    /* 模拟用户改过姓名后再次启动：INSERT OR IGNORE 不能把他改回去 */
    fresh.prepare("UPDATE user_profile SET name = '张三' WHERE id = 1").run()
    initDb(fresh)

    const row = fresh.prepare('SELECT name FROM user_profile WHERE id = 1').get() as {
      name: string
    }
    expect(row.name).toBe('张三')
  })

  it('建出提醒与集成配置的索引', () => {
    const fresh = freshDb()

    expect(indexNames(fresh)).toEqual(
      expect.arrayContaining([
        'idx_reminders_pending_unique',
        'idx_reminders_list',
        'idx_reminders_resolved',
        'idx_project_integrations_project',
        'idx_audit_logs_entity',
      ]),
    )
  })

  it('运行时开启外键约束', () => {
    const fresh = freshDb()

    expect(fresh.pragma('foreign_keys', { simple: true })).toBe(1)
  })

  it('projects 的默认值符合约定', () => {
    const fresh = freshDb()
    const id = insertProject(fresh, '默认值项目', '/tmp/default-values')

    const row = fresh.prepare('SELECT * FROM projects WHERE id = ?').get(id) as {
      branch: string
      timezone: string
      enabled: number
      auto_review_enabled: number
      cron_expression: string
      last_scheduled_at: string | null
      catch_up_enabled: number
      milestone_reminder_days: number
      task_stale_days: number
      review_failed_reminder_enabled: number
      reminder_milestone_deadline_enabled: number
      reminder_stale_task_enabled: number
      reminder_overdue_task_enabled: number
      reminder_many_changes_enabled: number
      reminder_ai_failed_enabled: number
      external_platform: string | null
      repo_owner: string | null
      repo_name: string | null
      created_at: string
      updated_at: string
    }

    expect(row.branch).toBe('main')
    expect(row.timezone).toBe('Asia/Shanghai')
    expect(row.enabled).toBe(1)
    expect(row.auto_review_enabled).toBe(0)
    expect(row.cron_expression).toBe('0 9 * * 1-5')
    expect(row.last_scheduled_at).toBeNull()
    expect(row.catch_up_enabled).toBe(1)
    expect(row.milestone_reminder_days).toBe(7)
    expect(row.task_stale_days).toBe(5)
    expect(row.review_failed_reminder_enabled).toBe(1)
    /* 提醒规则单项开关默认全开，升级不改变现有行为 */
    expect(row.reminder_milestone_deadline_enabled).toBe(1)
    expect(row.reminder_stale_task_enabled).toBe(1)
    expect(row.reminder_overdue_task_enabled).toBe(1)
    expect(row.reminder_many_changes_enabled).toBe(1)
    expect(row.reminder_ai_failed_enabled).toBe(1)
    expect(row.external_platform).toBeNull()
    expect(row.repo_owner).toBeNull()
    expect(row.repo_name).toBeNull()
  })

  it('时间默认值写的是 UTC 的 datetime(“now”) 字符串', () => {
    const fresh = freshDb()
    const id = insertProject(fresh, '时间项目', '/tmp/time-defaults')

    const row = fresh
      .prepare('SELECT created_at, updated_at FROM projects WHERE id = ?')
      .get(id) as {
      created_at: string
      updated_at: string
    }

    // SQLite datetime('now') 的固定格式：YYYY-MM-DD HH:MM:SS，无时区后缀
    expect(row.created_at).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
    expect(row.updated_at).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)

    /* datetime('now') 本来就是 UTC；julianday 按同一条时间线解析。
       差值必须接近 0 秒。若哪天误写成 localtime，这里会差出时区偏移 */
    const drift = fresh
      .prepare("SELECT abs(julianday('now') - julianday(?)) * 86400 AS seconds")
      .get(row.created_at) as { seconds: number }
    expect(drift.seconds).toBeLessThan(60)
  })

  it('tasks 的默认状态、权重和完成时间', () => {
    const fresh = freshDb()
    const projectId = insertProject(fresh, '任务默认值', '/tmp/task-defaults')
    const result = fresh
      .prepare('INSERT INTO tasks (project_id, title) VALUES (?, ?)')
      .run(projectId, '默认任务')
    const taskId = Number(result.lastInsertRowid)

    const task = fresh.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId) as {
      status: string
      weight: number
      completed_at: string | null
      completed_by: string | null
      completion_source: string | null
    }

    expect(task.status).toBe('not_started')
    expect(task.weight).toBe(1)
    expect(task.completed_at).toBeNull()
    expect(task.completed_by).toBeNull()
    expect(task.completion_source).toBeNull()
  })

  it('对同一条连接重复初始化不报错、不重复建表', () => {
    const fresh = freshDb()
    const before = tableNames(fresh)

    expect(() => initDb(fresh)).not.toThrow()
    expect(tableNames(fresh)).toEqual(before)
  })

  it('按文件路径建库时自动创建父目录，重开连接后数据还在', () => {
    /* 临时目录放在系统 tmp 下，不落在仓库里；finally 里连库文件带目录一起删，
       跑完项目里不会多出 .db / -wal / -shm */
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gpg-db-spec-'))
    const file = path.join(dir, 'nested', 'data.db')
    let first: Database.Database | undefined
    let second: Database.Database | undefined

    try {
      first = initDb(file)
      const id = insertProject(first, '文件库项目', '/tmp/file-backed')
      first.close()

      second = initDb(file)
      const row = second.prepare('SELECT name FROM projects WHERE id = ?').get(id) as {
        name: string
      }
      expect(row.name).toBe('文件库项目')
    } finally {
      if (first?.open) first.close()
      if (second?.open) second.close()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})

/* 老库结构：这些 CREATE TABLE 故意停在缺列的历史版本。
   只在测试里用，模拟 M1 / M2 早期落下来的库文件。 */
function createLegacySchema(instance: Database.Database): void {
  instance.exec(`
    CREATE TABLE projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      repo_path TEXT NOT NULL UNIQUE,
      branch TEXT DEFAULT 'main',
      timezone TEXT DEFAULT 'Asia/Shanghai',
      description TEXT,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE milestones (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      due_date TEXT,
      status TEXT NOT NULL DEFAULT 'not_started',
      done_criteria TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
    );

    CREATE TABLE tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL,
      milestone_id INTEGER,
      title TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'not_started',
      weight REAL NOT NULL DEFAULT 1,
      due_date TEXT,
      done_criteria TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
      FOREIGN KEY (milestone_id) REFERENCES milestones(id) ON DELETE SET NULL
    );

    CREATE TABLE snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL,
      status TEXT NOT NULL,
      branch TEXT,
      head TEXT,
      recent_commits TEXT,
      changed_files TEXT,
      untracked_count INTEGER,
      error_message TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
    );

    CREATE TABLE reviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL,
      snapshot_id INTEGER NOT NULL,
      plan_snapshot TEXT NOT NULL,
      plan_version TEXT,
      ai_status TEXT,
      summary TEXT,
      evidence TEXT,
      risks TEXT,
      next_actions TEXT,
      confidence TEXT,
      model_id TEXT,
      rule_version TEXT,
      data_scope TEXT,
      error_message TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
      FOREIGN KEY (snapshot_id) REFERENCES snapshots(id) ON DELETE CASCADE
    );

    CREATE TABLE corrections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL,
      task_id INTEGER,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE SET NULL
    );
  `)
}

describe('projects.repo_path 数据迁移', () => {
  it('本地路径批量规范化、外部项目转完整仓库链接，脏数据保持原值且幂等', () => {
    const fresh = freshDb()
    const dir = path.resolve(os.tmpdir(), 'gpg-db-path-migration')
    const forwardDirty = `${dir.replace(/\\/g, '/')}//`

    const localId = insertProject(fresh, '本地项目', forwardDirty)
    const dirtyLocalId = insertProject(fresh, '脏路径项目', 'C:relative-repo')
    const externalId = insertProject(fresh, '外部项目', 'Owner/Repo')
    fresh
      .prepare(
        "UPDATE projects SET external_platform = 'github', repo_owner = 'Owner', repo_name = 'Repo' WHERE id = ?",
      )
      .run(externalId)

    const conflictDirtyId = insertProject(fresh, '冲突路径项目', `${dir.replace(/\\/g, '/')}//dup`)
    insertProject(fresh, '标准路径项目', path.resolve(dir, 'dup'))

    initDb(fresh)

    const read = (id: number): string =>
      (
        fresh.prepare('SELECT repo_path FROM projects WHERE id = ?').get(id) as {
          repo_path: string
        }
      ).repo_path

    expect(read(localId)).toBe(dir)
    expect(read(externalId)).toBe('https://github.com/Owner/Repo')
    expect(read(dirtyLocalId)).toBe('C:relative-repo')
    expect(read(conflictDirtyId)).toBe(`${dir.replace(/\\/g, '/')}//dup`)

    // 再跑一次初始化不产生变化（幂等）
    initDb(fresh)
    expect(read(localId)).toBe(dir)
    expect(read(externalId)).toBe('https://github.com/Owner/Repo')
    expect(read(dirtyLocalId)).toBe('C:relative-repo')
  })
})

describe('老库迁移', () => {
  it('补齐缺列、保留老数据，且只补一次', () => {
    /* ':memory:' 每条连接都是独立数据库，所以老结构必须先建在
       和 initDb 同一条连接上：把连接本身传进去，而不是再传 ':memory:' */
    const legacy = track(new Database(':memory:'))
    createLegacySchema(legacy)

    const projectId = insertProject(legacy, '老项目', '/tmp/legacy-repo')
    legacy
      .prepare("INSERT INTO tasks (project_id, title, status) VALUES (?, '老任务', 'done')")
      .run(projectId)

    const migrated = initDb(legacy)
    expect(migrated).toBe(legacy)

    expect(columnNames(migrated, 'projects')).toEqual(
      expect.arrayContaining([
        'auto_review_enabled',
        'cron_expression',
        'last_scheduled_at',
        'milestone_reminder_days',
        'task_stale_days',
        'review_failed_reminder_enabled',
        'reminder_milestone_deadline_enabled',
        'reminder_stale_task_enabled',
        'reminder_overdue_task_enabled',
        'reminder_many_changes_enabled',
        'reminder_ai_failed_enabled',
        'external_platform',
        'repo_owner',
        'repo_name',
      ]),
    )
    expect(columnNames(migrated, 'milestones')).toEqual(
      expect.arrayContaining(['completed_at', 'completed_by', 'completion_source']),
    )
    expect(columnNames(migrated, 'tasks')).toEqual(
      expect.arrayContaining(['assignee', 'completed_at', 'completed_by', 'completion_source']),
    )
    expect(columnNames(migrated, 'snapshots')).toEqual(
      expect.arrayContaining(['completion_rate', 'changed_files_stats', 'external_data']),
    )
    expect(columnNames(migrated, 'reviews')).toEqual(
      expect.arrayContaining([
        'title',
        'concise_evidence',
        'summary_advice',
        'action_items',
        'parent_review_id',
        'trigger_type',
      ]),
    )
    expect(columnNames(migrated, 'corrections')).toEqual(
      expect.arrayContaining(['review_id', 'status']),
    )

    // 老数据仍在，新加的可空列读出来是 NULL
    const project = migrated.prepare('SELECT * FROM projects WHERE id = ?').get(projectId) as {
      name: string
      auto_review_enabled: number
      cron_expression: string
      external_platform: string | null
      repo_owner: string | null
      repo_name: string | null
    }
    expect(project.name).toBe('老项目')
    expect(project.auto_review_enabled).toBe(0)
    expect(project.cron_expression).toBe('0 9 * * 1-5')
    expect(project.external_platform).toBeNull()
    expect(project.repo_owner).toBeNull()
    expect(project.repo_name).toBeNull()

    const task = migrated.prepare('SELECT * FROM tasks WHERE project_id = ?').get(projectId) as {
      title: string
      status: string
      assignee: string | null
      completed_at: string | null
      completed_by: string | null
      completion_source: string | null
    }
    expect(task.title).toBe('老任务')
    expect(task.status).toBe('done')
    expect(task.assignee).toBeNull()
    expect(task.completed_at).toBeNull()
    expect(task.completed_by).toBeNull()
    expect(task.completion_source).toBeNull()

    // 外部传入的连接同样被开启外键
    expect(migrated.pragma('foreign_keys', { simple: true })).toBe(1)

    // 再跑一遍迁移不应重复加列，也不应改动数据
    expect(() => initDb(migrated)).not.toThrow()
    for (const table of [
      'projects',
      'milestones',
      'tasks',
      'snapshots',
      'reviews',
      'corrections',
    ]) {
      const columns = columnNames(migrated, table)
      expect(columns.length).toBe(new Set(columns).size)
    }
    expect(countRows(migrated, 'projects')).toBe(1)
    expect(countRows(migrated, 'tasks')).toBe(1)
  })

  it('把 resolved_reminders 的历史行搬进 reminders 后删除旧表', () => {
    const legacy = track(new Database(':memory:'))
    createLegacySchema(legacy)
    insertProject(legacy, '老提醒项目', '/tmp/legacy-reminders')
    legacy.exec(`
      CREATE TABLE resolved_reminders (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id INTEGER NOT NULL,
        source_id TEXT,
        type TEXT NOT NULL,
        level TEXT NOT NULL,
        title TEXT NOT NULL,
        message TEXT,
        resolved_at TEXT NOT NULL
      );
      INSERT INTO resolved_reminders (project_id, source_id, type, level, title, message, resolved_at)
      VALUES (1, 'task:9', 'stale_task', 'warning', '旧提醒', '旧消息', '2026-01-01 00:00:00');
    `)

    initDb(legacy)

    expect(tableNames(legacy)).not.toContain('resolved_reminders')
    const reminder = legacy.prepare('SELECT * FROM reminders WHERE project_id = ?').get(1) as {
      source_id: string
      type: string
      level: string
      title: string
      message: string
      status: string
      created_at: string
      resolved_at: string
      condition_active: number
    }

    expect(reminder.source_id).toBe('task:9')
    expect(reminder.type).toBe('stale_task')
    expect(reminder.level).toBe('warning')
    expect(reminder.title).toBe('旧提醒')
    expect(reminder.message).toBe('旧消息')
    expect(reminder.status).toBe('resolved')
    expect(reminder.created_at).toBe('2026-01-01 00:00:00')
    expect(reminder.resolved_at).toBe('2026-01-01 00:00:00')
    expect(reminder.condition_active).toBe(1)
  })
})

describe('数据库约束', () => {
  it('外键：插入不存在的 project_id 会被拒绝', () => {
    const fresh = freshDb()

    expect(() =>
      fresh.prepare('INSERT INTO tasks (project_id, title) VALUES (?, ?)').run(99999, '孤儿任务'),
    ).toThrow(/FOREIGN KEY constraint failed/)
  })

  it('级联删除：删项目时关联的任务和里程碑一起删掉', () => {
    const fresh = freshDb()
    const projectId = insertProject(fresh, '级联项目', '/tmp/cascade')
    const milestoneResult = fresh
      .prepare('INSERT INTO milestones (project_id, title) VALUES (?, ?)')
      .run(projectId, '里程碑')
    const milestoneId = Number(milestoneResult.lastInsertRowid)

    fresh
      .prepare('INSERT INTO tasks (project_id, milestone_id, title) VALUES (?, ?, ?)')
      .run(projectId, milestoneId, '任务')
    fresh.prepare("INSERT INTO snapshots (project_id, status) VALUES (?, 'success')").run(projectId)

    fresh.prepare('DELETE FROM projects WHERE id = ?').run(projectId)

    expect(countRows(fresh, 'projects')).toBe(0)
    expect(countRows(fresh, 'milestones')).toBe(0)
    expect(countRows(fresh, 'tasks')).toBe(0)
    expect(countRows(fresh, 'snapshots')).toBe(0)
  })

  it('修改记录：任务被单独删除时保留，删项目时级联删除', () => {
    const fresh = freshDb()
    const projectId = insertProject(fresh, '审计项目', '/tmp/audit-cascade')
    const taskResult = fresh
      .prepare('INSERT INTO tasks (project_id, title) VALUES (?, ?)')
      .run(projectId, '被审计的任务')
    const taskId = Number(taskResult.lastInsertRowid)

    fresh
      .prepare(
        `INSERT INTO audit_logs (project_id, entity_type, entity_id, field_changed, old_value, new_value)
         VALUES (?, 'task', ?, 'status', 'not_started', 'in_progress')`,
      )
      .run(projectId, taskId)

    /* 实体不建外键：任务删了，它曾经怎么变过的记录仍然是历史 */
    fresh.prepare('DELETE FROM tasks WHERE id = ?').run(taskId)
    expect(countRows(fresh, 'audit_logs')).toBe(1)

    const log = fresh.prepare('SELECT * FROM audit_logs').get() as {
      entity_type: string
      field_changed: string
      old_value: string
      new_value: string
      operator: string
      created_at: string
    }
    expect(log.entity_type).toBe('task')
    expect(log.field_changed).toBe('status')
    expect(log.old_value).toBe('not_started')
    expect(log.new_value).toBe('in_progress')
    // 没传 operator 时落默认值
    expect(log.operator).toBe('当前用户')
    expect(log.created_at).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)

    fresh.prepare('DELETE FROM projects WHERE id = ?').run(projectId)
    expect(countRows(fresh, 'audit_logs')).toBe(0)
  })

  it('置空删除：删里程碑时任务保留，milestone_id 变 NULL', () => {
    const fresh = freshDb()
    const projectId = insertProject(fresh, '置空项目', '/tmp/set-null')
    const milestoneResult = fresh
      .prepare('INSERT INTO milestones (project_id, title) VALUES (?, ?)')
      .run(projectId, '会被删的里程碑')
    const milestoneId = Number(milestoneResult.lastInsertRowid)
    const taskResult = fresh
      .prepare('INSERT INTO tasks (project_id, milestone_id, title) VALUES (?, ?, ?)')
      .run(projectId, milestoneId, '留下来的任务')
    const taskId = Number(taskResult.lastInsertRowid)

    fresh.prepare('DELETE FROM milestones WHERE id = ?').run(milestoneId)

    const task = fresh.prepare('SELECT milestone_id FROM tasks WHERE id = ?').get(taskId) as {
      milestone_id: number | null
    }
    expect(task.milestone_id).toBeNull()
    expect(countRows(fresh, 'tasks')).toBe(1)
  })

  it('唯一约束：repo_path 不允许重复', () => {
    const fresh = freshDb()
    insertProject(fresh, '项目 A', '/tmp/same-repo')

    expect(() => insertProject(fresh, '项目 B', '/tmp/same-repo')).toThrow(
      /UNIQUE constraint failed: projects.repo_path/,
    )
  })

  it('部分唯一索引：同一提醒只约束待处理行', () => {
    const fresh = freshDb()
    const projectId = insertProject(fresh, '提醒项目', '/tmp/reminder-unique')
    const insertReminder = fresh.prepare(
      `INSERT INTO reminders (project_id, type, level, title, source_id)
       VALUES (?, 'stale_task', 'warning', '任务停滞', 'task:1')`,
    )

    insertReminder.run(projectId)
    expect(() => insertReminder.run(projectId)).toThrow(/UNIQUE constraint failed/)

    // 上一行处理后，同一对象可以再生成一条新的待处理提醒
    fresh.prepare("UPDATE reminders SET status = 'resolved' WHERE project_id = ?").run(projectId)
    expect(() => insertReminder.run(projectId)).not.toThrow()
    expect(countRows(fresh, 'reminders')).toBe(2)
  })
})

describe('业务单例', () => {
  it('getDb() 多次调用返回同一条连接，并与 db 导出一致', () => {
    expect(getDb()).toBe(getDb())
    expect(getDb()).toBe(singletonDb)
  })
})
