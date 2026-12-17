import { describe, expect, it } from 'vitest'
import type { ExternalPR } from './types'
import {
  aggregateCiStatus,
  buildExternalRepoUrl,
  ensurePRInvariants,
  externalRepoKey,
} from './utils'
import { MockProvider } from './providers/mock.provider'

/* 外部接入层的规则测试（FR-13）。只测纯函数和 Mock 适配器，不发请求。 */

describe('buildExternalRepoUrl', () => {
  it('按平台生成标准仓库链接', () => {
    expect(buildExternalRepoUrl('github', 'octo', 'repo')).toBe('https://github.com/octo/repo')
    expect(buildExternalRepoUrl('gitee', 'octo', 'repo')).toBe('https://gitee.com/octo/repo')
    expect(buildExternalRepoUrl('gitlab', 'octo', 'repo')).toBe('https://gitlab.com/octo/repo')
  })

  it('去掉 owner / repo 两侧空白', () => {
    expect(buildExternalRepoUrl('github', ' octo ', ' repo ')).toBe('https://github.com/octo/repo')
  })
})

describe('externalRepoKey', () => {
  it('平台 + owner + repo 大小写不敏感', () => {
    expect(externalRepoKey('GitHub', 'Octo', 'Repo')).toBe(
      externalRepoKey('github', 'octo', 'repo'),
    )
  })

  it('不同平台同名仓库不冲突', () => {
    expect(externalRepoKey('github', 'octo', 'repo')).not.toBe(
      externalRepoKey('gitee', 'octo', 'repo'),
    )
  })
})

describe('aggregateCiStatus', () => {
  it('包含 failed 时返回 failed，优先级最高', () => {
    expect(aggregateCiStatus(['success', 'pending', 'failed'])).toBe('failed')
    expect(aggregateCiStatus(['failed', 'success'])).toBe('failed')
  })

  it('没有 failed 但有 pending 时返回 pending，优先于 success', () => {
    expect(aggregateCiStatus(['success', 'pending'])).toBe('pending')
    expect(aggregateCiStatus(['pending', 'success', 'success'])).toBe('pending')
  })

  it('全是 success 时返回 success', () => {
    expect(aggregateCiStatus(['success'])).toBe('success')
    expect(aggregateCiStatus(['success', 'success'])).toBe('success')
  })

  it('空数组返回 none', () => {
    expect(aggregateCiStatus([])).toBe('none')
  })

  it('未识别的状态按不存在处理，不能当成通过', () => {
    expect(aggregateCiStatus(['skipped', 'cancelled'])).toBe('none')
    expect(aggregateCiStatus(['skipped', 'success'])).toBe('success')
    expect(aggregateCiStatus(['skipped', 'failed'])).toBe('failed')
  })
})

describe('ensurePRInvariants', () => {
  const base: ExternalPR = {
    source: {
      platform: 'github',
      external_id: 'pr:1',
      fetched_at: '2026-11-16T08:00:00.000Z',
    },
    number: 1,
    title: 'demo',
    url: 'https://github.com/example/repo/pull/1',
    status: 'open',
    author: 'paddie',
    ci_status: 'none',
    created_at: '2026-11-15T08:00:00.000Z',
    updated_at: '2026-11-16T08:00:00.000Z',
    merged_at: null,
  }

  it('merged 且 merged_at 有值时通过', () => {
    expect(() =>
      ensurePRInvariants({
        ...base,
        status: 'merged',
        merged_at: '2026-11-16T09:00:00.000Z',
      }),
    ).not.toThrow()
  })

  it('非 merged 且 merged_at 为 null 时通过', () => {
    expect(() => ensurePRInvariants(base)).not.toThrow()
  })

  it('merged 但 merged_at 为 null 时抛错', () => {
    expect(() => ensurePRInvariants({ ...base, status: 'merged', merged_at: null })).toThrow(
      /merged_at/,
    )
  })

  it('非 merged 但 merged_at 有值时抛错', () => {
    expect(() =>
      ensurePRInvariants({
        ...base,
        status: 'closed',
        merged_at: '2026-11-16T09:00:00.000Z',
      }),
    ).toThrow(/merged_at/)
  })
})

describe('MockProvider', () => {
  it('testConnection 返回 ok', async () => {
    await expect(new MockProvider().testConnection()).resolves.toEqual({
      ok: true,
    })
  })

  it('返回的数据全部满足 PR 不变式和时间格式约定', async () => {
    const prs = await new MockProvider().fetchPullRequests('example', 'repo', 10)

    expect(prs.length).toBeGreaterThanOrEqual(1)
    for (const pr of prs) {
      expect(() => ensurePRInvariants(pr)).not.toThrow()
      expect(pr.url).toMatch(/^https:\/\//)
      expect(pr.source.external_url).toBeUndefined()
      for (const time of [pr.created_at, pr.updated_at, pr.merged_at]) {
        if (time !== null) {
          expect(time).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
        }
      }
    }
  })

  it('遵守 limit', async () => {
    const provider = new MockProvider()
    await expect(provider.fetchPullRequests('example', 'repo', 0)).resolves.toEqual([])
    expect((await provider.fetchPullRequests('example', 'repo', 1)).length).toBe(1)
  })
})
