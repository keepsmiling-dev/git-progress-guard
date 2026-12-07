import { afterEach, describe, expect, it } from 'vitest'
import { db } from '../db'
import { recordAuditLogs } from './audit'

/* 测试跑在 VITEST 环境下，db.ts 用的是 :memory:，不碰 server/data.db。
   每个用例自己建项目、跑完删掉，避免用例之间互相看到对方写的日志 */

const createdProjects: number[] = []

function insertProject(): number {
  const info = db
    .prepare('INSERT INTO projects (name, repo_path) VALUES (?, ?)')
    .run('审计测试项目', `/tmp/audit-spec-${Date.now()}-${Math.random()}`)
  const id = Number(info.lastInsertRowid)
  createdProjects.push(id)
  return id
}

afterEach(() => {
  for (const id of createdProjects.splice(0)) {
    db.prepare('DELETE FROM projects WHERE id = ?').run(id)
  }
})

describe('recordAuditLogs', () => {
  it('一个字段一行，数字转文本，null 保留为空值', () => {
    const projectId = insertProject()

    recordAuditLogs({
      projectId,
      entityType: 'task',
      entityId: 42,
      operator: '当前用户',
      changes: [
        { field: 'status', oldValue: 'not_started', newValue: 'in_progress' },
        { field: 'weight', oldValue: 1, newValue: 2.5 },
        { field: 'due_date', oldValue: null, newValue: '2026-12-31' },
      ],
    })

    const rows = db
      .prepare(
        `SELECT entity_type, entity_id, field_changed, old_value, new_value, operator
         FROM audit_logs WHERE project_id = ? ORDER BY id ASC`,
      )
      .all(projectId)

    expect(rows).toEqual([
      {
        entity_type: 'task',
        entity_id: 42,
        field_changed: 'status',
        old_value: 'not_started',
        new_value: 'in_progress',
        operator: '当前用户',
      },
      {
        entity_type: 'task',
        entity_id: 42,
        field_changed: 'weight',
        old_value: '1',
        new_value: '2.5',
        operator: '当前用户',
      },
      {
        entity_type: 'task',
        entity_id: 42,
        field_changed: 'due_date',
        old_value: null,
        new_value: '2026-12-31',
        operator: '当前用户',
      },
    ])
  })

  it('没有变化时一行都不写', () => {
    const projectId = insertProject()

    recordAuditLogs({
      projectId,
      entityType: 'milestone',
      entityId: 1,
      operator: '当前用户',
      changes: [],
    })

    const count = db
      .prepare('SELECT COUNT(*) AS count FROM audit_logs WHERE project_id = ?')
      .get(projectId)
    expect(count).toEqual({ count: 0 })
  })
})
