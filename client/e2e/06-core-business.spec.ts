import { expect, test } from '@playwright/test'
import type { Page, Route } from '@playwright/test'
import { setupApiMocks } from './helpers/api-mock'

/* 第九阶段第三部分：项目生命周期里的两个写操作。

   1. 停用 / 启用：详情页「项目监控」开关 → PUT /api/projects/:id，
      请求体只有 { enabled }，成功后标题旁出现灰色「已停用」标签。
   2. 删除项目：二次确认弹窗要求把项目名原样敲一遍，
      名字不对时确认按钮禁用；点确认 → DELETE /api/projects/:id，
      成功后跳回 /overview。

   写请求默认会被 setupApiMocks 以 405 拒掉（它只放行 GET），
   所以这里用 overrideApi 精确接管 PUT / DELETE，返回 200 和页面需要的响应体；
   其余请求照旧 fallback 给 setupApiMocks。

   这一组是核心业务，不按手机视口裁掉：四个 Project 全跑。 */

test.beforeEach(async ({ page }) => {
  await setupApiMocks(page)
})

/* ---------- API 覆盖工具 ---------- */

const API_URL = /^https?:\/\/[^/]+\/api\//

/* 精确匹配 method + pathname 的 Mock；其余请求 fallback 给 setupApiMocks */
async function overrideApi(
  page: Page,
  method: string,
  path: string,
  handler: (route: Route) => void | Promise<void>,
): Promise<void> {
  await page.route(API_URL, async (route) => {
    const request = route.request()
    if (request.method() !== method) {
      await route.fallback()
      return
    }
    const { pathname } = new URL(request.url())
    if (pathname !== path) {
      await route.fallback()
      return
    }
    await handler(route)
  })
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/* projects 表的一行，字段与 client/src/api/projects.ts 的 Project 对齐。
   里面只填了详情页会读到的值，形状保持一致是为了让页面按真实数据渲染 */
function mockProject(enabled: number) {
  return {
    id: 1,
    name: 'E2E 示例项目',
    repo_path: 'C:/e2e/demo-repo',
    branch: 'main',
    timezone: 'Asia/Shanghai',
    description: null,
    enabled,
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
}

/* ---------- 一、停用 / 启用 ---------- */

test('停用与启用项目：PUT 带正确的 enabled，停用后出现灰色标签', async ({ page }) => {
  const putBodies: unknown[] = []

  /* 状态重置。每个用例本来是独立的浏览器上下文，这里仍然显式把项目固定成
     「启用」再开始：一旦将来改成复用 storageState 或串行共享上下文，
     上一次跑完留下的 enabled=0 不会把「停用」这一下变成空操作
     （handleToggleEnabled 遇到值没变会直接 return，不发 PUT）。

     注意详情页读的是列表接口 GET /api/projects（后端没有单条 GET），
     不是 GET /api/projects/1，所以这里重置的是列表那份。 */
  let enabled = 1

  await overrideApi(page, 'GET', '/api/projects', (route) =>
    route.fulfill({ status: 200, json: [mockProject(enabled)] }),
  )

  /* PUT 按请求体里的 enabled 回一份更新后的项目：
     页面拿到之后会把本页的 project 和 store 里的列表一起换掉 */
  await overrideApi(page, 'PUT', '/api/projects/1', async (route) => {
    const raw = route.request().postData() ?? '{}'
    const body = JSON.parse(raw) as { enabled?: number }
    putBodies.push(body)
    enabled = body.enabled ?? 1
    await route.fulfill({ status: 200, json: mockProject(enabled) })
  })

  const waitForPut = () =>
    page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' &&
        new URL(response.url()).pathname === '/api/projects/1',
    )

  await page.goto('/projects/1')
  await expect(page.locator('.page-title')).toHaveText('E2E 示例项目')

  const monitorSwitch = page.getByRole('switch')
  await expect(monitorSwitch).toHaveAttribute('aria-checked', 'true')
  await expect(page.locator('.project-off-tag')).toHaveCount(0)

  // 停用：先等 PUT 真正返回并确认响应体，再等 UI 渲染出标签
  const disableResponse = waitForPut()
  await monitorSwitch.click()

  expect((await disableResponse).status()).toBe(200)
  expect(putBodies[0]).toEqual({ enabled: 0 })

  /* 标签是 PUT 成功、project.value 被替换之后才渲染的。
     这里用显式的 5s 自动等待，等它出现在 DOM 里再做文字 / 类名断言——
     类名沿用 Vant 的 van-tag--default（type="default" 的灰档，
     当前版本 Vant 的 Tag.mjs 与 index.css 里仍是这个名字，没有改） */
  const offTag = page.locator('.project-off-tag')
  await expect(offTag).toBeVisible({ timeout: 5_000 })
  await expect(offTag).toHaveText('已停用')
  await expect(offTag).toHaveClass(/van-tag--default/)
  await expect(monitorSwitch).toHaveAttribute('aria-checked', 'false')
  await expect(page.getByText('已停用项目，定时审查已暂停')).toBeVisible()

  // 启用：同样先等 PUT 返回，再等标签消失
  const enableResponse = waitForPut()
  await monitorSwitch.click()

  expect((await enableResponse).status()).toBe(200)
  expect(putBodies[1]).toEqual({ enabled: 1 })

  await expect(offTag).toHaveCount(0)
  await expect(monitorSwitch).toHaveAttribute('aria-checked', 'true', { timeout: 5_000 })
})

/* ---------- 二、删除项目 ---------- */

test('删除项目：名称不符时确认禁用，确认后 DELETE 成功并跳回总览', async ({ page }) => {
  const deleteRequests: string[] = []
  let deleted = false

  /* 删除成功后侧栏会重新拉一次项目列表，这里跟着返回空列表，
     不必让一个已经删掉的项目继续挂在侧栏上 */
  await overrideApi(page, 'GET', '/api/projects', (route) =>
    route.fulfill({ status: 200, json: deleted ? [] : [mockProject(1)] }),
  )
  await overrideApi(page, 'DELETE', '/api/projects/1', async (route) => {
    deleteRequests.push(route.request().method())
    deleted = true
    // 留一点在途时间，好断言「删除中...」的禁用态
    await delay(300)
    await route.fulfill({ status: 200, json: { ok: true } })
  })

  await page.goto('/projects/1')
  await expect(page.locator('.page-title')).toHaveText('E2E 示例项目')

  await page.getByRole('button', { name: '删除项目' }).click()

  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('heading', { name: '删除项目' })).toBeVisible()

  const confirmButton = page.locator('.dialog-footer .btn--danger')
  const nameInput = dialog.locator('.delete-input')

  // 名字不对：确认按钮禁用
  await nameInput.fill('不对的项目名')
  await expect(confirmButton).toBeDisabled()

  // 清空后输入正确名称：按钮变为可点
  await nameInput.fill('')
  await expect(confirmButton).toBeDisabled()
  await nameInput.fill('E2E 示例项目')
  await expect(confirmButton).toBeEnabled()
  await expect(confirmButton).toHaveText('确认删除')

  // 确认删除：请求成功 + 在途禁用 + 跳回总览
  const deleteResponse = page.waitForResponse(
    (response) => response.request().method() === 'DELETE',
  )
  await confirmButton.click()

  await expect(page.locator('.dialog-footer .btn--danger')).toHaveText('删除中...')
  await expect(page.locator('.dialog-footer .btn--danger')).toBeDisabled()

  const response = await deleteResponse
  expect(response.status()).toBe(200)
  expect(deleteRequests).toEqual(['DELETE'])

  await expect(page).toHaveURL(/\/overview$/)
  await expect(page.locator('.page-title')).toHaveText('项目总览')
  await expect(page.getByText('项目已删除')).toBeVisible()
  // 弹窗随路由切换一起消失
  await expect(page.getByRole('dialog')).toBeHidden()
})
