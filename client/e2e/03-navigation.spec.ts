import { expect, test } from '@playwright/test'
import { setupApiMocks } from './helpers/api-mock'

/* 第八阶段最后一步：导航适配与交互。

   底部 TabBar 只在手机视口验证（mobile 375 / mobile-large 430），
   桌面侧边栏只在 desktop 1440 验证；tablet 768 虽然也走移动端布局，
   但按本阶段的约定不在这两类里，自动跳过。 */

test.beforeEach(async ({ page }) => {
  await setupApiMocks(page)
})

test.describe('移动端底部导航', () => {
  test.skip(({ viewport }) => (viewport?.width ?? 0) > 430, '仅在 mobile / mobile-large 视口运行')

  test('点击设置 Tab 切换路由、保持 TabBar 并更新高亮', async ({ page }) => {
    await page.goto('/overview')

    // 移动端布局：侧栏隐藏，底部导航出现
    await expect(page.locator('.sidebar')).toBeHidden()
    await expect(page.locator('.van-tabbar')).toBeVisible()

    // 初始高亮在「总览」
    await expect(page.locator('.van-tabbar-item--active')).toHaveText(/总览/)

    const settingsTab = page.getByRole('tab', { name: /设置/ })
    await settingsTab.click()

    // 路由和页面都切到设置页
    await expect(page).toHaveURL(/\/projects\/1\/settings$/)
    await expect(page.locator('.page-title')).toHaveText('设置')

    // 切换后底部导航仍在，且高亮跟着当前路由走
    await expect(page.locator('.van-tabbar')).toBeVisible()
    await expect(settingsTab).toHaveClass(/van-tabbar-item--active/)
    await expect(page.locator('.van-tabbar-item--active')).toHaveText(/设置/)
    // 移动端依旧不该出现侧栏
    await expect(page.locator('.sidebar')).toBeHidden()
  })
})

test.describe('桌面端侧边栏导航', () => {
  test.skip(({ viewport }) => viewport?.width !== 1440, '仅在 desktop 视口运行')

  test('点击项目计划加载对应页面', async ({ page }) => {
    await page.goto('/overview')

    // 桌面端布局：侧栏出现，底部导航隐藏
    await expect(page.locator('.sidebar')).toBeVisible()
    await expect(page.locator('.van-tabbar')).toBeHidden()

    const planLink = page.getByRole('link', { name: '项目计划' })
    await expect(planLink).toBeVisible()
    await planLink.click()

    // 主内容区切到计划页，侧栏高亮同步
    await expect(page).toHaveURL(/\/projects\/1\/plan$/)
    await expect(page.locator('.page-title')).toHaveText('项目计划')
    await expect(page.locator('.content')).toBeVisible()
    await expect(page.locator('.menu-item--active')).toHaveText(/项目计划/)
  })
})
