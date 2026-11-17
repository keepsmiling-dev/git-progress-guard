import { fetchJson, type ApiResult } from '../http'
import type {
  ConnectionResult,
  ExternalPR,
  IExternalProvider,
  RepoCheckResult,
} from '../types'
import { isRecord, isRepoPathSegment, toIsoOrNull } from '../utils'

/* GitHub REST API 适配器（FR-13）。

   只依赖 Node 自带的 fetch（Node 18+ 全局可用），不引入 axios 之类的
   新依赖。请求头三件套缺一不可：
   - Authorization: Bearer —— 访问私有仓库和抬高速率上限靠它；
   - Accept: application/vnd.github+json —— 固定 API 版本，避免哪天
     默认版本变了、字段悄悄多一层嵌套；
   - User-Agent —— GitHub 对没有 UA 的请求直接回 403，而错误文案和
     真正的原因（token 有问题）对不上，排查会绕远路。

   失败一律转成 `{ ok: false, error }` 返回，不往外抛：调用方（设置页
   测试、添加项目检测）要的是「哪一步没过」，不是异常栈。只有构造函数
   收到空 token 时抛错——那是编码错误，不是远端结果。 */

const API_BASE = 'https://api.github.com'
const USER_AGENT = 'GitProgressGuard'


export class GithubProvider implements IExternalProvider {
  private readonly accessToken: string

  constructor(accessToken: string) {
    const token = typeof accessToken === 'string' ? accessToken.trim() : ''
    if (!token) {
      throw new Error('[external] GithubProvider 需要非空的 access_token')
    }
    this.accessToken = token
  }

  /* GET /user：唯一能同时回答「Token 有效吗」和「Token 属于谁」的接口。
     返回的 login 是平台认定的账号名，调用方直接存它，不信用户手填的
     字符串——手填的值和 Token 之间没有任何绑定关系。

     只有 401 才叫「Token 无效或已过期」；超时、429 限流、5xx 是另一回事，
     把它们也说成 Token 过期，用户会去重新生成一个本来没问题的 Token，
     真正的故障反而被掩盖 */
  async testConnection(): Promise<ConnectionResult> {
    const result = await this.get('/user')
    if (!result.ok) {
      if (result.status === 401) return { ok: false, error: 'Token 无效或已过期' }
      return { ok: false, error: result.error }
    }

    if (!isRecord(result.data)) {
      return { ok: false, error: '响应格式不正确：不是 JSON 对象' }
    }
    const login = result.data.login
    if (typeof login !== 'string' || login === '') {
      return { ok: false, error: '响应格式不正确：缺少 login' }
    }

    return { ok: true, username: login }
  }

  /* 添加项目之前探一次仓库：存在吗、有权限吗、默认分支是什么。
     私有仓库无权限时 GitHub 也回 404（不泄露仓库是否存在），
     所以 404 对用户的含义是「不存在或当前 Token 无权访问」。 */
  async checkRepo(owner: string, repo: string): Promise<RepoCheckResult> {
    const cleanOwner = owner.trim()
    const cleanRepo = repo.trim()

    if (
      !isRepoPathSegment(cleanOwner) ||
      !isRepoPathSegment(cleanRepo)
    ) {
      return { ok: false, error: '仓库 owner / name 不合法' }
    }

    const result = await this.get(
      `/repos/${encodeURIComponent(cleanOwner)}/${encodeURIComponent(cleanRepo)}`
    )
    if (!result.ok) {
      /* 401 / 404 合并成同一句话，是因为它们在用户视角是同一件事：
         要么仓库写错了，要么 Token 无效 / 无权访问。GitHub 对私有仓库
         的无权限访问也回 404，不泄露仓库是否存在，这里顺着这个语义。
         其余状态码保留协议原因（403 多为限流、5xx 是远端故障） */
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
          : `https://github.com/${cleanOwner}/${cleanRepo}`,
      default_branch: defaultBranch,
      recent_push: toIsoOrNull(payload.pushed_at),
      private: payload.private === true,
    }
  }

  /* 下一步实现：GET /repos/{owner}/{repo}/pulls + 每个 PR 的检查状态。
     现在返回空数组，让上层按「这个周期没有 PR 证据」处理，不编数据。 */
  async fetchPullRequests(_limit: number): Promise<ExternalPR[]> {
    return []
  }

  /* 超时、非 2xx、非 JSON 的处理在 ../http.ts，三个适配器共用一份：
     各写一遍的话，改了一个忘了另外两个，三处行为就会悄悄分叉 */
  private get(path: string): Promise<ApiResult> {
    return fetchJson(`${API_BASE}${path}`, {
      Authorization: `Bearer ${this.accessToken}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': USER_AGENT,
    })
  }
}
