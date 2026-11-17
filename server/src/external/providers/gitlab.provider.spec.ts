import { afterEach, describe, expect, it, vi } from 'vitest'
import { GitlabProvider } from './gitlab.provider'

/* GitLab 适配器的重点只有两个：鉴权头是 PRIVATE-TOKEN，
   项目 id 是「整串编码」的 owner%2Frepo。其它行为（超时、非 2xx）
   在 http.ts 里统一处理，这里只在必要时顺带确认一次。 */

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

describe('GitlabProvider.testConnection', () => {
  it('200 时返回远端返回的 username，请求头用 PRIVATE-TOKEN', async () => {
    const fetchMock = mockFetch(jsonResponse(200, { username: 'paddie' }))

    await expect(new GitlabProvider('glpat_valid').testConnection()).resolves.toEqual({
      ok: true,
      username: 'paddie',
    })

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://gitlab.com/api/v4/user')
    expect(init.headers).toMatchObject({
      'PRIVATE-TOKEN': 'glpat_valid',
    })
  })

  it('401 时判 Token 无效，不返回 username', async () => {
    mockFetch(jsonResponse(401, { message: '401 Unauthorized' }))

    await expect(new GitlabProvider('glpat_fake').testConnection()).resolves.toEqual({
      ok: false,
      error: 'Token 无效或已过期',
    })
  })
})

describe('GitlabProvider.checkRepo', () => {
  it('项目路径整串编码成 owner%2Frepo，并返回五个展示字段', async () => {
    const fetchMock = mockFetch(
      jsonResponse(200, {
        path_with_namespace: 'Paddie/Repo',
        web_url: 'https://gitlab.com/Paddie/Repo',
        default_branch: 'main',
        last_activity_at: '2026-11-16T08:00:00.000Z',
        visibility: 'private',
      })
    )

    const result = await new GitlabProvider('glpat_valid').checkRepo('Paddie', 'Repo')

    expect(result).toEqual({
      ok: true,
      full_name: 'Paddie/Repo',
      html_url: 'https://gitlab.com/Paddie/Repo',
      default_branch: 'main',
      recent_push: '2026-11-16T08:00:00.000Z',
      private: true,
    })

    /* 中间的 `/` 必须被编码：/projects/Paddie/Repo 打的是另一个路由 */
    const [url] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://gitlab.com/api/v4/projects/Paddie%2FRepo')
  })

  it('404 归并成「仓库不存在或 Token 无效」', async () => {
    mockFetch(jsonResponse(404, { message: '404 Project Not Found' }))

    await expect(
      new GitlabProvider('glpat_valid').checkRepo('paddie', 'missing')
    ).resolves.toEqual({ ok: false, error: '仓库不存在或 Token 无效' })
  })

  it('owner / repo 含路径穿越字符时不发请求', async () => {
    const fetchMock = mockFetch(jsonResponse(200, {}))

    await expect(
      new GitlabProvider('glpat_valid').checkRepo('../etc', 'passwd')
    ).resolves.toEqual({ ok: false, error: '仓库 owner / name 不合法' })

    expect(fetchMock).not.toHaveBeenCalled()
  })
})
