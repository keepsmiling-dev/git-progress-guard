/* 项目接口的前端调用层：只负责发请求，不碰数据库。
   后端实现在 server/src/routes/projects.ts，字段以它实际返回的为准，
   两边改一处要一起改。M1 后端没配代理，先写死地址 */

const BASE_URL = 'http://localhost:3000/api/projects'

/* 与 projects 表列名一一对应。这里刻意不转成 camelCase——
   数据库、后端 SQL、JSON 已经是这一套名字，前端再转一层，
   就多了一处「对不上」的机会，出错时很难判断是哪边的问题 */
export interface Project {
  id: number
  name: string
  repo_path: string
  branch: string
  timezone: string
  /* 选填说明。后端存的是 SQLite 的 NULL，所以是 string | null，
     不是可选属性——这一列每个项目都有，只是值可能是空 */
  description: string | null
  enabled: number
  created_at: string
  updated_at: string
}

/* 只有 name 和 repoPath 必填。branch / timezone 省略时后端补默认值
   （main / Asia/Shanghai），所以前端不填也行，不用传空串占位。
   description 同样是选填：省略和后端把空串转成 NULL 的结果一样，
   都存 NULL */
export interface CreateProjectInput {
  name: string
  repoPath: string
  branch?: string
  timezone?: string
  description?: string
}

/* 接口错误。

   单独一个类而不是往 Error 上挂属性，是为了让调用方能用 instanceof 判断，
   也把「哪些错误带字段信息」这件事写进类型里。
   后端 400 会带 field（见 server/src/routes/projects.ts），
   前端据此把错误钉到对应的输入框下面，不用去猜中文文案——
   文案改一个字，猜法就静默失效了。

   500 和网关错误没有 field：那是服务端自己的问题，改哪个输入框都没用 */
export class ApiError extends Error {
  field?: string

  /* field 可选：解析失败、500、非 JSON 响应都只有 message */
  constructor(message: string, field?: string) {
    super(message)
    /* 名字固定写死，不用 this.constructor.name：
       打包压缩后类名会变，日志里就认不出来了 */
    this.name = 'ApiError'
    this.field = field
  }
}

/* 后端出错返回 { error: "..." }，但网关错误等情况可能返回 HTML，
   所以解析失败时退回状态码——不能让「解析响应体」的异常
   盖掉真正的错误原因 */
async function toError(res: Response): Promise<Error> {
  try {
    const body = (await res.json()) as { error?: unknown; field?: unknown }
    if (typeof body?.error === 'string' && body.error) {
      /* field 只认非空字符串，其余（缺失、null、数字）一律当没有。
         它是个自由字符串，这里不做白名单——认不出的 field
         由调用方落到「通用错误」分支，消息不会丢 */
      const field =
        typeof body.field === 'string' && body.field ? body.field : undefined
      return new ApiError(body.error, field)
    }
  } catch {
    // 响应体不是 JSON，按状态码处理
  }
  return new Error(`请求失败：HTTP ${res.status}`)
}

/* POST 成功返回 201、GET 返回 200，所以只判断 res.ok（200–299），
   不写死某个具体状态码 */
async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init)
  if (!res.ok) {
    throw await toError(res)
  }
  return res.json() as Promise<T>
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
