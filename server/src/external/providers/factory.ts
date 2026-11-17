import type { IExternalProvider, Platform } from '../types'
import { GiteeProvider } from './gitee.provider'
import { GithubProvider } from './github.provider'
import { GitlabProvider } from './gitlab.provider'

/* 平台 → 适配器的唯一入口（FR-13）。

   上层（设置页测试连接、添加项目的远端检测、以后的 PR 采集）只认
   IExternalProvider，不 import 具体类。这样加一个平台只需要改这里一个
   switch，而不是在每个调用点各加一个 if；也避免了「GitHub 走这条分支、
   GitLab 被漏掉」这种只在某个平台才复现的问题。

   token 为空时由各适配器的构造函数抛错：那是编码错误（调用方没先校验），
   不是远端结果，不在这里吞成返回值。 */
export function getProvider(
  platform: Platform,
  token: string
): IExternalProvider {
  switch (platform) {
    case 'github':
      return new GithubProvider(token)
    case 'gitlab':
      return new GitlabProvider(token)
    case 'gitee':
      return new GiteeProvider(token)
    default: {
      /* 类型上永远走不到：platform 是联合类型，三个 case 已经穷尽。
         运行时仍可能进来（JS 调用、库里存了脏值），所以给一个明确的错，
         而不是返回 undefined 让调用方在下一行 TypeError */
      const unreachable: never = platform
      throw new Error(`不支持的平台：${String(unreachable)}`)
    }
  }
}
