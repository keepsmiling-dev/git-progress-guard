/* 模型适配器：只负责把两段 prompt 发出去、把模型返回的文本拿回来。

   这里不做任何业务判断——JSON 能不能解析、字段全不全、引用在不在白名单，
   都由 agent/evaluate.ts 和 validate.ts 负责（规范 4.1 的三道闸门）。
   适配器只认传输层的事实：没配 key、超时、非 2xx、响应体里没有 content。

   Ollama 适配器将来并列放这里（规范五节的目录安排），共用同一个签名，
   evaluate.ts 换实现不用改调用点 */

const a:number = 'string'


const ENDPOINT = 'https://api.deepseek.com/chat/completions'
const TIMEOUT_MS = 30_000

/** 落库的 reviews.model_id 用同一个值，别处不再抄一遍模型名 */
export const MODEL_ID = 'deepseek-chat'

/* 超时单独一个类型：规范 4.3 规定超时不重试，调用方要能把它和
   「请求本身有问题」分开，而不是去 match 错误文案 */
export class LLMTimeoutError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'LLMTimeoutError'
  }
}

interface ChatCompletionResponse {
  choices?: Array<{ message?: { content?: string | null } }>
}

/** 返回模型输出的原始文本，调用方自己决定怎么解析 */
export async function callLLM(
  systemPrompt: string,
  userPrompt: string
): Promise<string> {
  const apiKey = process.env.LLM_API_KEY
  if (!apiKey) {
    throw new Error('LLM_API_KEY 未配置，检查项目根目录的 .env')
  }

  let response: Response
  try {
    response = await fetch(ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: MODEL_ID,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        temperature: 0,
        response_format: { type: 'json_object' },
        stream: false,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch (err) {
    /* 超时单独报：规范 4.3 规定超时不重试，错误文案要让调用方看得出
       是「等太久」而不是「网络断了」，两者的处理不一样 */
    if (err instanceof Error && err.name === 'TimeoutError') {
      throw new LLMTimeoutError(`模型调用超时（${TIMEOUT_MS / 1000} 秒）`)
    }
    throw new Error(`模型调用失败：${err instanceof Error ? err.message : String(err)}`)
  }

  /* 先拿文本再解析：错误响应体不是 JSON 时，JSON.parse 的报错会盖掉
     服务端真正返回的错误码和说明 */
  const text = await response.text()

  if (!response.ok) {
    // 截断后再拼：错误体可能很长，也可能回显请求内容
    throw new Error(`模型返回 HTTP ${response.status}：${text.slice(0, 300)}`)
  }

  let body: ChatCompletionResponse
  try {
    body = JSON.parse(text) as ChatCompletionResponse
  } catch {
    throw new Error(`模型响应不是 JSON：${text.slice(0, 300)}`)
  }

  const content = body.choices?.[0]?.message?.content
  if (typeof content !== 'string' || content.trim() === '') {
    throw new Error('模型响应里没有 content')
  }

  return content
}
