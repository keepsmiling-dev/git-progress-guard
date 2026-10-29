/* 独立测试脚本：把 Agent 评估流水线每一步的数据摊开打印。

   阶段 1  Evidence Pack —— 发给模型的原始数据包
   阶段 2  大模型原始返回 —— 未经处理的文本（含 JSON 字符串）
   阶段 3  Zod 校验后的标准对象 —— 此时 assignee / time_hint 应该还是 null
   阶段 4  enrichActionItems 补全后的最终数据 —— 两栏被代码填上
   阶段 5  结束

   只看不改：不写 reviews / prompt_versions，不走重试，不调 validate.ts
   的白名单和一致性检查（那两步在 agent/evaluate.ts 里）。真正的评估入口
   是 agent/evaluate.ts，这里只是为了看清每一步的数据形状。

   用法：npm run test:pipeline [projectId]（默认 1） */
import 'dotenv/config'
import { callLLM } from '../agent/adapter'
import { enrichActionItems } from '../agent/enrich'
import { buildEvidencePack } from '../agent/pack'
import { buildSystemPrompt, buildUserPrompt } from '../agent/prompt'
import { EvaluationSchema, type Evaluation } from '../agent/schema'
import type { EvidencePack } from '../agent/types'
import { mergeDuplicateEvidence } from '../agent/validate'

const RESET = '\x1b[0m'
const CYAN = '\x1b[36m'
const GREEN = '\x1b[32m'
const RED = '\x1b[31m'
const YELLOW = '\x1b[33m'

function stage(n: number, title: string): void {
  console.log(`\n${CYAN}========== 阶段 ${n}：${title} ==========${RESET}\n`)
}

function fail(message: string): never {
  console.error(`\n${RED}✗ ${message}${RESET}`)
  process.exit(1)
}

/* 模型偶尔还是会把 JSON 包进 ```json 围栏或前后带寒暄。
   先原样解析，失败再剥围栏；只在测试脚本里放宽，业务路径
   （evaluate.ts）仍然只认裸 JSON，解析不了就触发重试 */
function parseRawJson(
  raw: string
): { value: unknown; stripped: boolean } | undefined {
  try {
    return { value: JSON.parse(raw.trim()) as unknown, stripped: false }
  } catch {
    // 继续试剥围栏后的版本
  }

  const stripped = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')

  try {
    return { value: JSON.parse(stripped) as unknown, stripped: true }
  } catch {
    return undefined
  }
}

/* evidence 去重前后并排看：同一条 source_id 拆成几句，合并后拼成一句 */
function printEvidence(label: string, evidence: Evaluation['evidence']): void {
  console.log(`\n${label}（${evidence.length} 条）：`)
  evidence.forEach((item, index) => {
    console.log(`  ${index + 1}. [${item.type}] ${item.source_id}：${item.content}`)
  })
}

/* assignee / time_hint 是服务端补的两列：阶段 3 应该全是 null，
   阶段 4 才有值。单独打一张表，比在整段 JSON 里逐行找快 */
function printActionItems(label: string, evaluation: Evaluation): void {
  console.log(`\n${label}：`)
  if (evaluation.action_items.length === 0) {
    console.log('  （空数组）')
    return
  }

  evaluation.action_items.forEach((item, index) => {
    console.log(
      `  ${index + 1}. target=${item.target}` +
        `  target_id=${item.target_id ?? 'null'}` +
        `  assignee=${item.assignee ?? 'null'}` +
        `  time_hint=${item.time_hint ?? 'null'}`
    )
    console.log(`     action：${item.action}`)
  })
}

async function loadPack(projectId: number): Promise<EvidencePack> {
  try {
    return await buildEvidencePack(projectId)
  } catch (err) {
    fail(
      `阶段 1 组装 Evidence Pack 失败：${err instanceof Error ? err.message : String(err)}`
    )
  }
}

async function requestModel(pack: EvidencePack): Promise<string> {
  try {
    return await callLLM(buildSystemPrompt(), buildUserPrompt(pack))
  } catch (err) {
    fail(
      `阶段 2 模型调用失败：${err instanceof Error ? err.message : String(err)}`
    )
  }
}

async function main(): Promise<void> {
  const arg = process.argv[2] ?? '1'
  const projectId = Number(arg)
  if (!Number.isInteger(projectId) || projectId <= 0) {
    fail(`projectId 必须是正整数，收到：${arg}`)
  }

  // ---------- 阶段 1 ----------
  stage(1, 'Evidence Pack（发给模型的原始数据包）')
  const pack = await loadPack(projectId)

  console.log(
    `project：${pack.project_info.project_id}（${pack.project_info.name}）`
  )
  console.log(`data_scope：${JSON.stringify(pack.meta.data_scope)}`)
  console.log(`generated_at：${pack.meta.generated_at}`)
  console.log(`local_now：${pack.project_info.local_now}（${pack.project_info.timezone}）`)
  console.log(`\n${JSON.stringify(pack, null, 2)}`)

  // ---------- 阶段 2 ----------
  stage(2, '大模型原始返回（未经处理）')
  console.log(`${YELLOW}⏳ 正在请求大模型，请稍候…${RESET}`)
  const raw = await requestModel(pack)

  console.log(`原始文本长度：${raw.length} 字符\n`)
  console.log(raw)

  // ---------- 阶段 3 ----------
  stage(3, 'Zod 校验后的标准对象')
  const parsedJson = parseRawJson(raw)
  if (parsedJson === undefined) {
    fail('阶段 2 的输出不是合法 JSON（裸文本和剥围栏后都解析不了），流水线到此中断')
  }
  if (parsedJson.stripped) {
    console.log(
      `${YELLOW}注意：原文不是裸 JSON，剥掉 Markdown 围栏后才解析成功${RESET}\n`
    )
  }

  /* 只跑形状校验（schema.ts）。白名单和与 pack 的一致性检查在
     validate.ts，这里不调：本脚本的目的是看数据怎么变，不是判对错 */
  const parsed = EvaluationSchema.safeParse(parsedJson.value)
  if (!parsed.success) {
    console.error(`${RED}✗ EvaluationSchema 校验未通过，阶段 4、5 无法执行：${RESET}`)
    for (const issue of parsed.error.issues) {
      const path = issue.path.length === 0 ? '(root)' : issue.path.join('.')
      console.error(`  - ${path}：${issue.message}`)
    }
    console.error(`\n解析到的 JSON：\n${JSON.stringify(parsedJson.value, null, 2)}`)
    process.exit(1)
  }

  const evaluation = parsed.data
  console.log(JSON.stringify(evaluation, null, 2))
  printEvidence('阶段 3 的 evidence（合并前）', evaluation.evidence)
  printActionItems('阶段 3 的 action_items', evaluation)

  /* 模型按 prompt 要求应该固定填 null，但真带了值也算一个值得注意的信号：
     阶段 4 会无条件覆盖，不会把模型编的人名 / 日期带进库里 */
  const preFilled = evaluation.action_items.filter(
    (item) => item.assignee !== null || item.time_hint !== null
  )
  if (preFilled.length > 0) {
    console.log(
      `\n${YELLOW}注意：有 ${preFilled.length} 条 action_items 在模型输出里就带了 assignee / time_hint，阶段 4 会按 pack 覆盖${RESET}`
    )
  }

  // ---------- 阶段 4 ----------
  stage(4, '代码兜底后的最终数据（mergeDuplicateEvidence + enrichActionItems）')

  /* 真实流水线里 validateEvaluation 在三道闸门之后调 mergeDuplicateEvidence，
     这里单独拆出来调，是为了让「合并前 / 合并后」能并排看到。
     顺序和 validateEvaluation 一致：先合并证据，再补建议的小字 */
  const mergedEvidence = mergeDuplicateEvidence(evaluation.evidence)
  console.log(
    `evidence 条数：${evaluation.evidence.length} → ${mergedEvidence.length}`
  )

  const finalEvaluation = enrichActionItems(
    { ...evaluation, evidence: mergedEvidence },
    pack
  )
  console.log(JSON.stringify(finalEvaluation, null, 2))
  printEvidence('阶段 4 的 evidence（合并后）', finalEvaluation.evidence)
  printActionItems('阶段 4 的 action_items', finalEvaluation)

  // ---------- 阶段 5 ----------
  stage(5, '结束')
  console.log(`${GREEN}测试流程结束，未写入数据库。${RESET}`)
}

main().catch((err: unknown) => {
  fail(err instanceof Error ? err.message : String(err))
})
