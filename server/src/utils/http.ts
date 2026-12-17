import type { Response } from 'express'
import { db } from '../db'

/* HTTP 层的公共零件：错误响应、请求体文本字段、路径参数解析、项目存在性守卫。

   为什么放 utils/ 而不是 routes/：这里没有一个 router，也不对应任何
   一个资源。CLAUDE.md 第八节说「路由放 server/src/routes/，每个资源一个
   文件」，这几段不属于任何资源，塞进哪个路由文件都会让别的路由反向 import，
   形成路由之间的横向依赖（toSnapshotResponse 原先就是这么长在
   snapshots.ts 上的，reviews.ts 得反过来 import 它）。
   见 docs/决策记录.md「2026-10-16 抽公共模块」。 */

/* 400 一律带 field，指名是哪个字段有问题。
   前端靠它把错误钉到对应的输入框下面，不去猜中文文案——
   文案改一个字，猜法就静默失效了。
   500 不带：那是服务端自己的问题，改哪个输入框都没用。

   field 是选填的：现在的调用点全都指名了字段，留成选填是为了
   「整个请求不成立、但对不上某一个输入框」这类情况有个出口。

   这个函数只发响应、不中断流程，调用方发完必须自己 return：
   Express 不像 Koa 那样停在这儿，漏了 return 会在 400 之后
   接着往下跑到 insert，结果是「前端收到 400，库里多了一行」 */
export function badRequest(res: Response, message: string, field?: string): void {
  res.status(400).json(field ? { error: message, field } : { error: message })
}

/* 请求体里的文本字段：非字符串、空串、只有空白一律当「没填」，返回 null。

   toNullableText 和 toRequiredText 的函数体完全一样，分成两个名字：
   「没填」在选填字段上是个合法状态，在必填字段上是个错误，
   调用点光看用哪个名字就知道拿到 null 之后该存 NULL 还是回 400——
   比同一个名字加一行注释便宜，也不会随时间漂成两种语义。

   非字符串不报 400：选填字段（due_date / done_criteria）既不参与计算
   也不参与判断，为一个写错类型的花括号打断整次保存不值得；
   必填字段那边拿到的也是 null，照样走到 400，兜得住 */
export function toNullableText(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed === '' ? null : trimmed
}

/* 必填版：空或非字符串返回 null，由调用方判断后回 400 带 field。
   存进库的值和 toNullableText 完全一致，区别只在调用点的意图 */
export function toRequiredText(value: unknown): string | null {
  return toNullableText(value)
}

/* 路径参数和请求体里的 id 都是字符串，转成数字再用。
   正整数以外（非数字、0、负数、小数）一律 null：id 是自增主键、从 1 开始，
   其余值不可能对应任何一行，与其拿去查一次库，不如直接当「不存在」。

   参数类型是 unknown 而不是 string：调用方不止传路径参数，
   tasks.ts 的 resolveMilestone 传进来的是请求体里的任意值，
   收窄成 string 的话那边得先自己判断一遍类型 */
export function parseId(value: unknown): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null
  const n = Number(value)
  return Number.isInteger(n) && n > 0 ? n : null
}

/* 项目里各路由用得上的几列。不 SELECT *：
   这里只回答「项目在不在」，review 那条路径顺带要个 repo_path 去采集，
   报告接口要 name（副标题显示「项目 · 审查方式 · 生成时间」）和 timezone
   （界面上的时间按项目时区展示，铁律 9），多取的列没人读，改表时还得跟着看。

   timezone 可能为 NULL（老库的行），调用方退回浏览器本地时区 */
export interface ProjectRef {
  id: number
  name: string
  repo_path: string
  timezone: string | null
  /* 非 null 表示外部平台项目：repo_path 存的是 owner/repo，不是本地路径，
     请求时现跑 git 的接口必须据此拒绝，不能拿它去 -C */
  external_platform: string | null
}

export const selectProjectById = db.prepare(
  'SELECT id, name, repo_path, timezone, external_platform FROM projects WHERE id = ?',
)

/* 项目不存在就回 404 并返回 null，调用方写成：

     const project = requireProject(res, parseId(req.params.projectId))
     if (!project) return

   404 在这里发，而不是把判断结果返回给调用方自己去发：
   这条守卫有六处调用点，各写一遍的话改文案要改六处，
   总有一条会漏。res 显式传进来，是为了让「这个函数会写响应」
   在调用那一行就看得见。

   projectId 允许传 null（parseId 解析失败的产物），省掉调用方
   那次 `projectId === null ||` 的短路——「id 不合法」和「id 合法但
   查不到」都是「这个项目不存在」，回给前端的东西一模一样，
   没有理由在调用方分成两条路。

   项目不存在回 404 而不是空数组 / 全 0 统计：空结果看着像
   「这个项目还没建任务」，和「projectId 传错了」长得一模一样，
   前端分不出哪个是哪个，错了也不会有人发现（同 stats.ts / snapshots.ts） */
export function requireProject(res: Response, projectId: number | null): ProjectRef | null {
  const project =
    projectId === null ? undefined : (selectProjectById.get(projectId) as ProjectRef | undefined)

  if (!project) {
    res.status(404).json({ error: '项目不存在' })
    return null
  }

  return project
}
