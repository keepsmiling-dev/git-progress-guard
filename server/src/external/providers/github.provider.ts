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

    if (!isRepoPathSegment(cleanOwner) || !isRepoPathSegment(cleanRepo)) {
      return { ok: false, error: '仓库 owner / name 不合法' }
    }

    const result = await this.get(
      `/repos/${encodeURIComponent(cleanOwner)}/${encodeURIComponent(cleanRepo)}`,
    )
    if (!result.ok) {
      /* 401 / 404 合并成同一句话，是因为它们在用户视角是同一件事：
         要么仓库写错了，要么 Token 无效 / 无权访问。GitHub 对私有仓库
         的无权限访问也回 404，不泄露仓库是否存在，这里顺着这个语义。
         其余状态码保留协议原因（403 多为限流、5xx 是远端故障） */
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
          : buildExternalRepoUrl('github', cleanOwner, cleanRepo),
      default_branch: defaultBranch,
      recent_push: toIsoOrNull(payload.pushed_at),
      private: payload.private === true,
    }
  }

  /* GET /repos/{owner}/{repo}/branches/{branch}：分支存在回 200，
     不存在回 404。分支名含 `/` 时必须整段编码（feature/x → feature%2Fx），
     否则请求会打到另一个路由。404 也可能是 Token 失去仓库权限，
     平台不区分这两种情况，调用方按「分支不存在」提示 */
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
     只取第一页（最多 100 个）；下拉里 100 个分支已经足够可选，
     不为了极少数超大仓库再翻页拖慢打开弹窗。 */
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

     不逐个 PR 再请求一次检查状态（CI）：那会让一次审查变成 1 + limit 次
     请求，GitHub 未认证 60 次/小时、认证 5000 次/小时，很容易把额度
     花在一个界面上根本不显示的字段上。ci_status 先填 'none'，
     表示「本次没有采集检查状态」，不是「检查通过」。

     状态映射：merged_at 有值 → merged；否则 state=open → open；
     其余（closed / 已合并但平台没给 merged_at）→ closed。
     出口逐条 ensurePRInvariants：状态和 merged_at 自相矛盾的数据
     不能让它流到 AI 和界面。 */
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
      /* 401 / 404 和 checkRepo 同一口径：对用户就是「仓库不存在或无权限」。
         这里抛错而不是返回错误对象——fetchPullRequests 的契约是数组，
         审查流程收到异常会落 failed 快照并记原因 */
      if (result.status === 401 || result.status === 404) {
        throw new Error('仓库不存在或 Token 无效')
      }
      throw new Error(`拉取 Pull Requests 失败：${result.error}`)
    }

    if (!Array.isArray(result.data)) {
      throw new Error('拉取 Pull Requests 失败：响应不是数组')
    }

    /* 同一次拉取共用一个 fetched_at：逐条 new Date() 会得到几十个
       相差几毫秒的时刻，读起来像「这些 PR 是在不同时间看到的」 */
    const fetchedAt = new Date().toISOString()
    const prs: ExternalPR[] = []

    for (const item of result.data.slice(0, perPage)) {
      if (!isRecord(item)) {
        throw new Error('拉取 Pull Requests 失败：列表里有非对象元素')
      }

      const number = item.number
      const url = item.html_url
      if (typeof number !== 'number' || !Number.isInteger(number)) {
        throw new Error('拉取 Pull Requests 失败：缺少 number')
      }
      if (typeof url !== 'string' || url === '') {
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
          platform: 'github',
          /* 平台内唯一：owner/repo#number。只有 number 的话，
             不同仓库的 #12 在同一个证据列表里分不清 */
          external_id: `${cleanOwner}/${cleanRepo}#${number}`,
          fetched_at: fetchedAt,
        },
        number,
        title: typeof item.title === 'string' ? item.title : '',
        url,
        status: pullRequestStatus(item.state, mergedAt),
        author: userLogin(item.user),
        /* 本次不采集 CI 状态（见上面的说明），'none' 表示未知 */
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
     一次只取一页，翻不翻下一页由调用方决定——趋势接口要并发拉前两页，
     所以这里不能自己内部循环。

     GitHub 的翻页信号在 Link 头里，但解析它要处理 rel="next" 的引号、
     相对地址和最后一页省略 next 的写法；按「本页条数是否等于 per_page」
     判断已经够用（一页没装满就说明后面没了），少一套要维护的解析 */
  async fetchPullRequestPage(
    owner: string,
    repo: string,
    page: number,
    perPage: number,
  ): Promise<PullRequestPage> {
    const cleanOwner = owner.trim()
    const cleanRepo = repo.trim()
    const safePage = Number.isFinite(page) ? Math.max(1, Math.floor(page)) : 1
    /* 100 是 GitHub 的上限，超过会被无声地截到 100，
       而 hasNext 就会按错的 per_page 比较，误判成「还有下一页」 */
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
      if (result.status === 401 || result.status === 404) {
        throw new Error('仓库不存在或 Token 无效')
      }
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
