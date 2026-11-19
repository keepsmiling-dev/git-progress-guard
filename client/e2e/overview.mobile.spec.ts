import { expect, test } from '@playwright/test'

/* 第一阶段最小冒烟：移动端视口打开总览页，确认前端能起、能渲染基础布局。
   后端默认由 playwright.config.ts 拉起（内存测试库）；
   E2E_BACKEND=0 时只验证前端壳，跳过依赖接口的空态断言 */
const backendEnabled = process.env.E2E_BACKEND !== '0'

test.describe('总览页 · 移动端', () => {
  /* playwright.config.ts 现在有 mobile / mobile-large / tablet / desktop 四个
     Project；这一组断言的是移动端布局，桌面视口直接跳过 */
  test.skip(({ viewport }) => viewport === null || viewport.width > 768, '仅移动端视口（≤768px）')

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

  test('空库时项目卡片显示空态', async ({ page }) => {
    test.skip(!backendEnabled, 'E2E_BACKEND=0，未启动后端')

    await page.goto('/overview')
    /* 多张卡片共用 .project-state，必须限定在项目卡片内；
       其他卡片（审查记录 / 提醒 / 节点 / 热力图）有自己的空态文案 */
    await expect(page.locator('.project-card .project-state')).toHaveText('还没有项目')
  })
})
