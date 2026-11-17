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
