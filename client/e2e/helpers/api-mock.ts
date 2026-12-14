import type { Page } from '@playwright/test'

/* E2E 的全局 API Mock。

   E2E 验证的是前端布局与交互，不应该依赖后端真实数据：
   测试库是空的，项目级接口会返回 404「项目不存在」，页面虽然能渲染，
   但应用会把这些 404 记成 console.error，冒烟用例因此变红。

   这里用 page.route 拦下所有 /api/** 请求，返回稳定的假数据。
   假数据的字段名和形状必须与 client/src/api/ 下的接口类型一致——
   形状对不上时页面会渲染出 undefined / [object Object]，
   布局测试的结论就不可信了。 */

const NUMBER_ID = /^\/api\/projects\/(\d+)\/([a-z-]+)$/
const PROJECT_DETAIL = /^\/api\/projects\/(\d+)$/
const SNAPSHOT_REVIEW = /^\/api\/snapshots\/(\d+)\/review$/
const REVIEW_EXPORT = /^\/api\/reviews\/(\d+)\/export$/

/* projects 表的一行。字段与 client/src/api/projects.ts 的 Project 对齐 */
const MOCK_PROJECT = {
  id: 1,
  name: 'E2E 示例项目',
  repo_path: 'C:/e2e/demo-repo',
  branch: 'main',
  timezone: 'Asia/Shanghai',
  description: null,
  enabled: 1,
  auto_review_enabled: 1,
  cron_expression: '0 9 * * 1-5',
  last_scheduled_at: null,
  milestone_reminder_days: 7,
  task_stale_days: 5,
  review_failed_reminder_enabled: 1,
  reminder_milestone_deadline_enabled: 1,
  reminder_stale_task_enabled: 1,
  reminder_overdue_task_enabled: 1,
  reminder_many_changes_enabled: 1,
  reminder_ai_failed_enabled: 1,
  ai_api_mode: 'api_key',
  share_plan: 1,
  share_git_meta: 1,
  share_code_content: 0,
  share_remote_status: 0,
  external_platform: null,
  repo_owner: null,
  repo_name: null,
  created_at: '2026-11-01 00:00:00',
  updated_at: '2026-11-01 00:00:00',
}

/* 总览页项目表格的一行，与 OverviewItem 对齐 */
const MOCK_OVERVIEW_ITEM = {
  id: 1,
  name: 'E2E 示例项目',
  repo_path: 'C:/e2e/demo-repo',
  branch: 'main',
  timezone: 'Asia/Shanghai',
  enabled: 1,
  completion_rate: 79,
  next_milestone: 'M3 AI 评估',
  next_milestone_due_date: '2026-12-01',
  last_review_at: '2026-11-18 09:00:00',
  latest_head: '0123456789abcdef0123456789abcdef01234567',
  review_count: 2,
}

/* stats 接口，与 ProjectStats 对齐。
   注意 next_milestone 是字符串（后端取 getNextMilestone().title），
   不是对象——返回对象的话页面会渲染成 [object Object] */
const MOCK_STATS = {
  completion_rate: 79,
  done_count: 20,
  in_progress_count: 1,
  next_milestone: 'M3 AI 评估',
}

/* 一条成功快照，字段与 client/src/api/snapshots.ts 的 Snapshot 对齐。
   Git 页的「工作区文件 / 审查历史」两张表要有行才渲染得出来 */
const MOCK_SNAPSHOT = {
  id: 1,
  project_id: 1,
  status: 'success',
  branch: 'main',
  head: '0123456789abcdef0123456789abcdef01234567',
  recent_commits: ['feat: 示例提交', 'chore: 初始化仓库'],
  changed_files: ['src/App.vue', 'src/components/HelloWorld.vue'],
  changed_files_stats: [
    { path: 'src/App.vue', insertions: 12, deletions: 3 },
    { path: 'src/components/HelloWorld.vue', insertions: 4, deletions: 0 },
  ],
  untracked_count: 0,
  error_message: null,
  external_data: null,
  created_at: '2026-11-18 09:00:00',
}

const EMPTY_REMINDERS = {
  reminders: [],
  counts: { pending: 0, resolved: 0, all: 0 },
}

const EMPTY_HEATMAP = {
  days: recentDays(14),
  projects: [],
}

/* 近 n 天日期轴，'YYYY-MM-DD'。热力图组件按天渲染列 */
function recentDays(count: number): string[] {
  const now = new Date()
  return Array.from({ length: count }, (_, index) => {
    const day = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - (count - 1 - index)),
    )
    return day.toISOString().slice(0, 10)
  })
}

/* 打印页读取的是 Markdown 原文（不是 JSON），单独给一份 */
const MOCK_REPORT_MARKDOWN = `# 审查报告

项目：E2E 示例项目
生成时间：2026-11-18 17:00
审查状态：推进中

## 结论

本期推进稳定，计划完成率 79%。

## 建议

继续按计划推进，并在下次审查前补齐完成标准。
`

interface MockResponse {
  body: unknown
  /** 设置后按纯文本返回（打印页的 Markdown）；不设则按 JSON 返回 */
  contentType?: string
}

function json(body: unknown): MockResponse {
  return { body }
}

/* 路径 → 假响应。返回 null 表示这个接口还没有覆盖 */
function resolveMock(pathname: string): MockResponse | null {
  if (pathname === '/api/projects') return json([MOCK_PROJECT])
  if (pathname === '/api/projects/overview') {
    return json({ projects: [MOCK_OVERVIEW_ITEM], recent_reviews: [] })
  }
  if (pathname === '/api/heatmap') return json(EMPTY_HEATMAP)
  if (pathname === '/api/settings/credentials') return json([])

  const exportMatch = REVIEW_EXPORT.exec(pathname)
  if (exportMatch) {
    return { body: MOCK_REPORT_MARKDOWN, contentType: 'text/markdown; charset=utf-8' }
  }

  const snapshotReviewMatch = SNAPSHOT_REVIEW.exec(pathname)
  if (snapshotReviewMatch) {
    /* 还没有评估过：报告页会显示「结论待生成」，这是合法状态，不是错误 */
    return json(null)
  }

  if (PROJECT_DETAIL.test(pathname)) return json(MOCK_PROJECT)

  const projectScoped = NUMBER_ID.exec(pathname)
  if (projectScoped) {
    switch (projectScoped[2]) {
      case 'stats':
        return json(MOCK_STATS)
      case 'reminders':
        return json(EMPTY_REMINDERS)
      case 'snapshots':
        return json([MOCK_SNAPSHOT])
      case 'tasks':
      case 'milestones':
      case 'reviews':
        return json([])
      case 'diffs':
        /* 只有一条成功快照时的正常状态：没有上一次可比，按基线处理 */
        return json({ status: 'baseline', is_baseline: true, current_snapshot_id: 1 })
      case 'git-dashboard':
        return json({
          branches: [],
          status: { uncommitted: null, unpushed: 0, unpulled: 0 },
          recent_activities: [],
        })
      case 'trends':
        return json({ days: 7, dates: recentDays(7), counts: recentDays(7).map(() => 0) })
      case 'pr-trends':
        return json({ days: [], counts: [], is_truncated: false })
      case 'commit-log':
        return json({ uncommitted: null, commits: [] })
      default:
        return null
    }
  }

  return null
}

/**
 * 在测试开始前挂上 API Mock。每个测试都有自己的 Page，
 * 必须在 page.goto 之前调用（通常放在 beforeEach 里）。
 */
export async function setupApiMocks(page: Page): Promise<void> {
  /* 必须用「路径根部就是 /api/」的正则，不能用 glob 通配符匹配 api：
     通配符会把 Vite 的模块地址（如 /src/api/projects.ts）一起拦掉，
     前端拿到的就是一段假 JSON，整个应用起不来 */
  await page.route(/^https?:\/\/[^/]+\/api\//, async (route) => {
    const request = route.request()
    const { pathname } = new URL(request.url())

    /* 冒烟阶段不点写操作。真有写请求说明用例走偏了，
       直接拒绝而不是打到测试后端——测试后端的数据不该被 E2E 改动 */
    if (request.method() !== 'GET') {
      await route.fulfill({
        status: 405,
        json: { error: `E2E API Mock 不支持 ${request.method()}` },
      })
      return
    }

    const mock = resolveMock(pathname)
    if (mock === null) {
      /* 未覆盖的接口返回空对象而不是 404：404 会被浏览器记成
         「Failed to load resource」，污染 console.error 断言。
         同时打一条警告，新页面加了接口能在这里看到 */
      console.warn(`[api-mock] 未覆盖的接口，返回空对象：${pathname}`)
      await route.fulfill({ status: 200, json: {} })
      return
    }

    if (mock.contentType !== undefined) {
      await route.fulfill({
        status: 200,
        contentType: mock.contentType,
        body: String(mock.body),
      })
      return
    }

    await route.fulfill({ status: 200, json: mock.body })
  })
}
