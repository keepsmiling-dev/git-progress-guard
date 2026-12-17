import type { ExternalPR, Platform, PullRequestTrendItem } from './types'

/* 外部接入层的公共工具（FR-13）。

   这里放的是「所有适配器都必须遵守、又容易各写一遍写错」的规则。
   适配器实现者调用它们，而不是自己随手拼：规则散在 GitHub / GitLab / Gitee
   三个文件里，迟早有一个漏掉，而漏掉的表现是 AI 拿到一条自相矛盾的证据。 */

export type CiStatus = ExternalPR['ci_status']

/* 外部仓库的标准 Web 地址。projects.repo_path 对外部项目存的就是这个
   完整链接，前端展示、迁移和 Provider 的兜底 html_url 都走这里，不再各处
   手拼域名。平台枚举由调用方保证合法——这里按 Platform 收窄，不会拼出
   一个未知域名的链接 */
const EXTERNAL_REPO_ORIGINS: Record<Platform, string> = {
  github: 'https://github.com',
  gitee: 'https://gitee.com',
  gitlab: 'https://gitlab.com',
}

export function buildExternalRepoUrl(platform: Platform, owner: string, repo: string): string {
  return `${EXTERNAL_REPO_ORIGINS[platform]}/${owner.trim()}/${repo.trim()}`
}

/* 外部仓库唯一性比较键：平台 + owner + repo，owner / repo 大小写不敏感。
   GitHub / GitLab / Gitee 的命名空间和仓库名都不区分大小写，同一仓库写成
   Octo/Repo 和 octo/repo 是同一个；不同平台则各自独立 */
export function externalRepoKey(platform: string, owner: string, repo: string): string {
  return `${platform.trim().toLowerCase()}:${owner.trim().toLowerCase()}/${repo.trim().toLowerCase()}`
}

/**
 * 把一个 PR / MR 的多条检查结果聚合成一个状态，取最差：
 * `failed > pending > success > none`。
 *
 * 结果不能依赖接口返回顺序——GitHub 的 check runs 和 GitLab 的 pipeline jobs
 * 顺序都不可靠，取最后一个或第一个都会随机漂。
 *
 * 入参应当是归一化后的四种值。未识别的状态（如 skipped / cancelled）按
 * 「不存在」处理：它们既不能证明失败，也不能证明通过。适配器有责任在调用前
 * 把平台原始状态映射过来，不要直接把 `error` / `canceled` 透传进来。
 */
export function aggregateCiStatus(statuses: string[]): CiStatus {
  if (statuses.includes('failed')) return 'failed'
  if (statuses.includes('pending')) return 'pending'
  if (statuses.includes('success')) return 'success'
  return 'none'
}

/**
 * 校验 PR 状态与合并时间的一致性，不满足就抛错。
 *
 * 不变式：`status === 'merged'` 等价于 `merged_at !== null`。
 * 两个方向都要查：
 * - 标了 merged 却没有合并时间 → AI 无法判断「什么时候合并的」，
 *   时间窗口里的「本周期合并」就算不出来；
 * - 没标 merged 却带着合并时间 → 状态和证据自相矛盾，报告不可追溯。
 *
 * 在适配器返回数据前调用，把错误留在接入层，不要等到前端展示或拼
 * Evidence Pack 时才发现。
 */
export function ensurePRInvariants(pr: ExternalPR): void {
  if (pr.status === 'merged' && pr.merged_at === null) {
    throw new Error(`[external] PR #${pr.number} 状态为 merged，但 merged_at 为 null`)
  }
  if (pr.status !== 'merged' && pr.merged_at !== null) {
    throw new Error(`[external] PR #${pr.number} 状态为 ${pr.status}，但 merged_at 不为 null`)
  }
}

/* ---------- 适配器共用的取值守卫 ----------

   三个平台返回的都是 unknown JSON，字段检查逐字重复了三遍。
   放这里而不是各适配器私有：GitHub 这边靠着 `typeof null === 'object'`
   踩过的坑，换个文件就会再踩一次。 */

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/* owner / repo 只允许仓库名实际会出现的字符（三个平台都适用：
   GitLab 的 namespace path、Gitee 的用户名也都在这个字符集里）。

   这不是为了「更严格更好」：两个值会被拼进 URL 路径，放行 `/`、`?`、`..`
   就能把请求指到别的接口上（GitLab 更是把 `owner/repo` 整体编码成一个
   路径段，放行 `/` 会让编码后的结果指向另一个项目）。
   encodeURIComponent 也会编码这些字符，但 `..` 不会被编码、会被 URL
   规范化掉，所以正则再挡一道 */
const REPO_SEGMENT = /^[A-Za-z0-9._-]+$/

export function isRepoPathSegment(value: string): boolean {
  return REPO_SEGMENT.test(value) && value !== '.' && value !== '..'
}

/* 平台时间统一转成 UTC ISO 8601（docs/外部接入规范.md 2.1）：
   不透传原始字符串，解析不出来就回 null，不编一个「现在」顶上 */
export function toIsoOrNull(value: unknown): string | null {
  if (typeof value !== 'string' || value === '') return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

/* 三个平台的 PR 状态映射（2026-11-17）。GitHub / Gitee 用 open / closed，
   合并了也是 closed + merged_at；GitLab 的 state 直接是 opened / merged / closed。
   统一规则：merged_at 有值就是 merged（这是不变式的强信号），
   否则 open / opened 算 open，其余一律 closed。
   不按平台把 state 里的值原样透传：上层和前端只认三档，多一个 locked
   就得在每个调用点各兜一次。 */
export function pullRequestStatus(state: unknown, mergedAt: string | null): ExternalPR['status'] {
  if (mergedAt !== null) return 'merged'
  return state === 'open' || state === 'opened' ? 'open' : 'closed'
}

/* PR / MR 里的用户对象取账号名。GitHub 是 user.login，Gitee 是 user.login，
   GitLab 是 author.username。取不到给空串而不是 null：ExternalPR.author
   是 string，界面据此显示「未知」比多一种空值类型省事 */
export function userLogin(value: unknown, field = 'login'): string {
  if (!isRecord(value)) return ''
  const name = value[field]
  return typeof name === 'string' ? name : ''
}

/* 把分支列表响应解析成分支名数组（三个平台的字段名都是 name）。
   响应不是数组或某一项缺少非空 name 时返回 null，由适配器转成 ok: false，
   不静默跳过坏数据——少一个分支会让下拉里找不到真实存在的选项 */
export function parseBranchNames(data: unknown): string[] | null {
  if (!Array.isArray(data)) return null

  const names: string[] = []
  for (const item of data) {
    if (!isRecord(item)) return null
    const name = item.name
    if (typeof name !== 'string' || name.trim() === '') return null
    names.push(name)
  }
  return names
}

/* 把一页 PR / MR 列表解析成趋势统计要的四个字段。

   三个平台的字段名这次恰好一致（id / title / created_at / updated_at），
   所以解析只写一份；平台差异留在「哪个接口、怎么翻页」那一层。
   时间统一成 UTC ISO 8601：Gitee 回的是 +08:00，直接拿去按项目时区切日
   也能算对，但存成统一坐标后，下游不需要再记「这个字段是哪来的」。

   数据不合法直接抛错而不是跳过：少一条 PR 会让这天的数偏小，
   而界面上看不出来「少了」——宁可让这次统计整体失败 */
export function parsePullRequestTrendItems(data: unknown[], label: string): PullRequestTrendItem[] {
  const items: PullRequestTrendItem[] = []

  for (const item of data) {
    if (!isRecord(item)) {
      throw new Error(`拉取 ${label} 失败：列表里有非对象元素`)
    }

    const id = item.id
    if (typeof id !== 'number' || !Number.isInteger(id)) {
      throw new Error(`拉取 ${label} 失败：缺少 id`)
    }

    const createdAt = toIsoOrNull(item.created_at)
    const updatedAt = toIsoOrNull(item.updated_at)
    if (createdAt === null || updatedAt === null) {
      throw new Error(`拉取 ${label} 失败：PR ${id} 时间字段不合法`)
    }

    items.push({
      id,
      title: typeof item.title === 'string' ? item.title : '',
      created_at: createdAt,
      updated_at: updatedAt,
    })
  }

  return items
}
