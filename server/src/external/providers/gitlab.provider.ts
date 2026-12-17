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

/* GitLab REST API 适配器（FR-13）。

   和 GitHub 的差别主要有两处：

   1. 鉴权头是 `PRIVATE-TOKEN`，不是 `Authorization: Bearer`。
      换成 Bearer 也能通（Personal Access Token 支持 OAuth2 头），
      但 PRIVATE-TOKEN 是文档里给 PAT 的标准用法，出错时排查看得清。
   2. 项目用「路径」当 id：`GET /projects/:id` 里的 id 可以是数字主键，
      也可以是 URL 编码后的 `namespace/project`。我们手上只有 owner/repo，
      所以走后者——整串（含中间的 `/`）一起 encodeURIComponent，
      编码后是 `owner%2Frepo`。只编码两段再拼 `/` 的话，请求打的是
      另一个路由（/projects/owner/repo），GitLab 会回 404。

   失败一律转成 `{ ok: false, error }`，不往外抛；只有构造函数收到空
   token 时抛错——那是编码错误，不是远端结果。 */

const API_BASE = 'https://gitlab.com/api/v4'
const USER_AGENT = 'GitProgressGuard'

export class GitlabProvider implements IExternalProvider {
  private readonly accessToken: string

  constructor(accessToken: string) {
    const token = typeof accessToken === 'string' ? accessToken.trim() : ''
    if (!token) {
      throw new Error('[external] GitlabProvider 需要非空的 access_token')
    }
    this.accessToken = token
  }

  /* GET /user：既回答「Token 有效吗」，也返回账号名 username。
     GitLab 的 username 是 @ 后面那串（全局唯一），name 是显示名
     （可重名），存 account_name 要用前者 */
  async testConnection(): Promise<ConnectionResult> {
    const result = await this.get('/user')
    if (!result.ok) {
      if (result.status === 401) return { ok: false, error: 'Token 无效或已过期' }
      return { ok: false, error: result.error }
    }

    if (!isRecord(result.data)) {
      return { ok: false, error: '响应格式不正确：不是 JSON 对象' }
    }
    const username = result.data.username
    if (typeof username !== 'string' || username === '') {
      return { ok: false, error: '响应格式不正确：缺少 username' }
    }

    return { ok: true, username }
  }

  /* 添加项目之前探一次仓库：存在吗、有权限吗、默认分支是什么。
     私有仓库无权限时 GitLab 也回 404（不泄露项目是否存在），
     所以 404 对用户的含义是「不存在或当前 Token 无权访问」。 */
  async checkRepo(owner: string, repo: string): Promise<RepoCheckResult> {
    const cleanOwner = owner.trim()
    const cleanRepo = repo.trim()

    if (!isRepoPathSegment(cleanOwner) || !isRepoPathSegment(cleanRepo)) {
      return { ok: false, error: '仓库 owner / name 不合法' }
    }

    /* 整串编码，`owner/repo` → `owner%2Frepo`，见文件头第 2 条 */
    const projectPath = encodeURIComponent(`${cleanOwner}/${cleanRepo}`)
    const result = await this.get(`/projects/${projectPath}`)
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
    /* 空项目（还没推过代码）的 default_branch 是 null。
       不拿默认值顶：填一个猜出来的分支，用户会拿着它去建项目，
       到采集时才失败 */
    const defaultBranch = payload.default_branch
    if (typeof defaultBranch !== 'string' || defaultBranch === '') {
      return { ok: false, error: '响应格式不正确：缺少 default_branch' }
    }

    return {
      ok: true,
      full_name:
        typeof payload.path_with_namespace === 'string'
          ? payload.path_with_namespace
          : `${cleanOwner}/${cleanRepo}`,
      html_url:
        typeof payload.web_url === 'string'
          ? payload.web_url
          : buildExternalRepoUrl('gitlab', cleanOwner, cleanRepo),
      default_branch: defaultBranch,
      recent_push: toIsoOrNull(payload.last_activity_at),
      /* visibility 三档：public / internal / private。
         internal 只对本实例的登录用户开放，对「私有」这个判断来说
         和 private 归到一起，不能算公开仓库 */
      private: payload.visibility === 'private' || payload.visibility === 'internal',
    }
  }

  /* GET /projects/:id/repository/branches/:branch：存在回 200，
     不存在回 404。项目路径整串编码（见 checkRepo），分支名单独编码 */
  async branchExists(owner: string, repo: string, branch: string): Promise<BranchCheckResult> {
    const cleanOwner = owner.trim()
    const cleanRepo = repo.trim()
    const cleanBranch = branch.trim()

    if (!isRepoPathSegment(cleanOwner) || !isRepoPathSegment(cleanRepo) || !cleanBranch) {
      return { ok: false, error: '仓库或分支参数不合法', status: 400 }
    }

    const projectPath = encodeURIComponent(`${cleanOwner}/${cleanRepo}`)
    const result = await this.get(
      `/projects/${projectPath}/repository/branches/${encodeURIComponent(cleanBranch)}`,
    )
    if (result.ok) return { ok: true, exists: true }
    if (result.status === 404) return { ok: true, exists: false }
    return { ok: false, error: result.error, status: result.status }
  }

  /* GET /projects/:id/repository/branches?per_page=100：远端分支列表。
     项目路径整串编码（同 checkRepo），只取第一页（最多 100 个） */
  async listBranches(owner: string, repo: string): Promise<BranchListResult> {
    const cleanOwner = owner.trim()
    const cleanRepo = repo.trim()

    if (!isRepoPathSegment(cleanOwner) || !isRepoPathSegment(cleanRepo)) {
      return { ok: false, error: '仓库参数不合法', status: 400 }
    }

    const projectPath = encodeURIComponent(`${cleanOwner}/${cleanRepo}`)
    const result = await this.get(`/projects/${projectPath}/repository/branches?per_page=100`)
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

  /* 拉最近 limit 个 MR：GET /projects/:id/merge_requests。
     和 checkRepo 一样整串编码 `owner/repo`；state=all 带上已合并 / 已关闭，
     order_by=updated_at + sort=desc 与另外两个平台同口径。

     GitLab 的 state 是 opened / closed / merged，作者在 author.username，
     链接在 web_url。ci_status 不采集（逐 MR 查 pipeline 是 N+1 次请求），
     填 'none' 表示未知。 */
  async fetchPullRequests(owner: string, repo: string, limit: number): Promise<ExternalPR[]> {
    const cleanOwner = owner.trim()
    const cleanRepo = repo.trim()
    const perPage = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 0

    if (perPage === 0) return []
    if (!isRepoPathSegment(cleanOwner) || !isRepoPathSegment(cleanRepo)) {
      throw new Error('仓库 owner / name 不合法')
    }

    const projectPath = encodeURIComponent(`${cleanOwner}/${cleanRepo}`)
    const result = await this.get(
      `/projects/${projectPath}/merge_requests` +
        `?state=all&order_by=updated_at&sort=desc&per_page=${perPage}`,
    )
    if (!result.ok) {
      if (result.status === 401 || result.status === 404) {
        throw new Error('仓库不存在或 Token 无效')
      }
      throw new Error(`拉取 Merge Requests 失败：${result.error}`)
    }

    if (!Array.isArray(result.data)) {
      throw new Error('拉取 Merge Requests 失败：响应不是数组')
    }

    const fetchedAt = new Date().toISOString()
    const prs: ExternalPR[] = []

    for (const item of result.data.slice(0, perPage)) {
      if (!isRecord(item)) {
        throw new Error('拉取 Merge Requests 失败：列表里有非对象元素')
      }

      /* GitLab 的 iid 是「同一个项目里的编号」（!12），id 是全局主键。
         界面上说的 #12 和 URL 里的编号都是 iid，不是 id */
      const number = item.iid
      const url = item.web_url
      if (typeof number !== 'number' || !Number.isInteger(number)) {
        throw new Error('拉取 Merge Requests 失败：缺少 iid')
      }
      if (typeof url !== 'string' || url === '') {
        throw new Error(`拉取 Merge Requests 失败：MR !${number} 缺少 web_url`)
      }

      const createdAt = toIsoOrNull(item.created_at)
      const updatedAt = toIsoOrNull(item.updated_at)
      if (createdAt === null || updatedAt === null) {
        throw new Error(`拉取 Merge Requests 失败：MR !${number} 时间字段不合法`)
      }

      const mergedAt = toIsoOrNull(item.merged_at)
      const pr: ExternalPR = {
        source: {
          platform: 'gitlab',
          external_id: `${cleanOwner}/${cleanRepo}!${number}`,
          fetched_at: fetchedAt,
        },
        number,
        title: typeof item.title === 'string' ? item.title : '',
        url,
        status: pullRequestStatus(item.state, mergedAt),
        author: userLogin(item.author, 'username'),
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

     和另外两个平台的关键差别：翻页终点必须读响应头 `x-next-page`。
     GitLab 在最后一页也可能返回正好 per_page 条，只按长度判断会
     多拉一次空页；反过来，某些实例在刚好整页时也会给出空的下页号，
     所以「有值才算有下一页」是唯一可靠的判据。

     排序参数也和另外两个平台不同：GitLab 用 order_by=updated_at
     加 sort=desc，没有 sort=updated&direction=desc 这一套（传了会被忽略，
     拿到的是默认创建时间倒序）。 */
  async fetchPullRequestPage(
    owner: string,
    repo: string,
    page: number,
    perPage: number,
  ): Promise<PullRequestPage> {
    const cleanOwner = owner.trim()
    const cleanRepo = repo.trim()
    const safePage = Number.isFinite(page) ? Math.max(1, Math.floor(page)) : 1
    /* GitLab 的 per_page 上限同样 100 */
    const safePerPage = Number.isFinite(perPage)
      ? Math.min(100, Math.max(1, Math.floor(perPage)))
      : 100

    if (!isRepoPathSegment(cleanOwner) || !isRepoPathSegment(cleanRepo)) {
      throw new Error('仓库 owner / name 不合法')
    }

    const projectPath = encodeURIComponent(`${cleanOwner}/${cleanRepo}`)
    const result = await this.get(
      `/projects/${projectPath}/merge_requests` +
        `?state=all&order_by=updated_at&sort=desc` +
        `&page=${safePage}&per_page=${safePerPage}`,
    )
    if (!result.ok) {
      if (result.status === 401 || result.status === 404) {
        throw new Error('仓库不存在或 Token 无效')
      }
      throw new Error(`拉取 Merge Requests 失败：${result.error}`)
    }

    if (!Array.isArray(result.data)) {
      throw new Error('拉取 Merge Requests 失败：响应不是数组')
    }

    /* 最后一页的 x-next-page 是空串；没有这个头（老版本 / 代理剥掉）时
       也按「到底了」处理，不能用本页条数反推 */
    const nextPage = result.headers.get('x-next-page') ?? ''

    return {
      items: parsePullRequestTrendItems(result.data, 'Merge Requests'),
      hasNext: nextPage.trim() !== '',
    }
  }

  private get(path: string): Promise<ApiResult> {
    return fetchJson(`${API_BASE}${path}`, {
      'PRIVATE-TOKEN': this.accessToken,
      Accept: 'application/json',
      'User-Agent': USER_AGENT,
    })
  }
}
