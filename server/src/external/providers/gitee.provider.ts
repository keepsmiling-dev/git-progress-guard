import { fetchJson, type ApiResult } from '../http'
import type {
  ConnectionResult,
  ExternalPR,
  IExternalProvider,
  RepoCheckResult,
} from '../types'
import { isRecord, isRepoPathSegment, toIsoOrNull } from '../utils'

/* Gitee（码云）OpenAPI v5 适配器（FR-13）。

   和 GitHub / GitLab 最大的差别：Gitee 的鉴权走 **query 参数**
   `?access_token=...`，没有等价的请求头（部分接口认
   `Authorization: token`，但文档里的主路径是 query，这里按文档来）。

   这条差别意味着两件事：
   1. Token 会出现在 URL 里。http.ts 不打日志、错误信息只带状态码，
      URL 不会进日志；这里也不要把 url 拼进任何 console。
   2. 拼 query 前必须 encodeURIComponent：Token 里出现 & 或 # 会把
      query 截断，请求就变成了「没带 Token」，远端回 401，
      而问题其实在本地这行拼接上。

   失败一律转成 `{ ok: false, error }`，不往外抛；只有构造函数收到空
   token 时抛错——那是编码错误，不是远端结果。 */

const API_BASE = 'https://gitee.com/api/v5'
const USER_AGENT = 'GitProgressGuard'

/* 账号名字段可能是 null / 空串 / 非字符串，只认非空文本 */
function nonEmptyText(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed === '' ? null : trimmed
}

export class GiteeProvider implements IExternalProvider {
  private readonly accessToken: string

  constructor(accessToken: string) {
    const token = typeof accessToken === 'string' ? accessToken.trim() : ''
    if (!token) {
      throw new Error('[external] GiteeProvider 需要非空的 access_token')
    }
    this.accessToken = token
  }

  /* GET /user：既回答「Token 有效吗」，也返回账号名 login
     （Gitee 的 login 是 @ 后面那串，全局唯一；name 是显示名，可重名）
     拿不到账号名一律算失败——「200 但没有用户」不能当成验证通过，
     否则无效 Token 会换回一条「已授权」。 */
  async testConnection(): Promise<ConnectionResult> {
    const result = await this.get('/user')
    if (!result.ok) {
      if (result.status === 401) return { ok: false, error: 'Token 无效或已过期' }
      return { ok: false, error: result.error }
    }

    /* /user 正常只回 200。2xx 里的其他状态（网关的 202、代理的 204）
       不会带用户对象，必须当失败处理，不能靠「res.ok」放行 */
    if (result.status !== 200) {
      return { ok: false, error: `验证失败：HTTP ${result.status}` }
    }
    if (!isRecord(result.data)) {
      return { ok: false, error: '无效的 Gitee Token' }
    }

    /* login 优先：它唯一，适合写进 account_name 当账号标识；
       name 是显示名，仅作兜底——两者都没有就是没拿到用户 */
    const login = nonEmptyText(result.data.login) ?? nonEmptyText(result.data.name)
    if (!login) {
      return { ok: false, error: '无效的 Gitee Token' }
    }

    return { ok: true, username: login }
  }

  /* 添加项目之前探一次仓库：存在吗、有权限吗、默认分支是什么。
     私有仓库无权限时 Gitee 也回 404，所以 404 对用户的含义是
     「不存在或当前 Token 无权访问」。 */
  async checkRepo(owner: string, repo: string): Promise<RepoCheckResult> {
    const cleanOwner = owner.trim()
    const cleanRepo = repo.trim()

    if (!isRepoPathSegment(cleanOwner) || !isRepoPathSegment(cleanRepo)) {
      return { ok: false, error: '仓库 owner / name 不合法' }
    }

    /* 两段分别编码、中间保留 `/`：Gitee 的仓库接口按路径分段解析，
       整串编码反而找不到仓库（这点和 GitLab 正好相反） */
    const result = await this.get(
      `/repos/${encodeURIComponent(cleanOwner)}/${encodeURIComponent(cleanRepo)}`
    )
    if (!result.ok) {
      if (result.status === 401 || result.status === 404) {
        return { ok: false, error: '仓库不存在或 Token 无效' }
      }
      return { ok: false, error: result.error }
    }

    if (!isRecord(result.data)) {
      return { ok: false, error: '响应格式不正确：不是 JSON 对象' }
    }

    const payload = result.data
    const defaultBranch = payload.default_branch
    if (typeof defaultBranch !== 'string' || defaultBranch === '') {
      return { ok: false, error: '响应格式不正确：缺少 default_branch' }
    }

    return {
      ok: true,
      full_name:
        typeof payload.full_name === 'string'
          ? payload.full_name
          : `${cleanOwner}/${cleanRepo}`,
      html_url:
        typeof payload.html_url === 'string'
          ? payload.html_url
          : `https://gitee.com/${cleanOwner}/${cleanRepo}`,
      default_branch: defaultBranch,
      recent_push: toIsoOrNull(payload.pushed_at),
      /* Gitee 的 private 字段可能是布尔或 0/1，只认明确的 true */
      private: payload.private === true,
    }
  }

  /* 和 GitHub 一样，PR 留到下一步；现在返回空数组，
     让上层按「这个周期没有 PR 证据」处理，不编数据 */
  async fetchPullRequests(_limit: number): Promise<ExternalPR[]> {
    return []
  }

  /* 统一在出口拼 access_token：调用点只写路径，不会漏掉 Token，
     也不会有人顺手把 Token 拼进去两次 */
  private get(path: string): Promise<ApiResult> {
    return fetchJson(
      `${API_BASE}${path}?access_token=${encodeURIComponent(this.accessToken)}`,
      {
        Accept: 'application/json',
        'User-Agent': USER_AGENT,
      }
    )
  }
}
