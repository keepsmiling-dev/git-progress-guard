import type {
  ConnectionResult,
  ExternalPR,
  IExternalProvider,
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

  async fetchPullRequests(
    _owner: string,
    _repo: string,
    limit: number
  ): Promise<ExternalPR[]> {
    const list = MOCK_PRS.slice(0, Math.max(0, limit))

    // 出口统一校验：返回给上层之前就把自相矛盾的数据拦下来
    for (const pr of list) {
      ensurePRInvariants(pr)
    }

    return list
  }
}
