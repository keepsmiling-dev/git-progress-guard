import { describe, expect, it } from 'vitest'
import { buildExternalRepoUrl, externalRepoUrlOf } from '@/utils/externalRepo'

describe('buildExternalRepoUrl', () => {
  it('按平台生成完整仓库链接', () => {
    expect(buildExternalRepoUrl('github', 'octo', 'repo')).toBe('https://github.com/octo/repo')
    expect(buildExternalRepoUrl('gitee', 'octo', 'repo')).toBe('https://gitee.com/octo/repo')
    expect(buildExternalRepoUrl('gitlab', 'octo', 'repo')).toBe('https://gitlab.com/octo/repo')
  })

  it('信息不完整或平台未知时返回空串', () => {
    expect(buildExternalRepoUrl('github', '', 'repo')).toBe('')
    expect(buildExternalRepoUrl('unknown', 'octo', 'repo')).toBe('')
    expect(buildExternalRepoUrl(null, 'octo', 'repo')).toBe('')
  })
})

describe('externalRepoUrlOf', () => {
  it('优先用绑定三列生成链接，缺失时回退 repo_path 里的完整链接', () => {
    expect(
      externalRepoUrlOf({
        external_platform: 'github',
        repo_owner: 'octo',
        repo_name: 'repo',
        repo_path: 'https://github.com/old/name',
      }),
    ).toBe('https://github.com/octo/repo')

    expect(
      externalRepoUrlOf({
        external_platform: null,
        repo_owner: null,
        repo_name: null,
        repo_path: 'https://github.com/octo/repo',
      }),
    ).toBe('https://github.com/octo/repo')

    expect(
      externalRepoUrlOf({
        external_platform: 'github',
        repo_owner: null,
        repo_name: null,
        repo_path: 'octo/repo',
      }),
    ).toBe('')
  })
})
