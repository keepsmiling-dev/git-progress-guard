import { fetchJson, type ApiResult } from '../http'
import type {
  ConnectionResult,
  ExternalPR,
  IExternalProvider,
  RepoCheckResult,
} from '../types'
import { isRecord, isRepoPathSegment, toIsoOrNull } from '../utils'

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
        return { ok: false, error: '仓库不存在或 Token 无效' }
      }
      return { ok: false, error: result.error }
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
          : `https://gitlab.com/${cleanOwner}/${cleanRepo}`,
      default_branch: defaultBranch,
      recent_push: toIsoOrNull(payload.last_activity_at),
      /* visibility 三档：public / internal / private。
         internal 只对本实例的登录用户开放，对「私有」这个判断来说
         和 private 归到一起，不能算公开仓库 */
      private:
        payload.visibility === 'private' || payload.visibility === 'internal',
    }
  }

  /* 和 GitHub 一样，PR（GitLab 叫 MR）留到下一步；现在返回空数组，
     让上层按「这个周期没有 MR 证据」处理，不编数据 */
  async fetchPullRequests(_limit: number): Promise<ExternalPR[]> {
    return []
  }

  private get(path: string): Promise<ApiResult> {
    return fetchJson(`${API_BASE}${path}`, {
      'PRIVATE-TOKEN': this.accessToken,
      Accept: 'application/json',
      'User-Agent': USER_AGENT,
    })
  }
}
