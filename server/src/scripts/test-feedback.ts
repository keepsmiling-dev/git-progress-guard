/* 端到端验证「基于用户反馈重新评估」：手动审查 → 提交反馈 → 新报告。

   挂一个临时 Express（3100 端口）并直接挂真实路由，走 HTTP 而不是直接
   调函数——要验的正是路由层的参数解析、201 响应和新的 reviews 行。
   不碰正在运行的 3000，两个进程共用同一个 data.db（WAL 下读写不互斥）。

   会真的写 snapshots / reviews / corrections：这正是要验证的东西，
   验完数据留着，报告页能直接看到两份关联的报告。
   用法：npm run test:feedback [projectId]（默认 1） */

import 'dotenv/config'
import cors from 'cors'
import express from 'express'
import correctionsRouter from '../routes/corrections'
import reviewsRouter from '../routes/reviews'

const PORT = 3100
const BASE = `http://127.0.0.1:${PORT}/api/projects`

const RESET = '\x1b[0m'
const CYAN = '\x1b[36m'
const GREEN = '\x1b[32m'
const RED = '\x1b[31m'
const YELLOW = '\x1b[33m'

let failures = 0

function check(ok: boolean, label: string, detail = ''): void {
  if (ok) {
    console.log(`${GREEN}✓${RESET} ${label}`)
    return
  }
  failures += 1
  console.error(`${RED}✗${RESET} ${label}${detail === '' ? '' : `：${detail}`}`)
}

function stage(title: string): void {
  console.log(`\n${CYAN}========== ${title} ==========${RESET}\n`)
}

/* 报告响应里脚本用到的字段。不 import 服务端的 ReviewResponse：
   那个类型没有导出，这里只要形状对得上，多几个字段不影响 */
interface ReviewDto {
  id: number
  snapshot_id: number
  trigger_type: string
  parent_review_id: number | null
  parent_snapshot_id: number | null
  ai_status: string | null
  title: string | null
  summary: string | null
  risks: Array<{ description: string; severity: string; trigger: string }> | null
  confidence: { level: string; missing_info: string[] } | null
  error_message: string | null
}

interface CorrectionDto {
  id: number
  content: string
  /* 被反馈的那份报告（提交时带的 reviewId） */
  review_id: number | null
  /* 重评生成的新报告 */
  new_review_id: number | null
  new_snapshot_id: number | null
  ai_status: string | null
}

async function http<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, init)
  const body = (await res.json()) as T | { error?: string }

  if (!res.ok) {
    const reason =
      typeof body === 'object' && body !== null && 'error' in body
        ? body.error
        : JSON.stringify(body)
    throw new Error(`${init?.method ?? 'GET'} ${path} → ${res.status} ${reason}`)
  }

  return body as T
}

/* 反馈里不能出现「已结合用户反馈」这类复述——那是界面该表达的事。
   只拦明确的复述句式，不拦「外部接口」这类正常业务词 */
const FILLER = /已结合.{0,8}反馈|结合了.{0,8}(用户|您)的?(反馈|解释|说明)|根据(您|用户)的?(解释|说明|反馈)|参考了?.{0,8}(反馈|解释|纠错)|采纳了?.{0,8}(反馈|解释)/

function textsOf(review: ReviewDto): string[] {
  return [
    review.title ?? '',
    review.summary ?? '',
    ...(review.risks ?? []).flatMap((risk) => [risk.description, risk.trigger]),
  ]
}

function printReview(label: string, review: ReviewDto): void {
  console.log(`${label}（review ${review.id} / 快照 ${review.snapshot_id}）`)
  console.log(`  trigger_type：${review.trigger_type}`)
  console.log(
    `  parent：${review.parent_review_id ?? '—'}（快照 ${review.parent_snapshot_id ?? '—'}）`
  )
  console.log(`  ai_status：${review.ai_status ?? '—'}`)
  console.log(`  title：${review.title ?? '—'}`)
  console.log(`  summary：${review.summary ?? '—'}`)
  console.log(`  confidence：${JSON.stringify(review.confidence)}`)
  console.log('  risks：')
  if ((review.risks ?? []).length === 0) {
    console.log('    （空）')
  } else {
    for (const risk of review.risks ?? []) {
      console.log(
        `    - [${risk.severity}] ${risk.description}｜trigger：${risk.trigger}`
      )
    }
  }
}

async function main(): Promise<void> {
  const arg = process.argv[2] ?? '1'
  const projectId = Number(arg)
  if (!Number.isInteger(projectId) || projectId <= 0) {
    throw new Error(`projectId 必须是正整数，收到：${arg}`)
  }

  const app = express()
  app.use(cors())
  app.use(express.json())
  /* 只挂这两个路由：验证不需要 scheduler，也不会注册任何定时任务 */
  app.use('/api/projects', reviewsRouter)
  app.use('/api/projects', correctionsRouter)

  /* Express 5 的 listen 回调参数是 error 而不是 void，用事件等「起来了」
     比适配回调签名更直白；端口被占时 reject，脚本直接报错退出 */
  const server = app.listen(PORT)
  await new Promise<void>((resolve, reject) => {
    server.once('listening', resolve)
    server.once('error', reject)
  })
  console.log(`临时服务已启动：http://127.0.0.1:${PORT}`)

  try {
    // ---------- 1. 正常评估（报告 A） ----------
    stage('1. 手动审查（生成报告 A）')
    const snapshot = await http<{ id: number; status: string }>(
      `/${projectId}/review`,
      { method: 'POST' }
    )
    console.log(`快照 ${snapshot.id}：${snapshot.status}`)
    check(snapshot.status === 'success', '采集成功')

    const a = await http<ReviewDto>(
      `/${projectId}/snapshots/${snapshot.id}/review`
    )
    check(a !== null, '报告 A 已生成')
    check(a.trigger_type === 'manual', 'A 的 trigger_type 是 manual')
    printReview('报告 A', a)

    // ---------- 2. 提交反馈 ----------
    stage('2. 在报告 A 上提交反馈（触发重评）')
    const feedback =
      '任务#16 Prompt 设计并非团队停滞：我们在等甲方开通外部模型接口，接口审批还没下来，' +
      '联调无法开始，任务本身没有放弃推进。'
    console.log(`反馈内容：${feedback}`)
    console.log(`${YELLOW}⏳ 同步等待一次模型调用…${RESET}`)

    const correction = await http<CorrectionDto>(
      `/${projectId}/corrections`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: feedback, reviewId: a.id }),
      }
    )
    console.log(`纠错 ${correction.id} 已落库`)
    check(
      correction.review_id === a.id,
      '纠错行记录了自己挂在报告 A 上',
      String(correction.review_id)
    )
    check(correction.new_review_id !== null, '返回了新报告的 new_review_id')
    check(correction.new_snapshot_id !== null, '返回了新报告挂的快照')

    if (
      correction.new_review_id === null ||
      correction.new_snapshot_id === null
    ) {
      throw new Error('没有生成新报告，后续检查无法执行')
    }

    // ---------- 3. 新报告 B ----------
    stage('3. 新报告 B（trigger_type = feedback）')
    const b = await http<ReviewDto>(
      `/${projectId}/snapshots/${correction.new_snapshot_id}/review?reviewId=${correction.new_review_id}`
    )
    printReview('报告 B', b)

    check(b.id !== a.id, 'B 是新增的一行，不是改写 A')
    check(b.trigger_type === 'feedback', 'B 的 trigger_type 是 feedback')
    check(b.parent_review_id === a.id, 'B 的 parent_review_id 指向 A')
    check(
      b.parent_snapshot_id === a.snapshot_id,
      'B 的 parent_snapshot_id 指向 A 的快照'
    )

    /* 不带 reviewId 时取最新一条：刚生成的 B 应该就是它。
       这条路径是报告页默认打开的入口 */
    const latest = await http<ReviewDto>(
      `/${projectId}/snapshots/${correction.new_snapshot_id}/review`
    )
    check(latest.id === b.id, '默认取最新一条时拿到的是 B')

    // ---------- 4. 历史未被覆盖 ----------
    stage('4. 历史保留：A 仍可按 id 读回')
    const aAgain = await http<ReviewDto>(
      `/${projectId}/snapshots/${a.snapshot_id}/review?reviewId=${a.id}`
    )
    check(aAgain.title === a.title, 'A 的 title 未被改写')
    check(aAgain.summary === a.summary, 'A 的 summary 未被改写')
    check(
      aAgain.trigger_type === 'manual',
      'A 的 trigger_type 仍是 manual'
    )

    // ---------- 5. Prompt 策略 ----------
    stage('5. Prompt 策略：无废话 + 采纳解释')
    const fillerTexts = textsOf(b).filter((text) => FILLER.test(text))
    check(
      fillerTexts.length === 0,
      'B 的文本里没有「已结合用户反馈」这类废话',
      fillerTexts.join(' / ')
    )

    /* 采纳解释是语义判断，脚本只给信号不硬判：
       「外部接口」出现在 summary 或某条 risk.trigger 里，说明模型把原因写进去了 */
    const adopted = textsOf(b).some(
      (text) => text.includes('外部接口') || text.includes('等待') || text.includes('依赖')
    )
    if (adopted) {
      console.log(`${GREEN}✓${RESET} B 的文本里提到了外部依赖（目视确认风险是否已降级）`)
    } else {
      console.log(
        `${YELLOW}⚠${RESET} B 的文本没提外部依赖，请人工看上面的 risks 是否仍按「停滞」硬判`
      )
    }

    stage('结果')
    if (failures === 0) {
      console.log(`${GREEN}全部硬性检查通过。${RESET}`)
      console.log(
        `报告页地址：/report/${correction.new_snapshot_id}?review=${correction.new_review_id}`
      )
      console.log(
        `上一版地址：/report/${a.snapshot_id}?review=${a.id}`
      )
    } else {
      console.error(`${RED}${failures} 项检查未通过。${RESET}`)
    }
  } finally {
    process.exitCode = failures === 0 ? 0 : 1
    /* 不 close 的话进程会挂在 listen 上，命令永远不返回 */
    server.close()
  }
}

main()
  .catch((err: unknown) => {
    console.error(
      `\n${RED}✗ ${err instanceof Error ? err.message : String(err)}${RESET}`
    )
    process.exitCode = 1
  })
  .finally(() => {
    /* Express 5 的 server 句柄没有跨函数保存，直接结束进程：
       验证脚本不需要优雅退出，数据库是同步写、没有未刷盘的数据 */
    setTimeout(() => process.exit(process.exitCode ?? 0), 100)
  })
