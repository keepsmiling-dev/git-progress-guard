import { afterEach, describe, expect, it, vi } from 'vitest'
import { GiteeProvider } from './gitee.provider'

/* Gitee 的重点：Token 走 query（拼错或漏编码就会变成「没带 Token」），
   仓库路径两段分别编码、中间保留 `/`。 */

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function mockFetch(response: Response): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn().mockResolvedValue(response)
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('GiteeProvider.testConnection', () => {
  it('200 时返回远端返回的 login，Token 作为 query 参数', async () => {
    const fetchMock = mockFetch(jsonResponse(200, { login: 'paddie' }))

    await expect(new GiteeProvider('gitee_token').testConnection()).resolves.toEqual({
      ok: true,
      username: 'paddie',
    })

    const [url] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://gitee.com/api/v5/user?access_token=gitee_token')
  })

  it('401 时判 Token 无效', async () => {
    mockFetch(jsonResponse(401, { message: '401 Unauthorized' }))

    await expect(new GiteeProvider('bad').testConnection()).resolves.toEqual({
      ok: false,
      error: 'Token 无效或已过期',
    })
  })

  it('200 但没有 login / name 时判 Token 无效，不放行', async () => {
    mockFetch(jsonResponse(200, { message: '401 Unauthorized: Access token does not exist' }))

    await expect(new GiteeProvider('bad').testConnection()).resolves.toEqual({
      ok: false,
      error: '无效的 Gitee Token',
    })
  })

  it('缺 login 时退回 name', async () => {
    mockFetch(jsonResponse(200, { name: 'Paddie' }))

    await expect(new GiteeProvider('gitee_token').testConnection()).resolves.toEqual({
      ok: true,
      username: 'Paddie',
    })
  })

  it('2xx 但不是 200 一律当失败，哪怕响应体长得像用户', async () => {
    mockFetch(jsonResponse(202, { login: 'paddie' }))

    await expect(new GiteeProvider('gitee_token').testConnection()).resolves.toEqual({
      ok: false,
      error: '验证失败：HTTP 202',
    })
  })
})

describe('GiteeProvider.checkRepo', () => {
  it('两段分别编码、中间保留斜杠，并返回五个展示字段', async () => {
    const fetchMock = mockFetch(
      jsonResponse(200, {
        full_name: 'paddie/Repo',
        html_url: 'https://gitee.com/paddie/Repo',
        default_branch: 'master',
        pushed_at: '2026-11-16T08:00:00.000Z',
        private: true,
      })
    )

    const result = await new GiteeProvider('gitee_token').checkRepo('paddie', 'Repo')

    expect(result).toEqual({
      ok: true,
      full_name: 'paddie/Repo',
      html_url: 'https://gitee.com/paddie/Repo',
      default_branch: 'master',
      recent_push: '2026-11-16T08:00:00.000Z',
      private: true,
    })

    const [url] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(
      'https://gitee.com/api/v5/repos/paddie/Repo?access_token=gitee_token'
    )
  })

  it('404 归并成「仓库不存在或 Token 无效」', async () => {
    mockFetch(jsonResponse(404, { message: '404 Not Found' }))

    await expect(
      new GiteeProvider('gitee_token').checkRepo('paddie', 'missing')
    ).resolves.toEqual({ ok: false, error: '仓库不存在或 Token 无效' })
  })

  it('Token 里的特殊字符要编码，不能截断 query', async () => {
    const fetchMock = mockFetch(jsonResponse(200, { login: 'paddie' }))

    await new GiteeProvider('a&b=c').testConnection()

    const [url] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://gitee.com/api/v5/user?access_token=a%26b%3Dc')
  })
})

describe('GiteeProvider.fetchPullRequests', () => {
  it('带 query 的路径用 & 拼 access_token，并把 PR 映射成统一形状', async () => {
    const fetchMock = mockFetch(
      jsonResponse(200, [
        {
          number: 3,
          title: '完善外部审查',
          html_url: 'https://gitee.com/paddie/repo/pulls/3',
          state: 'merged',
          merged_at: '2026-11-16T02:00:00+08:00',
          user: { login: 'paddie' },
          created_at: '2026-11-15T09:00:00+08:00',
          updated_at: '2026-11-16T10:00:00+08:00',
        },
        {
          number: 4,
          title: '待合并的改动',
          html_url: 'https://gitee.com/paddie/repo/pulls/4',
          state: 'open',
          merged_at: null,
          user: { login: 'alice' },
          created_at: '2026-11-16T09:00:00+08:00',
          updated_at: '2026-11-17T09:00:00+08:00',
        },
      ])
    )

    const prs = await new GiteeProvider('gitee_token').fetchPullRequests(
      'paddie',
      'repo',
      10
    )

    expect(prs.map((pr) => pr.status)).toEqual(['merged', 'open'])
    expect(prs[0]?.source.external_id).toBe('paddie/repo#3')
    /* 带 +08:00 的时间统一成 UTC，和库里其他外部时间同一坐标 */
    expect(prs[0]?.merged_at).toBe('2026-11-15T18:00:00.000Z')
    expect(prs[0]?.author).toBe('paddie')

    const [url] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(
      'https://gitee.com/api/v5/repos/paddie/repo/pulls' +
        '?state=all&sort=updated&direction=desc&per_page=10' +
        '&access_token=gitee_token'
    )
  })

  it('分页拉取：page / per_page 进 query，Token 仍走 access_token', async () => {
    const fetchMock = mockFetch(
      jsonResponse(200, [
        {
          id: 21,
          title: '趋势用',
          created_at: '2026-11-10T09:00:00+08:00',
          updated_at: '2026-11-11T09:00:00+08:00',
        },
      ])
    )

    const page = await new GiteeProvider('gitee_token').fetchPullRequestPage(
      'paddie',
      'repo',
      2,
      100
    )

    expect(page.items).toEqual([
      {
        id: 21,
        title: '趋势用',
        /* +08:00 统一转成 UTC，和库里其他外部时间同一坐标 */
        created_at: '2026-11-10T01:00:00.000Z',
        updated_at: '2026-11-11T01:00:00.000Z',
      },
    ])
    expect(page.hasNext).toBe(false)

    const [url] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(
      'https://gitee.com/api/v5/repos/paddie/repo/pulls' +
        '?state=all&sort=updated&direction=desc&page=2&per_page=100' +
        '&access_token=gitee_token'
    )
  })

  it('没有 merged_at 时即使 state=merged 也按 closed，不编合并时间', async () => {
    mockFetch(
      jsonResponse(200, [
        {
          number: 5,
          title: '脏数据',
          html_url: 'https://gitee.com/paddie/repo/pulls/5',
          state: 'merged',
          merged_at: null,
          user: { login: 'paddie' },
          created_at: '2026-11-16T09:00:00+08:00',
          updated_at: '2026-11-16T09:00:00+08:00',
        },
      ])
    )

    const prs = await new GiteeProvider('gitee_token').fetchPullRequests(
      'paddie',
      'repo',
      10
    )

    expect(prs[0]?.status).toBe('closed')
    expect(prs[0]?.merged_at).toBeNull()
  })
})
