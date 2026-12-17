import type {
  BranchCheckResult,
  BranchListResult,
  ConnectionResult,
  ExternalPR,
  IExternalProvider,
  PullRequestPage,
  RepoCheckResult,
} from '../types'
import { ensurePRInvariants } from '../utils'

/* Mock 适配器：不请求任何远端，只用来打通上层链路和写测试（FR-13）。

   它同时也是一份「合规样例」：时间全是 UTC ISO 8601，PR 内部提供 url 时
   source.external_url 留空，merged 状态和 merged_at 同生共死。
   新写 GitHub / GitLab 适配器时可以照着这个形状对齐。

   fetched_at 用固定时刻而不是 new Date()：Mock 的意义是可重复，
   同一份输入每次跑出不同时间，测试就没法断言了。 */

const FIXED_NOW = '2026-11-16T08:00:00.000Z'

const MOCK_PRS: ExternalPR[] = [
  {
    source: {
      platform: 'github',
      external_id: 'pr:12',
      // PR 内部已有 url，这里按约定留空
      fetched_at: FIXED_NOW,
    },
    number: 12,
    title: 'feat: 接入外部数据源',
    url: 'https://github.com/example/repo/pull/12',
    status: 'merged',
    author: 'paddie',
    ci_status: 'success',
    created_at: '2026-11-12T02:10:00.000Z',
    updated_at: '2026-11-14T09:30:00.000Z',
    merged_at: '2026-11-14T09:30:00.000Z',
  },
  {
    source: {
      platform: 'github',
      external_id: 'pr:15',
      fetched_at: FIXED_NOW,
    },
    number: 15,
    title: 'fix: 修正审查窗口边界',
    url: 'https://github.com/example/repo/pull/15',
    status: 'open',
    author: 'paddie',
    ci_status: 'pending',
    created_at: '2026-11-15T11:00:00.000Z',
    updated_at: '2026-11-16T07:45:00.000Z',
    merged_at: null,
  },
]

export class MockProvider implements IExternalProvider {
  async testConnection(): Promise<ConnectionResult> {
    return { ok: true }
  }

  /* 恒真的仓库探测：返回一份形状完整的数据，让添加项目的外部流程
     在没接真实平台时也能走通。数量、分支名都是固定值，测试可断言 */
  async checkRepo(owner: string, repo: string): Promise<RepoCheckResult> {
    return {
      ok: true,
      full_name: `${owner}/${repo}`,
      html_url: `https://github.com/${owner}/${repo}`,
      default_branch: 'main',
      recent_push: FIXED_NOW,
      private: false,
    }
  }

  /* 不请求远端，恒认分支存在——Mock 只用于打通链路和测试 */
  async branchExists(_owner: string, _repo: string, _branch: string): Promise<BranchCheckResult> {
    return { ok: true, exists: true }
  }

  /* 固定的一份分支列表，覆盖默认分支和常见分支，供测试断言 */
  async listBranches(_owner: string, _repo: string): Promise<BranchListResult> {
    return { ok: true, branches: ['main', 'develop', 'release'] }
  }

  async fetchPullRequests(_owner: string, _repo: string, limit: number): Promise<ExternalPR[]> {
    const list = MOCK_PRS.slice(0, Math.max(0, limit))

    // 出口统一校验：返回给上层之前就把自相矛盾的数据拦下来
    for (const pr of list) {
      ensurePRInvariants(pr)
    }

    return list
  }

  /* 分页版：把同一份固定数据按 page / perPage 切片，行为尽量贴近真实适配器
     （页码越界返回空数组，hasNext 按「还有没有下一条」算），
     让趋势接口的翻页逻辑可以在没有网络的情况下测 */
  async fetchPullRequestPage(
    _owner: string,
    _repo: string,
    page: number,
    perPage: number,
  ): Promise<PullRequestPage> {
    const safePage = Number.isFinite(page) ? Math.max(1, Math.floor(page)) : 1
    const safePerPage = Number.isFinite(perPage) ? Math.max(1, Math.floor(perPage)) : 100
    const start = (safePage - 1) * safePerPage
    const items = MOCK_PRS.slice(start, start + safePerPage).map((pr) => ({
      id: pr.number,
      title: pr.title,
      created_at: pr.created_at,
      updated_at: pr.updated_at,
    }))

    return { items, hasNext: start + safePerPage < MOCK_PRS.length }
  }
}
