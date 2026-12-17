import express from 'express'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { db } from '../db'
import reviewsRouter, { reviewExportRouter, snapshotReportsRouter } from './reviews'

/* 报告接口与周期导出的集成验证：
   - 老报告证据没有结构化时间时，按 source_id 回溯原始 UTC
   - 导出件里的证据副文本按当前项目时区动态生成
   - 周期导出按项目时区自然日切区间，起止均包含；非法区间回 400 */

let server: Server
let baseUrl: string
let projectId: number
let snapshotCurrentId: number
let reportId: number

function insertReview(
  snapshotId: number,
  createdAt: string,
  title: string,
  evidence: unknown[] | null = null,
): number {
  const info = db
    .prepare(
      `INSERT INTO reviews
         (project_id, snapshot_id, plan_snapshot, trigger_type, ai_status, title, summary,
          evidence, created_at)
       VALUES (?, ?, '{}', 'manual', '推进中', ?, ?, ?, ?)`,
    )
    .run(
      projectId,
      snapshotId,
      title,
      '摘要',
      evidence === null ? null : JSON.stringify(evidence),
      createdAt,
    )
  return Number(info.lastInsertRowid)
}

beforeAll(async () => {
  const app = express()
  app.use(express.json())
  app.use('/api/projects', reviewsRouter)
  app.use('/api/snapshots', snapshotReportsRouter)
  app.use('/api/reviews', reviewExportRouter)

  server = app.listen(0, '127.0.0.1')
  await new Promise<void>((resolve) => server.once('listening', resolve))
  const { port } = server.address() as AddressInfo
  baseUrl = `http://127.0.0.1:${port}`

  const project = db
    .prepare('INSERT INTO projects (name, repo_path, timezone) VALUES (?, ?, ?)')
    .run('导出时区测试', `/tmp/reviews-integration-${Date.now()}`, 'Asia/Shanghai')
  projectId = Number(project.lastInsertRowid)

  const snap = db.prepare(
    "INSERT INTO snapshots (project_id, status, created_at) VALUES (?, 'success', ?)",
  )
  snap.run(projectId, '2026-12-16 07:10:44')
  snapshotCurrentId = Number(snap.run(projectId, '2026-12-16 07:11:12').lastInsertRowid)

  /* 模拟报告 #181：任务 69 已在东京时区生成的证据里被写成 16:11；
     原始审计时间是 UTC 07:11:01，上海时区应显示 15:11 */
  db.prepare(
    `INSERT INTO audit_logs
       (project_id, entity_type, entity_id, field_changed, old_value, new_value, operator, created_at)
     VALUES (?, 'task', 69, 'status', 'in_progress', 'done', '当前用户', '2026-12-16 07:11:01')`,
  ).run(projectId)

  reportId = insertReview(snapshotCurrentId, '2026-12-16 07:11:14', '历史报告', [
    {
      type: 'fact',
      source_id: 'task:69',
      content: '任务#69 于 2026-12-16 16:11:01 被标记为完成。',
      subtext: '当前用户确认完成，今天 16:11',
    },
    {
      type: 'fact',
      source_id: 'snapshot:2',
      content: '本周期无新增提交。',
      subtext: '12月16日与12月16日的计划版本比较',
    },
  ])

  /* 窄区间验证：上海时区 2026-12-15 当天 = [12-14 16:00, 12-15 16:00) UTC */
  insertReview(snapshotCurrentId, '2026-12-14 15:59:59', 'OUT_BEFORE')
  insertReview(snapshotCurrentId, '2026-12-14 16:00:00', 'IN_START')
  insertReview(snapshotCurrentId, '2026-12-15 15:59:59', 'IN_END')
  insertReview(snapshotCurrentId, '2026-12-15 16:00:00', 'OUT_AFTER')
})

afterAll(async () => {
  db.prepare('DELETE FROM projects WHERE id = ?').run(projectId)
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

describe('老报告证据时间结构化', () => {
  it('按 source_id 回溯原始 UTC，并保留 snapshot 窗口 UTC', async () => {
    const res = await fetch(
      `${baseUrl}/api/snapshots/${snapshotCurrentId}/review?reviewId=${reportId}`,
    )
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      project_timezone: string
      evidence: Array<{
        source_id: string
        time_meta: Record<string, unknown> | null
      }>
    }

    expect(body.project_timezone).toBe('Asia/Shanghai')
    expect(body.evidence[0]?.time_meta).toEqual({
      event_type: 'task_completed',
      at_utc: '2026-12-16 07:11:01',
      completed_by: '当前用户',
      completion_source: null,
    })
    expect(body.evidence[1]?.time_meta).toEqual({
      event_type: 'snapshot_window',
      at_utc: '2026-12-16 07:11:12',
      start_utc: '2026-12-16 07:10:44',
      end_utc: '2026-12-16 07:11:12',
    })
  })

  it('单份导出按当前项目时区生成证据副文本，不用旧东京时间', async () => {
    const res = await fetch(`${baseUrl}/api/reviews/${reportId}/export`)
    expect(res.status).toBe(200)
    const text = await res.text()

    expect(text).toContain('(当前用户确认完成，今天 15:11)')
    expect(text).not.toContain('(当前用户确认完成，今天 16:11)')
  })
})

describe('周期导出日期区间', () => {
  it('只导出项目时区 12-15 当天的报告，不包含区间外记录', async () => {
    const res = await fetch(
      `${baseUrl}/api/projects/${projectId}/reviews/export?from=2026-12-15&to=2026-12-15`,
    )
    expect(res.status).toBe(200)
    const text = await res.text()

    expect(text).toContain('IN_START')
    expect(text).toContain('IN_END')
    expect(text).not.toContain('OUT_BEFORE')
    expect(text).not.toContain('OUT_AFTER')
    expect(text.indexOf('IN_START')).toBeLessThan(text.indexOf('IN_END'))
  })

  it('from > to 返回 400，不退化成导出全部', async () => {
    const res = await fetch(
      `${baseUrl}/api/projects/${projectId}/reviews/export?from=2026-12-16&to=2026-12-15`,
    )
    expect(res.status).toBe(400)
    const body = (await res.json()) as { error: string; field?: string }
    expect(body.error).toContain('开始日期不能晚于结束日期')
    expect(body.field).toBe('from')
  })

  it('缺失日期参数或非法日期同样返回 400', async () => {
    const missing = await fetch(`${baseUrl}/api/projects/${projectId}/reviews/export`)
    expect(missing.status).toBe(400)

    const invalid = await fetch(
      `${baseUrl}/api/projects/${projectId}/reviews/export?from=2026-02-31&to=2026-12-15`,
    )
    expect(invalid.status).toBe(400)
  })
})
