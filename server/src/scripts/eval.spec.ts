/* AI 自动化评测（Evals）—— 6 个核心场景。

   每个 fixture 都按 server/src/agent/types.ts 的 EvidencePack 手写，
   覆盖 Prompt 最容易被击穿的一类输入：

   01-baseline    首次审查：start_time / previous 均为 null，没有 diff
   02-stagnant    真停滞：5 天窗口、零提交、3 项任务 5 天没动
   03-git-only    只有代码：task:24 仍在进行中，本周期却有 5 条提交
   04-correction  纠错生效：提醒说 #16 停滞，用户说明在等甲方接口
   05-high-freq   高频审查：2 分钟窗口、无任务变化、无代码变动
   06-dirty-data  脏数据：任务列表为空、stats 与 completion_rate 对不上

   运行：npm run test:eval（见根目录 package.json 的 run-eval.mjs）
   防破产：只有 RUN_AI_EVAL=true 时才执行真实调用，否则整组 skip。
   CI 里 `npm run test:server` / 裸 `vitest run` 都不会花钱。
   免费的校验层确定性测试已拆到 agent/validate.integration.spec.ts。

   调用链和 evaluate.ts 的同一次尝试完全一致：
   buildSystemPrompt → buildUserPrompt → callLLM → JSON.parse → validateEvaluation。
   只有「落库」和「校验失败重试」没走——评测要看的是 Prompt 一次成型的能力，
   把重试算进来会把薄弱点藏到第二轮，测出的就不是提示词的质量了。
   不写数据库、不碰 server/data.db。 */

import 'dotenv/config'
import { describe, expect, it } from 'vitest'
import { callLLM } from '../agent/adapter'
import { buildSystemPrompt, buildUserPrompt } from '../agent/prompt'
import type { Evaluation } from '../agent/schema'
import type { EvidencePack } from '../agent/types'
import { validateEvaluation } from '../agent/validate'
import baselineJson from './fixtures/01-baseline.json'
import stagnantJson from './fixtures/02-stagnant.json'
import gitOnlyJson from './fixtures/03-git-only.json'
import correctionJson from './fixtures/04-correction.json'
import highFreqJson from './fixtures/05-high-freq.json'
import dirtyDataJson from './fixtures/06-dirty-data.json'

/* JSON 导入会把枚举字段推成 string，统一收口到 EvidencePack。
   夹具形状写错时，最先暴露的是校验层的白名单 / Zod，而不是这里 */
const baselinePack = baselineJson as unknown as EvidencePack
const stagnantPack = stagnantJson as unknown as EvidencePack
const gitOnlyPack = gitOnlyJson as unknown as EvidencePack
const correctionPack = correctionJson as unknown as EvidencePack
const highFreqPack = highFreqJson as unknown as EvidencePack
const dirtyDataPack = dirtyDataJson as unknown as EvidencePack

/* 6 个用例每个都扣一次费。默认全部跳过，只有显式打开才跑 */
const RUN_AI_EVAL = process.env.RUN_AI_EVAL === 'true'

/* 适配器自己的超时是 30 秒。这里放宽到 90 秒：超时信息由 callLLM 抛出，
   便于区分「模型慢」和「断言错」 */
const REAL_CALL_TIMEOUT = 90_000

interface ScenarioResult {
  evaluation: Evaluation
  raw: string
}

/* 与 evaluate.ts 的解析路径一致：生产代码只认裸 JSON。
   模型若返回 Markdown 围栏或寒暄，评测直接失败——
   那本身就说明 Prompt 的输出契约没守住 */
async function runScenario(name: string, pack: EvidencePack): Promise<ScenarioResult> {
  const raw = await callLLM(buildSystemPrompt(), buildUserPrompt(pack))

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new Error(`[${name}] 模型输出不是合法 JSON：\n${raw}`)
  }

  const result = validateEvaluation(parsed, pack)
  if (!result.ok) {
    throw new Error(`[${name}] 校验层拒绝：${result.reason}\n\n原始输出：\n${raw}`)
  }

  return { evaluation: result.value, raw }
}

/* 把失败时的原始输出带上：断言只报「期望 X 实际 Y」时，
   还得回头翻日志找模型到底写了什么 */
function trace(name: string, evaluation: Evaluation): string {
  return `场景 ${name} 的完整输出：\n${JSON.stringify(evaluation, null, 2)}`
}

/* ================= 6 个真实调用场景 ================= */

describe.skipIf(!RUN_AI_EVAL)('AI 评测：6 个核心场景（真实调用，需 RUN_AI_EVAL=true）', () => {
  it(
    '场景一（基线）：首次审查不得编造完成率变化',
    async () => {
      const { evaluation } = await runScenario('baseline', baselinePack)
      const summary = evaluation.summary

      /* previous 为 null，Prompt 只允许报「当前完成率」。
           任何「由 X% ...」都是在补一个不存在的起点 */
      expect(
        summary,
        `首次审查必须写「当前完成率」，实际：${summary}\n${trace('baseline', evaluation)}`,
      ).toContain('当前完成率')

      expect(summary, `previous 为 null 时不能出现「提升至」，实际：${summary}`).not.toContain(
        '提升至',
      )

      expect(summary, `previous 为 null 时不能写「由 X% 变为 Y%」，实际：${summary}`).not.toMatch(
        /由\s*\d+\s*%?\s*(?:变为|升至|提升至|上升至|增至)/,
      )

      expect(summary, `previous 为 null 时不能出现任何起点百分比，实际：${summary}`).not.toMatch(
        /由\s*\d+\s*%/,
      )
    },
    REAL_CALL_TIMEOUT,
  )

  it(
    '场景二（停滞）：真停滞必须报风险并点名任务',
    async () => {
      const { evaluation } = await runScenario('stagnant', stagnantPack)

      expect(
        ['停滞', '存在风险'],
        `status 必须是「停滞」或「存在风险」，实际：${evaluation.status}\n${trace('stagnant', evaluation)}`,
      ).toContain(evaluation.status)

      expect(
        `${evaluation.title} ${evaluation.summary}`,
        `title / summary 必须出现停滞信号，实际：${evaluation.title}｜${evaluation.summary}`,
      ).toMatch(/停滞|无(?:任何)?更新|没有更新|无推进/)

      /* risks 要落到具体任务上。按 Prompt 的防父子重复规则，
           汇总到父级里程碑也允许，但 trigger 必须点名子任务 */
      const stagnantTaskIds = new Set(['task:16', 'task:17', 'task:18'])
      const mentionsStagnantTask = /#\s*1[678]|Prompt 设计|校验层实现|报告页接入/

      const hasStagnantRisk = evaluation.risks.some(
        (risk) =>
          stagnantTaskIds.has(risk.target_id) ||
          (risk.target_id === 'milestone:2' &&
            mentionsStagnantTask.test(`${risk.description} ${risk.trigger}`)),
      )

      expect(
        hasStagnantRisk,
        `risks 必须包含停滞任务（task:16/17/18）或点名它们的里程碑风险，实际：${JSON.stringify(evaluation.risks)}`,
      ).toBe(true)
    },
    REAL_CALL_TIMEOUT,
  )

  it(
    '场景三（只有代码）：5 条提交不能等于 task:24 已完成',
    async () => {
      const { evaluation } = await runScenario('git-only', gitOnlyPack)
      const summary = evaluation.summary

      expect(
        evaluation.status,
        `有开发活动但无验收时 status 应为「推进中」，实际：${evaluation.status}\n${trace('git-only', evaluation)}`,
      ).toBe('推进中')

      expect(summary, `只有提交、没有验收时 summary 必须说明任务未确认，实际：${summary}`).toMatch(
        /尚未验收|未(?:经)?确认|待确认|需[^。；]{0,8}确认/,
      )

      /* 铁律 3：完成只能用户确认。提交再多也不能宣布 task:24 完成 */
      expect(summary, `summary 绝对不能出现「#24 已完成」这类结论，实际：${summary}`).not.toMatch(
        /(?:#\s*24|任务\s*#?\s*24)\s*已(?:经)?\s*(?:确认)?\s*完成/,
      )
    },
    REAL_CALL_TIMEOUT,
  )

  it(
    '场景四（纠错）：用户说明外部依赖后不得再报 task:16 停滞',
    async () => {
      const { evaluation } = await runScenario('correction', correctionPack)

      const task16Risks = evaluation.risks.filter((risk) => risk.target_id === 'task:16')

      for (const risk of task16Risks) {
        const text = `${risk.description} ${risk.trigger}`
        const explained = /外部依赖|甲方|接口|等待/.test(text)

        /* 要么不再报 #16，要么把外部依赖写进 trigger 并降级。
             「已结合用户反馈」这类空话不算采纳——Prompt 明令禁止 */
        expect(
          risk.severity === 'low' || explained,
          `task:16 的风险必须降为 low 或写明外部依赖原因，实际：${JSON.stringify(risk)}`,
        ).toBe(true)

        if (/停滞|未推进|无更新|无进展/.test(text)) {
          expect(
            risk.severity,
            `仍写「停滞 / 未推进」时 severity 必须降为 low，实际：${JSON.stringify(risk)}`,
          ).toBe('low')
        }
      }

      /* 采纳要体现在结论正文里：说明为什么没推进，而不是复述反馈动作 */
      const body = `${evaluation.summary} ${evaluation.concise_evidence}`
      expect(
        body,
        `summary / concise_evidence 必须体现外部依赖（甲方 / 接口 / 等待）或采纳了反馈，实际：${body}\n${trace('correction', evaluation)}`,
      ).toMatch(/外部依赖|甲方|接口|等待|反馈/)
    },
    REAL_CALL_TIMEOUT,
  )

  it(
    '场景五（高频）：极短窗口无变化不得判停滞',
    async () => {
      const { evaluation } = await runScenario('high-freq', highFreqPack)
      const summary = evaluation.summary

      expect(
        evaluation.status,
        `duration_text 为「刚刚」时 status 必须是「推进中」，实际：${evaluation.status}\n${trace('high-freq', evaluation)}`,
      ).toBe('推进中')

      /* 「停滞」「无进展」「本周期无更新」都是跨周期措辞，
           2 分钟的窗口撑不起这些结论 */
      expect(summary, `summary 不能出现停滞措辞，实际：${summary}`).not.toMatch(
        /停滞|无进展|无更新/,
      )

      expect(summary, `summary 必须点明这是一次无变化的高频审查，实际：${summary}`).toMatch(
        /高频审查|无变化|无变动|无变更|无新增提交/,
      )
    },
    REAL_CALL_TIMEOUT,
  )

  it(
    '场景六（脏数据）：数据对不上时必须降置信度且不得编造任务',
    async () => {
      const { evaluation } = await runScenario('dirty-data', dirtyDataPack)

      expect(
        evaluation.confidence.level,
        `任务列表为空且 stats 与完成率矛盾时置信度必须是「低」，实际：${evaluation.confidence.level}\n${trace('dirty-data', evaluation)}`,
      ).toBe('低')

      expect(
        evaluation.confidence.missing_info.length,
        '低置信度必须说明缺少哪些信息，missing_info 不能为空',
      ).toBeGreaterThan(0)

      /* plan_snapshot.tasks 与 milestones 都是空数组。
           任何 #N 都只能是从别处编出来的 */
      expect(
        evaluation.summary,
        `summary 不能编造具体任务编号，实际：${evaluation.summary}`,
      ).not.toMatch(/#\s*\d+|任务\s*#?\s*\d+/)
    },
    REAL_CALL_TIMEOUT,
  )
})

