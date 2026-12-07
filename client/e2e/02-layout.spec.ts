import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { setupApiMocks } from './helpers/api-mock'

/* 第二步：横向溢出与关键内容可见性。

   只做断言，不改业务代码：发现溢出时把 scrollWidth / innerWidth 和差值
   打到控制台，测试失败本身就是问题记录。

   视口由 playwright.config.ts 的四个 Project 决定：
   mobile 375 / mobile-large 430 / tablet 768 / desktop 1440。
   移动端断点与 variables.scss 的 $breakpoint-md 一致（max-width: 768px，含 768）。 */

test.beforeEach(async ({ page }) => {
  await setupApiMocks(page)
})

interface LayoutRoute {
  path: string
  name: string
}

const OVERFLOW_ROUTES: LayoutRoute[] = [
  { path: '/overview', name: '总览页' },
  { path: '/projects/1', name: '项目详情页' },
  { path: '/projects/1/plan', name: '项目计划页' },
  { path: '/projects/1/git', name: 'Git 审查页' },
]

/* 数据由 Mock 即时返回，但图表 / 字体 / 卡片高度仍可能晚一帧落定。
   先等页面标题，再留一小段稳定时间，避免量到初始布局 */
async function waitForSettledLayout(page: Page): Promise<void> {
  await expect(page.locator('.page-title')).toBeVisible()
  await page.waitForTimeout(300)
}

async function checkNoHorizontalOverflow(page: Page, label: string): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }))

  const overflow = metrics.scrollWidth - metrics.innerWidth

  if (overflow > 0) {
    console.log(
      `[横向溢出] ${label}: scrollWidth=${metrics.scrollWidth}px, ` +
        `window.innerWidth=${metrics.innerWidth}px, 超出 ${overflow}px`,
    )
  }

  expect(
    metrics.scrollWidth,
    `${label} 横向溢出：scrollWidth=${metrics.scrollWidth}px > ` +
      `innerWidth=${metrics.innerWidth}px（超出 ${overflow}px）`,
  ).toBeLessThanOrEqual(metrics.innerWidth)
}

/* ---------- 一、横向溢出 ---------- */

for (const route of OVERFLOW_ROUTES) {
  test(`${route.name}无横向溢出`, async ({ page }) => {
    await page.goto(route.path)
    await waitForSettledLayout(page)
    await checkNoHorizontalOverflow(page, `${route.name} ${route.path}`)
  })
}

/* ---------- 二、关键内容与按钮可见性 ---------- */

test('总览页：添加项目按钮与卡片标题可见', async ({ page }) => {
  await page.goto('/overview')

  await expect(page.getByRole('button', { name: '添加项目' })).toBeVisible()
  await expect(page.getByRole('heading', { name: '项目', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: '审查记录', exact: true })).toBeVisible()
})

test('详情页：编辑计划与查看审查报告在视口内', async ({ page }) => {
  await page.goto('/projects/1')
  await expect(page.locator('.page-title')).toHaveText('E2E 示例项目')

  /* 用 toBeInViewport 而不是 toBeVisible：按钮可能被挤出屏幕但仍在 DOM 里，
     这正是要抓的情况 */
  await expect(page.getByRole('button', { name: '编辑计划' })).toBeInViewport()
  await expect(page.getByRole('button', { name: '查看审查报告' })).toBeInViewport()
})

test('导航随视口断点切换', async ({ page }) => {
  await page.goto('/overview')

  const width = page.viewportSize()?.width ?? 0
  /* 768 在 CSS 里也走移动端（@media (max-width: $breakpoint-md)） */
  const mobile = width <= 768

  if (mobile) {
    await expect(page.locator('.sidebar')).toBeHidden()
    await expect(page.locator('.van-tabbar')).toBeVisible()
    await expect(page.locator('.van-tabbar')).toBeInViewport()
  } else {
    await expect(page.locator('.sidebar')).toBeVisible()
    await expect(page.locator('.van-tabbar')).toBeHidden()
  }
})

test('Git 审查页：表格在容器内滚动，不撑爆页面', async ({ page }) => {
  await page.goto('/projects/1/git')
  await waitForSettledLayout(page)

  const tables = page.locator('.file-table, .history-table')
  await expect(tables.first()).toBeVisible()

  const count = await tables.count()
  for (let index = 0; index < count; index += 1) {
    const metrics = await tables.nth(index).evaluate((element) => {
      const rect = element.getBoundingClientRect()
      return {
        className: element.className,
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth,
        right: rect.right,
        innerWidth: window.innerWidth,
      }
    })

    /* 表格内容允许比容器宽（窄屏下靠内部横向滚动），
       但容器边界必须留在视口内；页面整体是否被撑爆由上面的溢出用例兜底 */
    expect(
      metrics.right,
      `${metrics.className} 右边界超出视口：right=${metrics.right}px > ` +
        `innerWidth=${metrics.innerWidth}px`,
    ).toBeLessThanOrEqual(metrics.innerWidth + 1)

    if (metrics.scrollWidth > metrics.clientWidth) {
      console.log(
        `[表格内滚动] ${metrics.className}: 内容宽 ${metrics.scrollWidth}px，` +
          `可视宽 ${metrics.clientWidth}px`,
      )
    }
  }
})

/* ---------- 三、外层布局固定，滚动只发生在主内容区 ---------- */
/* 回归：内容一多时整页（连带侧栏、面包屑）被顶出滚动条。
   窄屏两栏堆叠后内容必然超过一屏，正好用来验证滚动落在 .content 上 */
const FIXED_LAYOUT_ROUTES: LayoutRoute[] = [
  { path: '/projects/1/git', name: 'Git 审查页' },
  { path: '/projects/1/settings', name: '设置页' },
]

for (const route of FIXED_LAYOUT_ROUTES) {
  test(`${route.name}：整体不滚，滚动只发生在内容区`, async ({ page }) => {
    await page.goto(route.path)
    await waitForSettledLayout(page)

    const metrics = await page.evaluate(() => {
      const layout = document.querySelector<HTMLElement>('.layout')
      const content = document.querySelector<HTMLElement>('.content')

      return {
        innerHeight: window.innerHeight,
        docScrollHeight: document.documentElement.scrollHeight,
        bodyScrollHeight: document.body.scrollHeight,
        layoutHeight: layout?.getBoundingClientRect().height ?? 0,
        layoutOverflowY: layout === null ? '' : getComputedStyle(layout).overflowY,
        contentOverflowY: content === null ? '' : getComputedStyle(content).overflowY,
        contentClientHeight: content?.clientHeight ?? 0,
        contentScrollHeight: content?.scrollHeight ?? 0,
      }
    })

    /* 外框锁在视口高度，且明确裁掉溢出；浏览器文档本身不滚 */
    expect(metrics.layoutHeight).toBeLessThanOrEqual(metrics.innerHeight + 1)
    expect(metrics.layoutOverflowY).toBe('hidden')
    expect(metrics.docScrollHeight).toBeLessThanOrEqual(metrics.innerHeight + 1)
    expect(metrics.bodyScrollHeight).toBeLessThanOrEqual(metrics.innerHeight + 1)

    /* 内容区是滚动容器，且真的有可滚内容（窄屏两栏堆叠后一定超过一屏） */
    expect(metrics.contentOverflowY).toBe('auto')
    expect(metrics.contentClientHeight).toBeGreaterThan(0)

    const width = page.viewportSize()?.width ?? 0
    if (width <= 768) {
      expect(metrics.contentScrollHeight).toBeGreaterThan(metrics.contentClientHeight)
    }
  })
}
