/* 项目接口的前端调用层：只负责发请求，不碰数据库。
   后端实现在 server/src/routes/projects.ts，字段以它实际返回的为准，
   两边改一处要一起改。M1 后端没配代理，先写死地址 */

/* ApiError 和 request 在 error.ts，和任务接口共用。
   要 catch 错误、按 err.field 分派的调用方从那边 import */
import { API_ORIGIN } from './config'
import { request } from './error'

const BASE_URL = `${API_ORIGIN}/api/projects`

/* 与 projects 表列名一一对应。这里刻意不转成 camelCase——
   数据库、后端 SQL、JSON 已经是这一套名字，前端再转一层，
   就多了一处「对不上」的机会，出错时很难判断是哪边的问题。

   这就是本项目的接口约定（CLAUDE.md 第八节）：
   API 响应体统一用 snake_case，请求体可以 camelCase，
   前端组件字段与响应体一致，直接用下划线字段。

   下面 CreateProjectInput 是请求体，所以它是 camelCase（repoPath），
   和上面的 Project 不是一套名字——这不是笔误 */
export interface Project {
  id: number
  name: string
  repo_path: string
  branch: string
  timezone: string
  description: string | null
  enabled: number
  created_at: string
  updated_at: string
}

/* name 和 repoPath 必填。branch / timezone 省略时后端补默认值 */
export interface CreateProjectInput {
  name: string
  repoPath: string
  branch?: string
  timezone?: string
  description?: string
}

export function getProjects(): Promise<Project[]> {
  return request<Project[]>(BASE_URL)
}

export function createProject(data: CreateProjectInput): Promise<Project> {
  return request<Project>(BASE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
}

/* 连接检查的请求体。branch 也是必填（后端对空值回 400），
   不像 CreateProjectInput 那样可选 */
export interface CheckRepoInput {
  repoPath: string
  branch: string
}

/* 这一个响应体是 camelCase，上面那条「响应体不转 camelCase」的规矩
   在它身上不适用：它不是 projects 表的行，后端返回的就是和请求体
   一一对应的这四个字段（说明见 server/src/routes/check.ts 顶部）。
   前端照抄，同样不转名字 */
export interface CheckRepoResult {
  pathAccessible: boolean
  isGitRepo: boolean
  branchExists: boolean
  /* 每项为什么没通过。界面上的短句看不懂时靠它定位，
     目前只在提示框里做兜底用
     （见 components/AddProject/Step1Connect.vue 的 applyCheckResult） */
  errors: string[]
}

/* 建项目之前先问一句「这个路径和分支能不能用」。它不落库、不改任何记录，
   所以失败了也不会留下痕迹，可以随便重试 */
export function checkProjectRepo(data: CheckRepoInput): Promise<CheckRepoResult> {
  return request<CheckRepoResult>(`${BASE_URL}/check`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
}
