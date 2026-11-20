import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { setupApiMocks } from './helpers/api-mock'

/* 第九阶段第一部分：导航与弹窗交互。

   只在 mobile 375 / mobile-large 430 两个手机视口验证；
   tablet 768 与 desktop 1440 直接跳过（底部导航在桌面端本来就不可见）。

   所有接口仍由 helpers/api-mock.ts 接管，不碰测试后端的真实数据。
   这里只验证交互行为，不改业务代码。 */

test.beforeEach(async ({ page }) => {
  await setupApiMocks(page)
})

/* 从导航开始前就挂监听：路由懒加载、首屏请求期间抛出的错误都能收到 */
function collectBrowserIssues(page: Page): string[] {
  const issues: string[] = []

  page.on('pageerror', (error) => {
    issues.push(`[pageerror] ${error.message}`)
  })
  page.on('console', (message) => {
    if (message.type() === 'error') issues.push(`[console] ${message.text()}`)
  })

  return issues
}

/* ---------- 一、底部导航交互 ---------- */

test.describe('底部导航交互', () => {
  test.skip(({ viewport }) => (viewport?.width ?? 0) > 430, '仅在 mobile / mobile-large 视口运行')

  test('切换 Tab 后高亮跟随当前页面', async ({ page }) => {
    await page.goto('/overview')

    // 初始停在总览：有且只有一个高亮项
    await expect(page.locator('.van-tabbar-item--active')).toHaveText(/总览/)

    const planTab = page.getByRole('tab', { name: /计划/ })
    await planTab.click()
    await expect(page).toHaveURL(/\/projects\/1\/plan$/)
    await expect(page.locator('.van-tabbar-item--active')).toHaveText(/计划/)
    await expect(page.locator('.van-tabbar-item--active')).toHaveCount(1)
    // 高亮是真的移走了，不是叠了两个
    await expect(page.getByRole('tab', { name: /总览/ })).not.toHaveClass(/van-tabbar-item--active/)

    const gitTab = page.getByRole('tab', { name: /Git/ })
    await gitTab.click()
    await expect(page).toHaveURL(/\/projects\/1\/git$/)
    await expect(page.locator('.van-tabbar-item--active')).toHaveText(/Git/)
    await expect(page.locator('.van-tabbar-item--active')).toHaveCount(1)

    await page.getByRole('tab', { name: /总览/ }).click()
    await expect(page).toHaveURL(/\/overview$/)
    await expect(page.locator('.van-tabbar-item--active')).toHaveText(/总览/)
    await expect(page.locator('.van-tabbar-item--active')).toHaveCount(1)
  })

  test('连续点击当前 Tab 不报错、不重复加载', async ({ page }) => {
    const issues = collectBrowserIssues(page)

    /* 记录所有 /api 请求。点当前 Tab 如果触发了重新导航 / 重新挂载，
       页面数据接口会再发一遍，计数就会变 */
    const apiRequests: string[] = []
    page.on('request', (request) => {
      const { pathname } = new URL(request.url())
      if (pathname.startsWith('/api/')) apiRequests.push(pathname)
    })

    await page.goto('/projects/1/plan')
    await expect(page.locator('.page-title')).toHaveText('项目计划')
    await expect(page.locator('.van-tabbar-item--active')).toHaveText(/计划/)

    // 等首屏请求落定再记基线
    await page.waitForTimeout(500)
    const baseline = apiRequests.length

    const planTab = page.getByRole('tab', { name: /计划/ })
    await planTab.click()
    await planTab.click()
    await planTab.click()

    // 路由、高亮都留在原地，仍然只有一个高亮项
    await expect(page).toHaveURL(/\/projects\/1\/plan$/)
    await expect(page.locator('.van-tabbar-item--active')).toHaveText(/计划/)
    await expect(page.locator('.van-tabbar-item--active')).toHaveCount(1)

    await page.waitForTimeout(500)

    expect(
      apiRequests.length,
      `重复点击当前 Tab 触发了额外接口请求：${apiRequests.slice(baseline).join(', ')}`,
    ).toBe(baseline)
    expect(issues, `重复点击当前 Tab 出现浏览器错误：\n${issues.join('\n')}`).toEqual([])
  })

  test('浏览器返回键退回上一个 Tab 页面', async ({ page }) => {
    await page.goto('/overview')
    await expect(page.locator('.van-tabbar-item--active')).toHaveText(/总览/)

    await page.getByRole('tab', { name: /Git/ }).click()
    await expect(page).toHaveURL(/\/projects\/1\/git$/)
    await expect(page.locator('.van-tabbar-item--active')).toHaveText(/Git/)

    await page.goBack()

    // 回到上一个 Tab 页面，路由、标题、高亮三者同步
    await expect(page).toHaveURL(/\/overview$/)
    await expect(page.locator('.page-title')).toHaveText('项目总览')
    await expect(page.locator('.van-tabbar-item--active')).toHaveText(/总览/)
    await expect(page.locator('.van-tabbar-item--active')).toHaveCount(1)
  })
})

/* ---------- 二、弹窗交互（删除项目） ---------- */

test.describe('删除项目弹窗', () => {
  test.skip(({ viewport }) => (viewport?.width ?? 0) > 430, '仅在 mobile / mobile-large 视口运行')

  /* 打开详情页并点出弹窗。等标题变成项目名再点：
     按钮在项目数据回来之前是 disabled 的 */
  async function openDeleteDialog(page: Page): Promise<void> {
    await page.goto('/projects/1')
    await expect(page.locator('.page-title')).toHaveText('E2E 示例项目')

    await page.getByRole('button', { name: '删除项目' }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
  }

  test('点击删除项目打开弹窗，内容可见且不超出视口宽度', async ({ page }) => {
    await openDeleteDialog(page)

    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('heading', { name: '删除项目' })).toBeVisible()
    await expect(dialog.locator('.delete-message')).toContainText('无法恢复')
    await expect(dialog.locator('.delete-input')).toBeVisible()
    await expect(dialog.getByRole('button', { name: '取消' })).toBeVisible()
    // 没输入项目名之前不允许确认，防误触逻辑在文案之内仍然成立
    await expect(dialog.getByRole('button', { name: '确认删除' })).toBeDisabled()

    const viewportWidth = page.viewportSize()?.width ?? 0
    const box = await dialog.boundingBox()
    if (box === null) throw new Error('弹窗已挂载但拿不到 boundingBox')

    expect(
      box.width,
      `弹窗宽度 ${box.width}px 超出视口宽度 ${viewportWidth}px`,
    ).toBeLessThanOrEqual(viewportWidth)
    expect(box.x, `弹窗左边界 ${box.x}px 跑到视口外`).toBeGreaterThanOrEqual(0)
    expect(
      box.x + box.width,
      `弹窗右边界 ${box.x + box.width}px 超出视口宽度 ${viewportWidth}px`,
    ).toBeLessThanOrEqual(viewportWidth + 0.5)
  })

  test('点击取消按钮关闭弹窗', async ({ page }) => {
    await openDeleteDialog(page)

    await page.getByRole('dialog').getByRole('button', { name: '取消' }).click()
    await expect(page.getByRole('dialog')).toBeHidden()
    // 页面本身还在，没被弹窗带跑
    await expect(page.locator('.page-title')).toHaveText('E2E 示例项目')
  })

  test('点击右上角关闭按钮关闭弹窗', async ({ page }) => {
    await openDeleteDialog(page)

    await page.getByRole('dialog').getByRole('button', { name: '关闭' }).click()
    await expect(page.getByRole('dialog')).toBeHidden()
  })

  test('点击遮罩层关闭弹窗', async ({ page }) => {
    await openDeleteDialog(page)

    /* 手机断点下弹窗是底部弹出，点视口顶部的遮罩空白区。
       BaseDialog 的 @click.self 只在点击遮罩本身时关闭，
       所以坐标必须落在 .dialog 之外 */
    await page.locator('.dialog-mask').click({ position: { x: 20, y: 20 } })
    await expect(page.getByRole('dialog')).toBeHidden()
  })
})
