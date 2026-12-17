import express from 'express'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { db } from '../db'
import projectsRouter from './projects'

/* 项目创建 / 编辑的 repo_path 规范化与外部仓库唯一性集成测试。
   起真实 Express、打真实 HTTP，查同一条 :memory: 连接 */
let server: Server
let baseUrl: string
const createdProjectIds: number[] = []
const createdPlatforms: string[] = []

async function postProject(body: Record<string, unknown>): Promise<Response> {
  return fetch(`${baseUrl}/api/projects`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function insertLocalProject(name: string, repoPath: string): number {
  const info = db
    .prepare('INSERT INTO projects (name, repo_path) VALUES (?, ?)')
    .run(name, repoPath)
  const id = Number(info.lastInsertRowid)
  createdProjectIds.push(id)
  return id
}

beforeAll(async () => {
  const app = express()
  app.use(express.json())
  app.use('/api/projects', projectsRouter)

  server = app.listen(0, '127.0.0.1')
  await new Promise<void>((resolve) => server.once('listening', resolve))
  const { port } = server.address() as AddressInfo
  baseUrl = `http://127.0.0.1:${port}`
})

afterAll(async () => {
  for (const id of createdProjectIds) {
    db.prepare('DELETE FROM projects WHERE id = ?').run(id)
  }
  for (const platform of createdPlatforms) {
    db.prepare('DELETE FROM platform_credentials WHERE platform = ?').run(platform)
  }
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

describe('POST /api/projects 本地路径', () => {
  it('盘符相对路径回 400 路径无效，不落库', async () => {
    const res = await postProject({ name: '相对路径项目', repoPath: 'C:relative-repo' })
    expect(res.status).toBe(400)
    const body = (await res.json()) as { error: string; field: string }
    expect(body.field).toBe('repoPath')
    expect(body.error).toContain('路径无效')
  })

  it('不存在的绝对路径回 400 路径无效', async () => {
    const missing = path.join(os.tmpdir(), `gpg-missing-${Date.now()}`)
    const res = await postProject({ name: '不存在路径项目', repoPath: missing })
    expect(res.status).toBe(400)
    const body = (await res.json()) as { error: string; field: string }
    expect(body.field).toBe('repoPath')
    expect(body.error).toContain('路径无效')
  })

  it('不同斜杠 / 尾部斜杠写法视为同一路径，回 400 重复路径', async () => {
    const dir = path.resolve(os.tmpdir(), `gpg-dup-path-${Date.now()}`)
    insertLocalProject('已存在项目', dir)
    const variant = `${dir.replace(/\\/g, '/')}//`
    const res = await postProject({ name: '重复路径项目', repoPath: variant })
    expect(res.status).toBe(400)
    const body = (await res.json()) as { error: string; field: string }
    expect(body.field).toBe('repoPath')
    expect(body.error).toContain('重复路径')
  })
})

describe('POST /api/projects 外部仓库', () => {
  it('repo_path 生成带平台的完整链接，不同平台同名仓库不冲突，同平台大小写变体判重', async () => {
    for (const platform of ['github', 'gitee']) {
      db.prepare(
        'INSERT OR REPLACE INTO platform_credentials (platform, access_token_encrypted) VALUES (?, ?)',
      ).run(platform, 'dummy-encrypted')
      createdPlatforms.push(platform)
    }

    const owner = `octo-${Date.now()}`
    const github = await postProject({
      name: 'GitHub 项目',
      repoPath: 'ignored/owner-repo',
      platform: 'github',
      repoOwner: owner,
      repoName: 'Repo',
    })
    expect(github.status).toBe(201)
    const githubRow = (await github.json()) as { id: number; repo_path: string }
    createdProjectIds.push(githubRow.id)
    expect(githubRow.repo_path).toBe(`https://github.com/${owner}/Repo`)

    const gitee = await postProject({
      name: 'Gitee 项目',
      repoPath: 'ignored/owner-repo',
      platform: 'gitee',
      repoOwner: owner,
      repoName: 'Repo',
    })
    expect(gitee.status).toBe(201)
    const giteeRow = (await gitee.json()) as { id: number; repo_path: string }
    createdProjectIds.push(giteeRow.id)
    expect(giteeRow.repo_path).toBe(`https://gitee.com/${owner}/Repo`)

    const duplicate = await postProject({
      name: '重复 GitHub 项目',
      repoPath: 'ignored/owner-repo',
      platform: 'github',
      repoOwner: owner.toLowerCase(),
      repoName: 'repo',
    })
    expect(duplicate.status).toBe(400)
    expect(await duplicate.json()).toMatchObject({ field: 'repoPath', error: '该仓库已添加过' })
  })
})
