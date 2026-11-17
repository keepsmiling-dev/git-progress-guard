/* 适配器共用的 HTTP 层：GET 一个 JSON 接口，把失败折成返回值。

   GitHub / GitLab / Gitee 的鉴权方式和路径规则各不相同，但「超时怎么办、
   非 2xx 怎么报、响应不是 JSON 怎么报」是同一套。三份各写一遍的话，
   迟早有一个忘了设超时——而超时没设，fetch 会一直挂到 TCP 自己放弃，
   界面上就是「点了没反应」。

   这里只负责「发请求 + 翻译失败」，不认任何平台的字段：响应体解析出来
   是什么形状，由各适配器自己检查。

   失败一律转成返回值，不往外抛：调用方（设置页测试、添加项目检测）要的是
   「哪一步没过」，不是异常栈。只有各适配器构造函数收到空 token 时抛错——
   那是编码错误，不是远端结果。 */

/* 10 秒。正常响应在几百毫秒级，超过这个时间多半是网络挂了 */
const REQUEST_TIMEOUT_MS = 10_000

/* fetch 拿到的是未知 JSON，这里只认我们真正用到的字段。
   失败带上 status：同一句「401」在不同调用点含义不同——测试连接是
   Token 不行，仓库检测是仓库不存在或没有访问权限，由调用方各自映射 */
export type ApiResult =
  | {
      ok: true
      status: number
      data: unknown
      /* 响应头要带出去：GitLab 的分页终点只能从 x-next-page 读，
         不能靠「本页条数 < per_page」判断（最后一页可能正好装满）。
         只读、不改，交出去不影响封装 */
      headers: Headers
    }
  | { ok: false; status: number; error: string }

/* HTTP/2 下 statusText 常常是空串（Node 的 fetch 走 undici，可能协商到 h2），
   只靠 res.statusText 会拼出 "401 "。补一张常见状态码的表兜底，
   和 statusText 一样保持英文——这是原样的协议原因，不是给用户看的文案 */
const STATUS_TEXT: Record<number, string> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  422: 'Unprocessable Entity',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  502: 'Bad Gateway',
  503: 'Service Unavailable',
}

export function describeHttpError(status: number, statusText: string): string {
  const reason = statusText.trim() || STATUS_TEXT[status] || 'HTTP Error'
  return `${status} ${reason}`
}

/* 只发 GET：目前三个平台的检测接口都是读操作，铁律 5 的「只读」在
   接入层同样成立，这里不提供 method 参数，免得哪天有人传个 POST 进来。

   headers 由调用方给全（鉴权、Accept、User-Agent 各平台不同）。
   注意：Gitee 把 Token 放在 query 里，url 可能带敏感参数——本函数不打印
   url，错误信息也只带状态码，不要把 url 拼进日志。 */
export async function fetchJson(
  url: string,
  headers: Record<string, string>
): Promise<ApiResult> {
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })

    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: describeHttpError(res.status, res.statusText),
      }
    }

    try {
      /* 成功分支也带上 status：2xx 不等于 200。个别网关会用 202 /
         204 回一个没有用户对象的响应，适配器要能自己判出来。
         headers 给 GitLab 的 x-next-page 用（见 ApiResult 的说明） */
      return {
        ok: true,
        status: res.status,
        data: (await res.json()) as unknown,
        headers: res.headers,
      }
    } catch {
      return { ok: false, status: 0, error: '响应不是合法的 JSON' }
    }
  } catch (err) {
    /* AbortSignal.timeout 抛出的错误 name 是 TimeoutError，
       message 是英文的 "The operation was aborted due to timeout"，
       直接透出去在界面上没有意义 */
    if (err instanceof Error && err.name === 'TimeoutError') {
      return {
        ok: false,
        status: 0,
        error: `请求超时（${REQUEST_TIMEOUT_MS / 1000}s）`,
      }
    }
    const message = err instanceof Error ? err.message : String(err)
    return { ok: false, status: 0, error: `网络请求失败：${message}` }
  }
}
