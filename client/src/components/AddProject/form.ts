/* 第 1 步表单的形状。容器存这份数据、Step1Connect 改它，两边必须对同一个
   类型。写在任何一个组件里，另一边都得反过来 import 组件——
   组件互相 import 之后，拆分的边界就没了 */

import { DEFAULT_TIMEZONE } from '@/utils/cron'

export interface ProjectForm {
  name: string
  /* 本地仓库用这一条（绝对路径）。外部托管平台改成 Owner / Repo 两段，
     三个字段各自只被一种接入方式写入，切换时一起清空 */
  repoPath: string
  repoOwner: string
  repoName: string
  branch: string
  /* 项目时区（IANA 名）。两种接入方式共用，创建时随请求体提交；
     默认值以 cron.ts 的 DEFAULT_TIMEZONE 为准 */
  timezone: string
  description: string
}

/* 后端不传 branch 时补的默认值（见 client/src/api/projects.ts 的
   CreateProjectInput，以及 projects 表里 branch 的建表默认值）。
   容器拿它当表单初始值、Step1Connect 拿它当分支列表的第一项，
   两处不能各写一遍 'main'——改的时候必漏一处 */
export const DEFAULT_BRANCH = 'main'

/* 表单初始时区。再导出一次，让容器不必为了一个默认值多 import 一个工具模块；
   值仍只有 cron.ts 一个来源 */
export const DEFAULT_PROJECT_TIMEZONE = DEFAULT_TIMEZONE
