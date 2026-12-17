/* 接口层的公共部分：发请求、判失败、造错误。projects.ts 和 tasks.ts 都用它。

   抽出来是因为 tasks.ts 也要用——留在 projects.ts 里的话，
   任务接口就得反过来 import 项目接口，两个资源文件互相依赖，
   删掉其中一个另一个就断。资源文件之间不该有这种关系。

   文件名取 error.ts：对外的主角是 ApiError。
   toError 和 request 是造出它的那条链（request 判失败 → toError 解析 → 造 ApiError），
   拆成两个文件就得互相 import，没有好处 */

/* 接口错误。

   单独一个类而不是往 Error 上挂属性，是为了让调用方能用 instanceof 判断，
   也把「哪些错误带字段信息」这件事写进类型里。
   后端 400 会带 field（见 server/src/routes/projects.ts），
   前端据此把错误钉到对应的输入框下面，不用去猜中文文案——
   文案改一个字，猜法就静默失效了。

   500 和网关错误没有 field：那是服务端自己的问题，改哪个输入框都没用 */
export class ApiError extends Error {
  field?: string
  /* HTTP 状态码。绝大多数调用方只看 message 就够了，只有需要按状态码
     走不同分支的地方来读它——目前是手动审查的 409（定时任务正在跑同一个项目），
     那一格不该显示成错误，而要换成一句「请稍候」。
     不靠 message 文案判断：后端改一个字，判断就静默失效了（同 field 的理由） */
  status?: number

  /* 业务错误码。后端 422 等业务错误会带 code（如 CREDENTIAL_DECRYPT_FAILED），
     调用方按 code 判断，不依赖中文文案（改一个字判断就静默失效了） */
  code?: string

  /* field / status / code 都可选：解析失败、网关错误这类响应只有 message */
  constructor(message: string, field?: string, status?: number, code?: string) {
    super(message)
    /* 名字固定写死，不用 this.constructor.name：
       打包压缩后类名会变，日志里就认不出来了 */
    this.name = 'ApiError'
    this.field = field
    this.status = status
    this.code = code
  }
}

/* 后端出错返回 { error: "..." }，但网关错误等情况可能返回 HTML，
   所以解析失败时退回状态码——不能让「解析响应体」的异常
   盖掉真正的错误原因 */
export async function toError(res: Response): Promise<Error> {
  try {
    const body = (await res.json()) as { error?: unknown; field?: unknown; code?: unknown }
    if (typeof body?.error === 'string' && body.error) {
      /* field / code 只认非空字符串，其余（缺失、null、数字）一律当没有。
         field 是个自由字符串，这里不做白名单——认不出的 field
         由调用方落到「通用错误」分支，消息不会丢 */
      const field = typeof body.field === 'string' && body.field ? body.field : undefined
      const code = typeof body.code === 'string' && body.code ? body.code : undefined
      return new ApiError(body.error, field, res.status, code)
    }
  } catch {
    // 响应体不是 JSON，按状态码处理
  }
  /* 解析不出响应体时不造 ApiError：它不是后端给的业务错误，
     而是一段看不懂的响应。状态码照样塞进 message，日志里能看出来 */
  return new Error(`请求失败：HTTP ${res.status}`)
}

/* POST 成功返回 201、GET 返回 200，所以只判断 res.ok（200–299），
   不写死某个具体状态码 */
export async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init)
  if (!res.ok) {
    throw await toError(res)
  }
  return res.json() as Promise<T>
}
