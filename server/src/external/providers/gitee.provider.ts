import { fetchJson, type ApiResult } from '../http'
import type {
  BranchCheckResult,
  BranchListResult,
  ConnectionResult,
  ExternalPR,
  IExternalProvider,
  PullRequestPage,
  RepoCheckResult,
} from '../types'
import {
  buildExternalRepoUrl,
  ensurePRInvariants,
  isRecord,
  isRepoPathSegment,
  parseBranchNames,
  parsePullRequestTrendItems,
  pullRequestStatus,
  toIsoOrNull,
  userLogin,
} from '../utils'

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
      `/repos/${encodeURIComponent(cleanOwner)}/${encodeURIComponent(cleanRepo)}`,
    )
    if (!result.ok) {
      if (result.status === 401 || result.status === 404) {
        return {
          ok: false,
          error: '仓库不存在或 Token 无效',
          ...(result.status === 401 ? { auth_failed: true } : {}),
        }
      }
      return {
        ok: false,
        error: result.error,
        ...(result.status === 403 ? { auth_failed: true } : {}),
      }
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
        typeof payload.full_name === 'string' ? payload.full_name : `${cleanOwner}/${cleanRepo}`,
      html_url:
        typeof payload.html_url === 'string'
          ? payload.html_url
          : buildExternalRepoUrl('gitee', cleanOwner, cleanRepo),
      default_branch: defaultBranch,
      recent_push: toIsoOrNull(payload.pushed_at),
      /* Gitee 的 private 字段可能是布尔或 0/1，只认明确的 true */
      private: payload.private === true,
    }
  }

  /* GET /repos/{owner}/{repo}/branches/{branch}：存在回 200，
     不存在回 404。仓库两段分别编码（见 checkRepo），分支名整段编码 */
  async branchExists(owner: string, repo: string, branch: string): Promise<BranchCheckResult> {
    const cleanOwner = owner.trim()
    const cleanRepo = repo.trim()
    const cleanBranch = branch.trim()

    if (!isRepoPathSegment(cleanOwner) || !isRepoPathSegment(cleanRepo) || !cleanBranch) {
      return { ok: false, error: '仓库或分支参数不合法', status: 400 }
    }

    const result = await this.get(
      `/repos/${encodeURIComponent(cleanOwner)}/${encodeURIComponent(cleanRepo)}` +
        `/branches/${encodeURIComponent(cleanBranch)}`,
    )
    if (result.ok) return { ok: true, exists: true }
    if (result.status === 404) return { ok: true, exists: false }
    return { ok: false, error: result.error, status: result.status }
  }

  /* GET /repos/{owner}/{repo}/branches?per_page=100：远端分支列表。
     仓库两段分别编码（见 checkRepo），只取第一页（最多 100 个） */
  async listBranches(owner: string, repo: string): Promise<BranchListResult> {
    const cleanOwner = owner.trim()
    const cleanRepo = repo.trim()

    if (!isRepoPathSegment(cleanOwner) || !isRepoPathSegment(cleanRepo)) {
      return { ok: false, error: '仓库参数不合法', status: 400 }
    }

    const result = await this.get(
      `/repos/${encodeURIComponent(cleanOwner)}/${encodeURIComponent(cleanRepo)}` +
        `/branches?per_page=100`,
    )
    if (!result.ok) {
      if (result.status === 401 || result.status === 404) {
        return { ok: false, error: '仓库不存在或 Token 无效', status: result.status }
      }
      return { ok: false, error: result.error, status: result.status }
    }

    const branches = parseBranchNames(result.data)
    if (branches === null) {
      return { ok: false, error: '响应格式不正确：分支列表不合法', status: result.status }
    }
    return { ok: true, branches }
  }

  /* 拉最近 limit 个 PR：GET /repos/{owner}/{repo}/pulls，
     state=all 把已合并 / 已关闭也算进来，按 updated_at 倒序。

     Gitee v5 的 PR 对象字段和 GitHub 接近但不完全一致：
     - 状态字段 state 取 open / closed / merged，合并了也有 merged_at；
     - 作者在 user.login（和 GitHub 一样），url 是 html_url；
     - 时间字段同为 ISO 8601，但时区可能是 +08:00，toIsoOrNull 统一成 UTC。

     ci_status 不采集（逐 PR 请求检查状态会把一次审查变成 N+1 次请求），
     填 'none' 表示未知，不是通过。 */
  async fetchPullRequests(owner: string, repo: string, limit: number): Promise<ExternalPR[]> {
    const cleanOwner = owner.trim()
    const cleanRepo = repo.trim()
    const perPage = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 0

    if (perPage === 0) return []
    if (!isRepoPathSegment(cleanOwner) || !isRepoPathSegment(cleanRepo)) {
      throw new Error('仓库 owner / name 不合法')
    }

    const result = await this.get(
      `/repos/${encodeURIComponent(cleanOwner)}/${encodeURIComponent(cleanRepo)}` +
        `/pulls?state=all&sort=updated&direction=desc&per_page=${perPage}`,
    )
    if (!result.ok) {
      /* 401 和 404 分开报：Token 失效时提示用户去重新授权，
         仓库不存在 / 无权限则是仓库坐标或权限问题 */
      if (result.status === 401) throw new Error('Gitee Token 无效或已过期，请重新保存授权')
      if (result.status === 404) throw new Error('仓库不存在或当前 Token 无权访问')
      throw new Error(`拉取 Pull Requests 失败：${result.error}`)
    }

    if (!Array.isArray(result.data)) {
      throw new Error('拉取 Pull Requests 失败：响应不是数组')
    }

    const fetchedAt = new Date().toISOString()
    const prs: ExternalPR[] = []

    for (const item of result.data.slice(0, perPage)) {
      if (!isRecord(item)) {
        throw new Error('拉取 Pull Requests 失败：列表里有非对象元素')
      }

      const number = item.number
      const url = nonEmptyText(item.html_url) ?? nonEmptyText(item.url)
      if (typeof number !== 'number' || !Number.isInteger(number)) {
        throw new Error('拉取 Pull Requests 失败：缺少 number')
      }
      if (url === null) {
        throw new Error(`拉取 Pull Requests 失败：PR #${number} 缺少 html_url`)
      }

      const createdAt = toIsoOrNull(item.created_at)
      const updatedAt = toIsoOrNull(item.updated_at)
      if (createdAt === null || updatedAt === null) {
        throw new Error(`拉取 Pull Requests 失败：PR #${number} 时间字段不合法`)
      }

      const mergedAt = toIsoOrNull(item.merged_at)
      const pr: ExternalPR = {
        source: {
          platform: 'gitee',
          external_id: `${cleanOwner}/${cleanRepo}#${number}`,
          fetched_at: fetchedAt,
        },
        number,
        title: nonEmptyText(item.title) ?? '',
        url,
        /* Gitee 的 state 有 merged 一档，但判定只认 merged_at：
           状态是 merged 却没给合并时刻的，按 closed 处理——
           不能编一个合并时间来满足不变式 */
        status: pullRequestStatus(item.state, mergedAt),
        author: userLogin(item.user),
        ci_status: 'none',
        created_at: createdAt,
        updated_at: updatedAt,
        merged_at: mergedAt,
      }

      ensurePRInvariants(pr)
      prs.push(pr)
    }

    return prs
  }

  /* 趋势统计用的分页拉取（见 types.ts 的 IExternalProvider）。
     查询参数和 fetchPullRequests 同一套，额外带 page。

     Gitee 的分页没有响应头可用，按「本页条数是否等于 per_page」判断
     是否还有下一页——和 GitHub 同一口径。 */
  async fetchPullRequestPage(
    owner: string,
    repo: string,
    page: number,
    perPage: number,
  ): Promise<PullRequestPage> {
    const cleanOwner = owner.trim()
    const cleanRepo = repo.trim()
    const safePage = Number.isFinite(page) ? Math.max(1, Math.floor(page)) : 1
    /* Gitee 的 per_page 上限也是 100，同 GitHub */
    const safePerPage = Number.isFinite(perPage)
      ? Math.min(100, Math.max(1, Math.floor(perPage)))
      : 100

    if (!isRepoPathSegment(cleanOwner) || !isRepoPathSegment(cleanRepo)) {
      throw new Error('仓库 owner / name 不合法')
    }

    const result = await this.get(
      `/repos/${encodeURIComponent(cleanOwner)}/${encodeURIComponent(cleanRepo)}` +
        `/pulls?state=all&sort=updated&direction=desc` +
        `&page=${safePage}&per_page=${safePerPage}`,
    )
    if (!result.ok) {
      if (result.status === 401) throw new Error('Gitee Token 无效或已过期，请重新保存授权')
      if (result.status === 404) throw new Error('仓库不存在或当前 Token 无权访问')
      throw new Error(`拉取 Pull Requests 失败：${result.error}`)
    }

    if (!Array.isArray(result.data)) {
      throw new Error('拉取 Pull Requests 失败：响应不是数组')
    }

    return {
      items: parsePullRequestTrendItems(result.data, 'Pull Requests'),
      hasNext: result.data.length === safePerPage,
    }
  }

  /* 统一在出口拼 access_token：调用点只写路径，不会漏掉 Token，
     也不会有人顺手把 Token 拼进去两次。
     分隔符要看路径里有没有 `?`：PR 列表带 query 参数，再拼一个 `?`
     会把 access_token 变成 state 值的一部分，远端回 401 而 Token 本身没问题 */
  private get(path: string): Promise<ApiResult> {
    const separator = path.includes('?') ? '&' : '?'
    return fetchJson(
      `${API_BASE}${path}${separator}access_token=${encodeURIComponent(this.accessToken)}`,
      {
        Accept: 'application/json',
        'User-Agent': USER_AGENT,
      },
    )
  }
}
