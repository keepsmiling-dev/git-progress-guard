import express from 'express'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { db } from '../db'
import auditLogsRouter from './auditLogs'
import milestonesRouter from './milestones'
import tasksRouter from './tasks'

/* 路由级验证：PUT 只把「值真的变了」的字段写进 audit_logs。
   这里起一个真实的 Express 服务、打真实的 HTTP，查的是同一条
   :memory: 连接（VITEST 环境下 db.ts 不会打开 server/data.db）。

   为什么不直接调处理函数：要验证的是请求解析 → 旧值比较 → 事务写入
   这一整条链路，绕开 HTTP 就少测了入口那层字段转换。 */

let server: Server
let baseUrl: string
let projectId: number

beforeAll(async () => {
  const app = express()
  app.use(express.json())
  app.use('/api', tasksRouter)
  app.use('/api', milestonesRouter)
  app.use('/api', auditLogsRouter)

  server = app.listen(0, '127.0.0.1')
  await new Promise<void>((resolve) => server.once('listening', resolve))
  const { port } = server.address() as AddressInfo
  baseUrl = `http://127.0.0.1:${port}`

  const info = db
    .prepare('INSERT INTO projects (name, repo_path) VALUES (?, ?)')
    .run('审计集成测试', `/tmp/audit-integration-${Date.now()}`)
  projectId = Number(info.lastInsertRowid)
})

afterAll(async () => {
  db.prepare('DELETE FROM projects WHERE id = ?').run(projectId)
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

interface TaskRow {
  id: number
}

interface MilestoneRow {
  id: number
}

interface AuditRow {
  entity_type: string
  entity_id: number
  field_changed: string
  old_value: string | null
  new_value: string | null
  operator: string
}

function auditRows(entityType: string, entityId: number): AuditRow[] {
  return db
    .prepare(
      `SELECT entity_type, entity_id, field_changed, old_value, new_value, operator
       FROM audit_logs
       WHERE project_id = ? AND entity_type = ? AND entity_id = ?
       ORDER BY id ASC`,
    )
    .all(projectId, entityType, entityId) as AuditRow[]
}

async function jsonRequest(url: string, method: string, body: unknown): Promise<Response> {
  return fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('PUT 修改记录', () => {
  it('只记录真正变化的字段，重复保存不产生新日志', async () => {
    const createRes = await jsonRequest(`${baseUrl}/api/projects/${projectId}/tasks`, 'POST', {
      title: '审计任务',
      status: 'not_started',
      weight: 2,
      dueDate: '2026-12-01',
    })
    const task = (await createRes.json()) as TaskRow

    /* weight 传了但和库里一样，status / dueDate 真的变了 */
    const updateRes = await jsonRequest(`${baseUrl}/api/tasks/${task.id}`, 'PUT', {
      status: 'in_progress',
      weight: 2,
      dueDate: '2026-12-15',
    })
    expect(updateRes.status).toBe(200)

    expect(auditRows('task', task.id)).toEqual([
      {
        entity_type: 'task',
        entity_id: task.id,
        field_changed: 'status',
        old_value: 'not_started',
        new_value: 'in_progress',
        operator: '当前用户',
      },
      {
        entity_type: 'task',
        entity_id: task.id,
        field_changed: 'due_date',
        old_value: '2026-12-01',
        new_value: '2026-12-15',
        operator: '当前用户',
      },
    ])

    /* 原样再保存一次：没有值变化，不应追加日志 */
    const noopRes = await jsonRequest(`${baseUrl}/api/tasks/${task.id}`, 'PUT', {
      status: 'in_progress',
      weight: 2,
      dueDate: '2026-12-15',
    })
    expect(noopRes.status).toBe(200)
    expect(auditRows('task', task.id)).toHaveLength(2)
  })

  it('记录请求体里的操作人', async () => {
    const createRes = await jsonRequest(`${baseUrl}/api/projects/${projectId}/tasks`, 'POST', {
      title: '换人改权重',
      weight: 1,
    })
    const task = (await createRes.json()) as TaskRow

    await jsonRequest(`${baseUrl}/api/tasks/${task.id}`, 'PUT', {
      weight: 3.5,
      operator: 'Alice',
    })

    expect(auditRows('task', task.id)).toEqual([
      {
        entity_type: 'task',
        entity_id: task.id,
        field_changed: 'weight',
        old_value: '1',
        new_value: '3.5',
        operator: 'Alice',
      },
    ])
  })

  it('里程碑同样只记变化字段，清空日期记成 null', async () => {
    const createRes = await jsonRequest(`${baseUrl}/api/projects/${projectId}/milestones`, 'POST', {
      title: '审计里程碑',
      dueDate: '2026-12-20',
    })
    const milestone = (await createRes.json()) as MilestoneRow

    await jsonRequest(`${baseUrl}/api/milestones/${milestone.id}`, 'PUT', {
      dueDate: null,
    })

    expect(auditRows('milestone', milestone.id)).toEqual([
      {
        entity_type: 'milestone',
        entity_id: milestone.id,
        field_changed: 'due_date',
        old_value: '2026-12-20',
        new_value: null,
        operator: '当前用户',
      },
    ])
  })
})

describe('GET 修改记录', () => {
  it('按时间倒序返回，limit 生效', async () => {
    const createRes = await jsonRequest(`${baseUrl}/api/projects/${projectId}/tasks`, 'POST', {
      title: '查历史的任务',
      weight: 1,
    })
    const task = (await createRes.json()) as TaskRow

    await jsonRequest(`${baseUrl}/api/tasks/${task.id}`, 'PUT', { status: 'in_progress' })
    await jsonRequest(`${baseUrl}/api/tasks/${task.id}`, 'PUT', { weight: 2 })
    await jsonRequest(`${baseUrl}/api/tasks/${task.id}`, 'PUT', { dueDate: '2026-12-31' })

    const latest = await fetch(
      `${baseUrl}/api/projects/${projectId}/audit-logs?entityType=task&entityId=${task.id}&limit=2`,
    )
    expect(latest.status).toBe(200)
    const rows = (await latest.json()) as AuditRow[]

    /* 三条修改落在同一秒里，靠 id DESC 兜底：最新的 due_date 在前 */
    expect(rows.map((row) => row.field_changed)).toEqual(['due_date', 'weight'])
  })

  it('参数缺失或非法时回 400 并指明字段', async () => {
    const cases = [
      { query: 'entityId=1', field: 'entityType' },
      { query: 'entityType=task', field: 'entityId' },
      { query: 'entityType=review&entityId=1', field: 'entityType' },
      { query: 'entityType=task&entityId=1&limit=0', field: 'limit' },
    ]

    for (const item of cases) {
      const res = await fetch(`${baseUrl}/api/projects/${projectId}/audit-logs?${item.query}`)
      expect(res.status).toBe(400)
      expect(await res.json()).toMatchObject({ field: item.field })
    }
  })
})
