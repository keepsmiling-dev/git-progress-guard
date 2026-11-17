import { afterEach, describe, expect, it, vi } from 'vitest'
import { GithubProvider } from './github.provider'

/* testConnection 是设置页「保存授权」的唯一依据：它说 ok，Token 才会落库。
   这里把 fetch 整个换掉，不发真实请求——测的是「哪个状态码对应哪句话」，
   不是 GitHub 现在活得好不好。 */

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

describe('GithubProvider.testConnection', () => {
  it('200 时返回远端返回的 login，作为保存的账号名', async () => {
    const fetchMock = mockFetch(jsonResponse(200, { login: 'paddie' }))

    await expect(new GithubProvider('ghp_valid').testConnection()).resolves.toEqual({
      ok: true,
      username: 'paddie',
    })

    /* 请求头三件套缺一不可：少了 UA 会被 GitHub 回 403，
       Token 本身没问题却测不出来 */
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://api.github.com/user')
    expect(init.headers).toMatchObject({
      Authorization: 'Bearer ghp_valid',
      'User-Agent': 'GitProgressGuard',
    })
  })

  it('401 时判 Token 无效，不返回 username', async () => {
    mockFetch(jsonResponse(401, { message: 'Bad credentials' }))

    await expect(new GithubProvider('ghp_fake').testConnection()).resolves.toEqual({
      ok: false,
      error: 'Token 无效或已过期',
    })
  })

  it('429 保留协议原因，不说成 Token 过期', async () => {
    mockFetch(jsonResponse(429, { message: 'API rate limit exceeded' }))

    const result = await new GithubProvider('ghp_valid').testConnection()

    expect(result.ok).toBe(false)
    expect(result.error).toBe('429 Too Many Requests')
    expect(result.username).toBeUndefined()
  })

  it('200 但响应里没有 login 时判格式错误，不编一个账号名', async () => {
    mockFetch(jsonResponse(200, { id: 1 }))

    await expect(new GithubProvider('ghp_valid').testConnection()).resolves.toEqual({
      ok: false,
      error: '响应格式不正确：缺少 login',
    })
  })
})

/* fetchPullRequests 是外部平台审查的数据源。它不再返回占位空数组，
   三条状态映射规则（merged_at 优先、open、其余 closed）和 source_id
   的形状都由这里钉住——上层 Evidence Pack 的引用名（pr:github:7）
   依赖 external_id 和 number 的稳定形状 */
describe('GithubProvider.fetchPullRequests', () => {
  const PRS = [
    {
      number: 7,
      title: 'feat: 外部数据接入',
      html_url: 'https://github.com/octo/hello/pull/7',
      state: 'closed',
      merged_at: '2026-11-15T10:00:00Z',
      user: { login: 'paddie' },
      created_at: '2026-11-14T10:00:00Z',
      updated_at: '2026-11-15T10:00:00Z',
    },
    {
      number: 8,
      title: 'fix: 边界',
      html_url: 'https://github.com/octo/hello/pull/8',
      state: 'open',
      merged_at: null,
      user: { login: 'alice' },
      created_at: '2026-11-15T11:00:00Z',
      updated_at: '2026-11-16T07:45:00Z',
    },
    {
      number: 9,
      title: 'chore: 实验',
      html_url: 'https://github.com/octo/hello/pull/9',
      state: 'closed',
      merged_at: null,
      user: { login: 'bob' },
      created_at: '2026-11-12T09:00:00Z',
      updated_at: '2026-11-13T09:00:00Z',
    },
  ]

  it('按状态映射 merged / open / closed，并带上 owner/repo#number', async () => {
    const fetchMock = mockFetch(jsonResponse(200, PRS))

    const prs = await new GithubProvider('ghp_valid').fetchPullRequests(
      'octo',
      'hello',
      10
    )

    expect(prs.map((pr) => pr.status)).toEqual(['merged', 'open', 'closed'])
    expect(prs[0]?.source.external_id).toBe('octo/hello#7')
    expect(prs[0]?.source.external_url).toBeUndefined()
    expect(prs[0]?.merged_at).toBe('2026-11-15T10:00:00.000Z')
    expect(prs[1]?.author).toBe('alice')
    /* 本次不采集 CI 状态：'none' 表示未知，不能冒充通过 */
    expect(prs.every((pr) => pr.ci_status === 'none')).toBe(true)

    const [url] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(
      'https://api.github.com/repos/octo/hello/pulls' +
        '?state=all&sort=updated&direction=desc&per_page=10'
    )
  })

  it('limit 为 0 时不发请求', async () => {
    const fetchMock = mockFetch(jsonResponse(200, PRS))

    await expect(
      new GithubProvider('ghp_valid').fetchPullRequests('octo', 'hello', 0)
    ).resolves.toEqual([])
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('401 / 404 抛「仓库不存在或 Token 无效」，交给审查流程落 failed 快照', async () => {
    mockFetch(jsonResponse(404, { message: 'Not Found' }))

    await expect(
      new GithubProvider('ghp_valid').fetchPullRequests('octo', 'missing', 10)
    ).rejects.toThrow('仓库不存在或 Token 无效')
  })
})
