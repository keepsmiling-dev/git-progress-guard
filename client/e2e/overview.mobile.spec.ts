import { expect, test } from '@playwright/test'
import { setupApiMocks } from './helpers/api-mock'

/* 早期的最小冒烟：移动端视口打开总览页，确认前端能起、能渲染基础布局。
   接口统一走 API Mock，不依赖测试后端的真实数据——布局断言只该由固定假数据决定。 */

test.describe('总览页 · 移动端', () => {
  /* playwright.config.ts 现在有 mobile / mobile-large / tablet / desktop 四个
     Project；这一组断言的是移动端布局，桌面视口直接跳过 */
  test.skip(({ viewport }) => viewport === null || viewport.width > 768, '仅移动端视口（≤768px）')

  test.beforeEach(async ({ page }) => {
    await setupApiMocks(page)
  })

  test('能打开并渲染基础布局', async ({ page }) => {
    await page.goto('/overview')

    // 页面标题
    await expect(page.locator('h1.page-title')).toHaveText('项目总览')

    // 移动端：侧栏隐藏，底部 Tab 导航出现（4 项）
    await expect(page.locator('.sidebar')).toBeHidden()
    await expect(page.locator('.van-tabbar')).toBeVisible()
    await expect(page.locator('.van-tabbar-item')).toHaveCount(4)

    // 项目卡片无论加载 / 空态 / 表格都在
    await expect(page.getByRole('heading', { name: '项目', exact: true })).toBeVisible()
  })

  test('项目卡片渲染 Mock 中的示例项目', async ({ page }) => {
    await page.goto('/overview')
    /* Mock 的 /api/projects/overview 返回一个 id=1 的示例项目。
       原先这里断言的是「空库空态」，接入 Mock 后页面会渲染表格，
       因此改为断言列表里出现 Mock 的项目名 */
    await expect(page.locator('.project-card .project-name')).toHaveText('E2E 示例项目')
  })
})
