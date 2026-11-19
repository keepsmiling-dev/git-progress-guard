import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { setupApiMocks } from './helpers/api-mock'

/* 第一步：基础配置与页面加载。
   在四个视口（见 playwright.config.ts）下逐个打开主要路由，验证：
   1. 页面能打开、主内容容器和页面标题渲染出来；
   2. 左右导航随视口切换（≤768px 底部 TabBar / >768px 左侧栏）；
   3. 没有未处理的 JavaScript 异常（pageerror），也没有意料之外的 console.error。

   接口数据由 helpers/api-mock.ts 统一拦截，不依赖测试后端的真实数据；
   项目级页面用 id=1 打开，Mock 会返回一份示例项目。 */

interface RouteCase {
  path: string
  /** 路由 meta.title，同时是顶栏面包屑的文案 */
  title: string
}

/* 与 client/src/router/index.ts 对齐。项目级页面统一用 id=1，
   api-mock 对 /api/projects/1/** 返回示例数据 */
const ROUTES: RouteCase[] = [
  { path: '/', title: '项目总览' },
  { path: '/overview', title: '项目总览' },
  { path: '/projects/1', title: '项目详情' },
  { path: '/projects/1/plan', title: '项目计划' },
  { path: '/projects/1/git', title: 'Git 审查' },
  { path: '/projects/1/report', title: '审查历史' },
  { path: '/report/1', title: '审查报告' },
  { path: '/projects/1/reminder', title: '提醒' },
  { path: '/projects/1/settings', title: '设置' },
  { path: '/add-project', title: '添加项目' },
  { path: '/projects/1/status', title: '状态示例' },
  { path: '/not-found', title: '页面不存在' },
]

interface BrowserIssue {
  kind: 'pageerror' | 'console'
  text: string
}

/* 从导航开始前就挂监听：路由懒加载、首屏请求期间的错误都能收到 */
function collectBrowserIssues(page: Page): BrowserIssue[] {
  const issues: BrowserIssue[] = []

  page.on('pageerror', (error) => {
    issues.push({ kind: 'pageerror', text: error.message })
  })
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    issues.push({ kind: 'console', text: `${message.text()} @ ${message.location().url}` })
  })

  return issues
}

function describeIssues(issues: BrowserIssue[]): string {
  return issues.map((issue) => `[${issue.kind}] ${issue.text}`).join('\n')
}

/* 移动端断点与 variables.scss 的 $breakpoint-md 一致：768 及以下走移动端布局 */
function isMobileLayout(page: Page): boolean {
  const viewport = page.viewportSize()
  return viewport !== null && viewport.width <= 768
}

test.beforeEach(async ({ page }) => {
  /* 所有 /api/** 都由 Mock 接管：页面不再依赖测试后端的数据，
     也不会因为空库的 404 产生 console.error */
  await setupApiMocks(page)
})

for (const route of ROUTES) {
  test(`${route.path} 能加载（${route.title}）`, async ({ page }) => {
    const issues = collectBrowserIssues(page)
    const mobile = isMobileLayout(page)

    await page.goto(route.path)

    // 主内容区、面包屑标题、页面主标题
    await expect(page.locator('.content')).toBeVisible()
    await expect(page.locator('.breadcrumb-current')).toHaveText(route.title)
    await expect(page.locator('.page-title')).toBeVisible()

    // 响应式导航：移动端隐藏侧栏、显示底部 TabBar；桌面相反
    if (mobile) {
      await expect(page.locator('.sidebar')).toBeHidden()
      await expect(page.locator('.van-tabbar')).toBeVisible()
      await expect(page.locator('.van-tabbar-item')).toHaveCount(4)
    } else {
      await expect(page.locator('.sidebar')).toBeVisible()
      await expect(page.locator('.van-tabbar')).toBeHidden()
    }

    // 给首屏接口请求留出落地时间，避免用例结束后才冒出的错误被漏掉
    await page.waitForTimeout(500)

    expect(issues, `页面出现未处理的错误：\n${describeIssues(issues)}`).toEqual([])
  })
}

/* 打印页不套 MainLayout（没有侧栏 / 顶栏 / 底部导航），单独断言 */
test('/print/1 打印页能加载', async ({ page }) => {
  const issues = collectBrowserIssues(page)

  await page.goto('/print/1')

  await expect(page.locator('.print-page')).toBeVisible()
  await expect(page.locator('.print-container')).toBeVisible()
  /* Mock 的导出接口返回 Markdown，页面渲染成正文；不再是「报告不存在」错误态 */
  await expect(page.locator('.markdown-body')).toBeVisible()
  await expect(page.locator('.markdown-body')).toContainText('审查报告')

  await page.waitForTimeout(500)

  expect(issues, `页面出现未处理的错误：\n${describeIssues(issues)}`).toEqual([])
})
