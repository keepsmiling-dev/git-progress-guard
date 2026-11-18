/* 独立测试脚本：手动跑一次「pack → prompt → 模型 → 解析 → 校验」。

   只为在终端看模型最新的输出，**不写数据库**：reviews / prompt_versions
   一概不碰，失败了也不留痕。真正的评估入口是 agent/evaluate.ts，
   那个才会落库和重试。

   用法：npm run test:prompt [projectId]（默认 1） */
import 'dotenv/config'
import { callLLM } from '../agent/adapter'
import { enrichActionItems } from '../agent/enrich'
import { buildEvidencePack } from '../agent/pack'
import { buildSystemPrompt, buildUserPrompt } from '../agent/prompt'
import { validateEvaluation } from '../agent/validate'

const RESET = '\x1b[0m'
const RED = '\x1b[31m'
const GREEN = '\x1b[32m'

/* 模型偶尔把 JSON 包在 ```json 围栏里、或前后带寒暄。
   先原样试，再剥围栏，最后退到第一个 { 和最后一个 }：
   测试脚本的目的是看清模型到底吐了什么，别因为一层围栏就判失败 */
function tryParseJson(raw: string): unknown | undefined {
  const candidates = [
    raw.trim(),
    raw
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/, ''),
  ]

  const first = raw.indexOf('{')
  const last = raw.lastIndexOf('}')
  if (first !== -1 && last > first) candidates.push(raw.slice(first, last + 1))

  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate) as unknown
    } catch {
      // 换下一种候选形式
    }
  }

  return undefined
}

function fail(message: string): never {
  console.error(`${RED}✗ ${message}${RESET}`)
  process.exit(1)
}

async function main(): Promise<void> {
  const arg = process.argv[2] ?? '1'
  const projectId = Number(arg)
  if (!Number.isInteger(projectId) || projectId <= 0) {
    fail(`projectId 必须是正整数，收到：${arg}`)
  }

  console.log(`读取项目 ${projectId} 的 Evidence Pack…`)
  const pack = await buildEvidencePack(projectId)

  /* 先打 data_scope 再请求模型：包组装失败 / 模型调不通时，
     至少能看到这次到底打算发哪些数据 */
  console.log(`data_scope：${JSON.stringify(pack.meta.data_scope)}`)

  const systemPrompt = buildSystemPrompt()
  const userPrompt = buildUserPrompt(pack)

  console.log('⏳ 正在请求大模型，请稍候...')

  let raw: string
  try {
    raw = await callLLM(systemPrompt, userPrompt)
  } catch (err) {
    fail(`模型调用失败：${err instanceof Error ? err.message : String(err)}`)
  }

  console.log('✅ 评估完成！结果如下：\n')

  const parsed = tryParseJson(raw)
  if (parsed === undefined) {
    console.error(`${RED}✗ 输出不是合法 JSON，原始文本：${RESET}\n${raw}`)
    process.exit(1)
  }

  /* 闸门 1（Zod 形状）+ 闸门 2（白名单）+ 闸门 3（与 pack 的一致性）。
     这里只报告，不重试：重试策略归 evaluate.ts 管 */
  const result = validateEvaluation(parsed, pack)
  if (!result.ok) {
    // 校验失败时模型输出才是排查线索，原样打出来
    console.error(`${RED}✗ 校验未通过：${result.reason}${RESET}`)
    console.error(`原始输出：\n${JSON.stringify(parsed, null, 2)}`)
    process.exit(1)
  }

  /* 打印的是落库前的那一份，和 evaluate.ts 走同一个补全函数：
     模型的原始 assignee / time_hint 不可信，看最终结果才有意义 */
  const evaluation = enrichActionItems(result.value, pack)
  console.log('补全后的最终结果（assignee / time_hint 由服务端填）：\n')
  console.log(JSON.stringify(evaluation, null, 2))

  console.log(`\n${GREEN}✓ 校验通过：${evaluation.status}${RESET}`)
}

main().catch((err: unknown) => {
  fail(err instanceof Error ? err.message : String(err))
})
