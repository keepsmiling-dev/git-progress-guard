import express from 'express'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { db } from '../db'
import projectsRouter from './projects'

/* 路由级验证：PUT 能落库 catch_up_enabled，GET /api/projects 能读回。
   起真实 Express、打真实 HTTP，查同一条 :memory: 连接 */
let server: Server
let baseUrl: string
let projectId: number

beforeAll(async () => {
  const app = express()
  app.use(express.json())
  app.use('/api/projects', projectsRouter)

  server = app.listen(0, '127.0.0.1')
  await new Promise<void>((resolve) => server.once('listening', resolve))
  const { port } = server.address() as AddressInfo
  baseUrl = `http://127.0.0.1:${port}`

  const info = db
    .prepare('INSERT INTO projects (name, repo_path) VALUES (?, ?)')
    .run('补跑开关集成测试', `/tmp/catch-up-integration-${Date.now()}`)
  projectId = Number(info.lastInsertRowid)
})

afterAll(async () => {
  db.prepare('DELETE FROM projects WHERE id = ?').run(projectId)
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

describe('PUT /api/projects/:id catch_up_enabled', () => {
  it('关闭后落库为 0，GET /api/projects 返回 0；再打开回到 1', async () => {
    const put = await fetch(`${baseUrl}/api/projects/${projectId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ catch_up_enabled: 0 }),
    })
    expect(put.status).toBe(200)
    expect((await put.json()) as { catch_up_enabled: number }).toMatchObject({
      catch_up_enabled: 0,
    })

    const list = (await (await fetch(`${baseUrl}/api/projects`)).json()) as {
      id: number
      catch_up_enabled: number
    }[]
    expect(list.find((item) => item.id === projectId)?.catch_up_enabled).toBe(0)

    const putOn = await fetch(`${baseUrl}/api/projects/${projectId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ catch_up_enabled: 1 }),
    })
    expect(putOn.status).toBe(200)
    expect((await putOn.json()) as { catch_up_enabled: number }).toMatchObject({
      catch_up_enabled: 1,
    })
  })

  it('非法值回 400 并带 field', async () => {
    const res = await fetch(`${baseUrl}/api/projects/${projectId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ catch_up_enabled: 2 }),
    })
    expect(res.status).toBe(400)
    expect((await res.json()) as { field: string }).toMatchObject({ field: 'catch_up_enabled' })
  })
})
