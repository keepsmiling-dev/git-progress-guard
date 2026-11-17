import { describe, expect, it } from 'vitest'
import { getProvider } from './factory'
import { GiteeProvider } from './gitee.provider'
import { GithubProvider } from './github.provider'
import { GitlabProvider } from './gitlab.provider'

/* 工厂的价值是「平台 → 类」这张表只有一份。这里只测这张表本身，
   各适配器的请求细节在各自的 spec 里。 */

describe('getProvider', () => {
  it('三个平台各返回对应适配器', () => {
    expect(getProvider('github', 't')).toBeInstanceOf(GithubProvider)
    expect(getProvider('gitlab', 't')).toBeInstanceOf(GitlabProvider)
    expect(getProvider('gitee', 't')).toBeInstanceOf(GiteeProvider)
  })

  it('空 token 由构造函数拒绝，不静默返回一个发不出请求的实例', () => {
    expect(() => getProvider('github', '  ')).toThrow()
    expect(() => getProvider('gitlab', '')).toThrow()
    expect(() => getProvider('gitee', '')).toThrow()
  })

  it('运行时收到未知平台时抛错，而不是返回 undefined', () => {
    /* 类型上 platform 是联合类型，这里模拟绕过类型检查的调用方
       （JS 调用、库里存了脏值） */
    expect(() => getProvider('bitbucket' as never, 't')).toThrow('不支持的平台')
  })
})
