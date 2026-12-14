import { expect, test } from '@playwright/test'
import type { Page, Route } from '@playwright/test'
import { setupApiMocks } from './helpers/api-mock'

/* 第九阶段第二部分：添加项目表单的校验与提交。

   路由是 /add-project（router/index.ts 的 name: 'add-project'）。
   测试只在 mobile 375 / mobile-large 430 两个手机视口运行；
   tablet 768 与 desktop 1440 跳过（本阶段是移动端交互测试）。

   默认的 GET Mock 由 helpers/api-mock.ts 提供。这里只在需要时追加
   POST / 覆盖用的路由：后注册的路由先匹配，没匹配上的走 route.fallback()
   落回 setupApiMocks，所以不影响页面其余接口。

   只断言真实 UI 行为，不改业务代码。组件里没有的地方（例如「提交中」
   是按钮文案而不是 spinner、成功后没有 Toast）就按实际表现断言，
   不为了对齐预期去改组件。 */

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

/* 本地仓库连接检查：三项全过（server/src/routes/check.ts 的形状） */
const CHECK_OK = {
  pathAccessible: true,
  isGitRepo: true,
  branchExists: true,
  errors: [],
}

/* 本地仓库连接检查：路径不存在（check.ts 的失败形状） */
const CHECK_FAIL = {
  pathAccessible: false,
  isGitRepo: false,
  branchExists: false,
  errors: ['fatal: not a git repository (or any of the parent directories): .git'],
}

/* 建项目成功。Step1Connect 只读 project.id（见 saveLocalProject） */
const CREATE_OK = {
  id: 42,
  name: 'E2E 新建项目',
  repo_path: 'C:/e2e/new-repo',
  branch: 'main',
  timezone: 'Asia/Shanghai',
  description: null,
  enabled: 1,
  auto_review_enabled: 0,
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
  created_at: '2026-11-20 00:00:00',
  updated_at: '2026-11-20 00:00:00',
}

/* 一条平台授权，形状与 client/src/api/settings.ts 的 PlatformCredential 对齐 */
const CREDENTIAL_GITHUB = {
  id: 1,
  platform: 'github',
  account_name: 'paddie',
  created_at: '2026-11-01 00:00:00',
  updated_at: '2026-11-01 00:00:00',
}

/* 远端仓库检测成功（CheckRemoteSuccess 的形状） */
const REMOTE_OK = {
  ok: true,
  full_name: 'paddie/GitProgressGuard',
  html_url: 'https://github.com/paddie/GitProgressGuard',
  default_branch: 'main',
  recent_push: null,
  private: false,
}

/* ---------- 收集浏览器侧错误 ---------- */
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

/* 统计 /api/** 请求路径，用来断言「没有发出请求」 */
function trackApiRequests(page: Page): string[] {
  const paths: string[] = []
  page.on('request', (request) => {
    const { pathname } = new URL(request.url())
    if (pathname.startsWith('/api/')) paths.push(pathname)
  })
  return paths
}

/* $color-danger（variables.scss）= #d92d20 */
const DANGER_COLOR = 'rgb(217, 45, 32)'

const nextButton = (page: Page) => page.getByRole('button', { name: '下一步' })

test.describe('添加项目表单', () => {
  test.skip(({ viewport }) => (viewport?.width ?? 0) > 430, '仅在 mobile / mobile-large 视口运行')

  /* ---------- 一、必填校验 ---------- */

  test('空表单点击下一步：显示红色字段错误且不发请求', async ({ page }) => {
    const requests = trackApiRequests(page)

    await page.goto('/add-project')
    await expect(page.locator('.page-title')).toHaveText('添加项目')
    await expect(page.locator('.source-switch')).toBeVisible()

    // 等首屏的 GET /api/settings/credentials 落地，再记基线
    await page.waitForTimeout(500)
    const baseline = requests.length

    await nextButton(page).click()

    const fieldErrors = page.locator('.field-error')
    await expect(fieldErrors).toHaveCount(2)
    await expect(fieldErrors.nth(0)).toHaveText('项目名称必填')
    await expect(fieldErrors.nth(1)).toHaveText('本地仓库路径必填')

    // 提示确实是红色的（.field-error 用 $color-danger）
    const colors = await fieldErrors.evaluateAll((nodes) =>
      nodes.map((node) => getComputedStyle(node).color),
    )
    expect(colors).toEqual([DANGER_COLOR, DANGER_COLOR])

    // 校验没通过：一个请求都不该发，仍停在第 1 步
    await page.waitForTimeout(300)
    expect(requests.length, `校验失败后仍发出了请求：${requests.slice(baseline).join(', ')}`).toBe(
      baseline,
    )
    await expect(page.locator('.stepper-item--active .stepper-label')).toHaveText('连接仓库')
  })

  test('项目名称只有空格：仍按未填写处理，不发请求', async ({ page }) => {
    const requests = trackApiRequests(page)

    await page.goto('/add-project')
    await expect(page.locator('.source-switch')).toBeVisible()
    await page.waitForTimeout(500)
    const baseline = requests.length

    await page.locator('#project-name').fill('   ')
    await nextButton(page).click()

    await expect(page.locator('.field-error').nth(0)).toHaveText('项目名称必填')
    await expect(page.locator('.field-error').nth(1)).toHaveText('本地仓库路径必填')

    await page.waitForTimeout(300)
    expect(requests.length).toBe(baseline)
  })

  /* ---------- 二、非法输入 ---------- */

  test('非法仓库路径：连接检查报红点与红色提示，且不创建项目', async ({ page }) => {
    const createRequests: string[] = []

    await overrideApi(page, 'POST', '/api/projects/check', (route) =>
      route.fulfill({ status: 200, json: CHECK_FAIL }),
    )
    // 这个用例不该走到创建：注册了监听，一旦命中就记下来并返回成功，最后断言为 0
    await overrideApi(page, 'POST', '/api/projects', (route) => {
      createRequests.push(route.request().postData() ?? '')
      return route.fulfill({ status: 200, json: CREATE_OK })
    })

    await page.goto('/add-project')
    await expect(page.locator('.source-switch')).toBeVisible()

    await page.locator('#project-name').fill('非法路径项目')
    await page.locator('#repo-path').fill('C:/不存在的仓库')
    await nextButton(page).click()

    // 右栏三项全部转红，底部说明整条变成后端原因
    await expect(page.locator('.check-status--fail')).toHaveCount(3)
    await expect(page.locator('.check-note')).toContainText('路径可访问：路径不存在或无法访问')
    await expect(page.locator('.check-note')).toHaveClass(/note-tip--error/)

    // 按钮恢复可点，仍停在第 1 步；没有创建请求
    await expect(nextButton(page)).toBeEnabled()
    await expect(page.locator('.stepper-item--active .stepper-label')).toHaveText('连接仓库')
    expect(createRequests, `检查未通过却发出了创建请求：${createRequests.join(', ')}`).toHaveLength(
      0,
    )
  })

  /* ---------- 三、正常输入（外部托管平台） ---------- */

  test('外部平台：缺少仓库名给出提示；补齐并检测成功后可继续', async ({ page }) => {
    await overrideApi(page, 'GET', '/api/settings/credentials', (route) =>
      route.fulfill({ status: 200, json: [CREDENTIAL_GITHUB] }),
    )
    await overrideApi(page, 'POST', '/api/projects/check-remote', async (route) => {
      // 留一点在途时间，好断言按钮的「检测中...」状态
      await delay(300)
      await route.fulfill({ status: 200, json: REMOTE_OK })
    })

    await page.goto('/add-project')
    await page.getByRole('radio', { name: '外部托管平台' }).click()
    await expect(page.getByRole('radio', { name: '外部托管平台' })).toHaveAttribute(
      'aria-checked',
      'true',
    )

    // 已授权平台来自 Mock 的列表
    const platformSelect = page.locator('#platform')
    await expect(platformSelect).toBeEnabled()
    await platformSelect.selectOption('github')

    // 选中平台后所有者自动回填账号名；仓库名还空着，按钮灰着并给出原因
    await expect(page.locator('#repo-owner')).toHaveValue('paddie')
    await expect(page.locator('.panel-hint')).toHaveText('请填写完整的 Owner 和 Repo')
    await expect(page.locator('.btn--primary')).toBeDisabled()

    // 补上仓库名：项目名没被手改过，跟着自动填
    await page.locator('#repo-name').fill('GitProgressGuard')
    await expect(page.locator('#project-name')).toHaveValue('GitProgressGuard')
    await expect(page.locator('.panel-hint')).toHaveText('请先点击「检测仓库」')

    // 检测：先出现检测中，成功后三项全绿
    await page.getByRole('button', { name: '检测仓库' }).click()
    await expect(page.getByRole('button', { name: '检测中...' })).toBeVisible()

    await expect(page.locator('.check-status--pass')).toHaveCount(3)
    await expect(page.locator('.check-note')).toContainText('已连接外部托管平台')
    await expect(page.locator('.check-note')).toHaveClass(/note-tip--success/)
    // 分支用远端返回的默认分支，不是猜的 main
    await expect(page.locator('#branch')).toHaveValue('main')

    await expect(nextButton(page)).toBeEnabled()
  })

  /* ---------- 四、提交反馈 ---------- */

  test('提交：按钮显示提交中且禁用，防重复提交，成功提示后进入第 2 步', async ({ page }) => {
    const issues = collectBrowserIssues(page)
    const createRequests: string[] = []

    await overrideApi(page, 'POST', '/api/projects/check', (route) =>
      route.fulfill({ status: 200, json: CHECK_OK }),
    )
    await overrideApi(page, 'POST', '/api/projects', async (route) => {
      createRequests.push(route.request().postData() ?? '')
      // 延迟返回，留出观察 Loading 与尝试重复点击的窗口
      await delay(800)
      await route.fulfill({ status: 200, json: CREATE_OK })
    })

    await page.goto('/add-project')
    await expect(page.locator('.source-switch')).toBeVisible()

    await page.locator('#project-name').fill('E2E 新建项目')
    await page.locator('#repo-path').fill('C:/e2e/new-repo')
    await nextButton(page).click()

    // 提交中：按钮换文案并且禁用（组件里没有 spinner，这就是它的 Loading 表现）
    const submittingButton = page.getByRole('button', { name: '提交中...' })
    await expect(submittingButton).toBeVisible()
    await expect(submittingButton).toBeDisabled()

    // 等创建请求真正发出后，强行再点一次：disabled 按钮收不到点击，
    // 请求仍然只有一条
    await expect.poll(() => createRequests.length).toBe(1)
    await submittingButton.click({ force: true, timeout: 2_000 }).catch(() => undefined)

    // 成功反馈：右侧说明框变绿（这个流程没有 Toast，反馈就是这条绿框）
    await expect(page.locator('.check-note')).toHaveText('连接成功，正在进入下一步...')
    await expect(page.locator('.check-note')).toHaveClass(/note-tip--success/)

    // 1.5 秒后自动进第 2 步
    await expect(page.locator('.stepper-item--active .stepper-label')).toHaveText('建立计划', {
      timeout: 5_000,
    })
    await expect(page.locator('.source-switch')).toBeHidden()

    // 防重复提交：始终只有一条创建请求，内容与表单一致
    expect(createRequests).toHaveLength(1)
    expect(JSON.parse(createRequests[0])).toMatchObject({
      name: 'E2E 新建项目',
      repoPath: 'C:/e2e/new-repo',
      branch: 'main',
    })

    expect(issues, `提交流程出现浏览器错误：\n${issues.join('\n')}`).toEqual([])
  })

  /* ---------- 五、完整 Happy Path ---------- */

  /* 第 1 步建项目 → 第 2 步建里程碑 + 任务 → 第 3 步确认计划 →
     第 4 步成功页 → 返回总览，全程走真实组件，只 Mock 写接口。

     注意两处和直觉不同的真实表现（不改组件，按实际断言）：
     1. 第 2 步的「保存计划」不是点一个提交按钮，而是点「下一步」时
        由 syncPlan 逐条 POST（见 Step2Plan 的 handleNext）；
     2. 走完向导没有 Toast，也没有自动跳路由：第 4 步是一整页成功页
        （「项目添加成功」），用户点「返回项目总览」才回到 /overview。 */
  test('完整添加项目：从第 1 步走到成功页，返回总览后能看到新项目', async ({ page }) => {
    const issues = collectBrowserIssues(page)

    const NEW_PROJECT_ID = 99
    const NEW_MILESTONE_ID = 901
    const NEW_TASK_ID = 801

    interface MockMilestone {
      id: number
      project_id: number
      title: string
      due_date: string | null
      status: string
      done_criteria: string | null
      completed_at: string | null
      created_at: string
      updated_at: string
    }

    interface MockTask {
      id: number
      project_id: number
      milestone_id: number | null
      title: string
      status: string
      weight: number
      due_date: string | null
      done_criteria: string | null
      assignee: string | null
      created_at: string
      updated_at: string
    }

    const createProjectBodies: unknown[] = []
    const createMilestoneBodies: unknown[] = []
    const createTaskBodies: unknown[] = []
    const milestones: MockMilestone[] = []
    const tasks: MockTask[] = []
    let projectCreated = false

    const createdProject = {
      ...CREATE_OK,
      id: NEW_PROJECT_ID,
      name: 'E2E 完整流程项目',
      repo_path: 'C:/e2e/full-flow',
    }

    // 第 1 步：连接检查 + 建项目（id 99）
    await overrideApi(page, 'POST', '/api/projects/check', (route) =>
      route.fulfill({ status: 200, json: CHECK_OK }),
    )
    await overrideApi(page, 'POST', '/api/projects', (route) => {
      createProjectBodies.push(JSON.parse(route.request().postData() ?? '{}'))
      projectCreated = true
      return route.fulfill({ status: 200, json: createdProject })
    })

    /* 第 2 步进来会读一次已存计划；第 3、4 步还会再读。
       返回同一个数组，第 2 步建出来的东西后面几步都看得到 */
    await overrideApi(page, 'GET', `/api/projects/${NEW_PROJECT_ID}/milestones`, (route) =>
      route.fulfill({ status: 200, json: milestones }),
    )
    await overrideApi(page, 'GET', `/api/projects/${NEW_PROJECT_ID}/tasks`, (route) =>
      route.fulfill({ status: 200, json: tasks }),
    )

    // 第 2 步「下一步」时逐条落库
    await overrideApi(page, 'POST', `/api/projects/${NEW_PROJECT_ID}/milestones`, (route) => {
      const body = JSON.parse(route.request().postData() ?? '{}') as {
        title: string
        status?: string
        dueDate?: string
        doneCriteria?: string
      }
      createMilestoneBodies.push(body)

      const created: MockMilestone = {
        id: NEW_MILESTONE_ID,
        project_id: NEW_PROJECT_ID,
        title: body.title,
        due_date: body.dueDate ?? null,
        status: body.status ?? 'not_started',
        done_criteria: body.doneCriteria ?? null,
        completed_at: null,
        created_at: '2026-11-20 00:00:00',
        updated_at: '2026-11-20 00:00:00',
      }
      milestones.push(created)
      return route.fulfill({ status: 200, json: created })
    })
    await overrideApi(page, 'POST', `/api/projects/${NEW_PROJECT_ID}/tasks`, (route) => {
      const body = JSON.parse(route.request().postData() ?? '{}') as {
        title: string
        status?: string
        weight?: number
        milestoneId?: number | null
        dueDate?: string
        doneCriteria?: string
      }
      createTaskBodies.push(body)

      const created: MockTask = {
        id: NEW_TASK_ID,
        project_id: NEW_PROJECT_ID,
        milestone_id: body.milestoneId ?? null,
        title: body.title,
        status: body.status ?? 'not_started',
        weight: body.weight ?? 1,
        due_date: body.dueDate ?? null,
        done_criteria: body.doneCriteria ?? null,
        assignee: null,
        created_at: '2026-11-20 00:00:00',
        updated_at: '2026-11-20 00:00:00',
      }
      tasks.push(created)
      return route.fulfill({ status: 200, json: created })
    })

    // 建完之后侧栏要能看到新项目
    await overrideApi(page, 'GET', '/api/projects', (route) =>
      route.fulfill({ status: 200, json: projectCreated ? [createdProject] : [CREATE_OK] }),
    )
    // 总览页的项目表格
    await overrideApi(page, 'GET', '/api/projects/overview', (route) =>
      route.fulfill({
        status: 200,
        json: {
          projects: [
            {
              id: NEW_PROJECT_ID,
              name: 'E2E 完整流程项目',
              repo_path: 'C:/e2e/full-flow',
              branch: 'main',
              timezone: 'Asia/Shanghai',
              enabled: 1,
              completion_rate: 0,
              next_milestone: 'M1 核心流程可用',
              next_milestone_due_date: null,
              last_review_at: null,
              latest_head: null,
              review_count: 0,
            },
          ],
          recent_reviews: [],
        },
      }),
    )

    /* ---------- 第 1 步 ---------- */
    await page.goto('/add-project')
    await expect(page.locator('.source-switch')).toBeVisible()

    await page.locator('#project-name').fill('E2E 完整流程项目')
    await page.locator('#repo-path').fill('C:/e2e/full-flow')
    await nextButton(page).click()

    await expect(page.locator('.stepper-item--active .stepper-label')).toHaveText('建立计划', {
      timeout: 5_000,
    })

    // 整个流程只应该建一次项目
    expect(createProjectBodies).toHaveLength(1)
    expect(createProjectBodies[0]).toMatchObject({
      name: 'E2E 完整流程项目',
      repoPath: 'C:/e2e/full-flow',
      branch: 'main',
    })

    /* ---------- 第 2 步 ---------- */
    await expect(page.locator('#milestone-title')).toBeVisible()
    await page.locator('#milestone-title').fill('M1 核心流程可用')

    // 任务走弹窗添加
    await page.getByRole('button', { name: '+ 添加任务' }).click()
    const taskDialog = page.getByRole('dialog')
    await expect(taskDialog).toBeVisible()
    await page.locator('#task-title').fill('完成完整流程')
    await taskDialog.getByRole('button', { name: '保存' }).click()
    await expect(taskDialog).toBeHidden()
    await expect(page.locator('.task-row')).toContainText('完成完整流程')

    // 收下这条里程碑，再点「下一步」落库
    await page.getByRole('button', { name: '完成', exact: true }).click()
    await expect(page.locator('.preview-item')).toContainText('M1 核心流程可用')

    const planNext = page.locator('.plan-actions .btn--primary')
    await expect(planNext).toBeEnabled()
    await planNext.click()

    /* ---------- 第 3 步：确认计划 ---------- */
    await expect(page.locator('.stepper-item--active .stepper-label')).toHaveText('审查计划', {
      timeout: 5_000,
    })
    await expect(page.locator('.milestone-title')).toContainText('M1 核心流程可用')
    await expect(page.locator('.milestone-task')).toHaveText('完成完整流程')

    expect(createMilestoneBodies).toHaveLength(1)
    expect(createMilestoneBodies[0]).toMatchObject({
      title: 'M1 核心流程可用',
      status: 'not_started',
    })
    expect(createTaskBodies).toHaveLength(1)
    expect(createTaskBodies[0]).toMatchObject({
      title: '完成完整流程',
      status: 'not_started',
      weight: 1,
      milestoneId: NEW_MILESTONE_ID,
    })

    await page.locator('.review-actions .btn--primary').click()

    /* ---------- 第 4 步：成功页 ---------- */
    // 没有 Toast：这一整页就是成功反馈
    await expect(page.locator('.done-title')).toHaveText('项目添加成功', { timeout: 5_000 })
    await expect(page.locator('.done-subtitle')).toContainText('E2E 完整流程项目')
    await expect(page.locator('.receipt-path')).toHaveText('C:/e2e/full-flow')
    // 收据里的计划数量是第 4 步现拉的两份接口算出来的
    await expect(page.locator('.receipt-list')).toContainText('1 个里程碑，1 项任务')

    await page.getByRole('button', { name: '返回项目总览' }).click()

    /* ---------- 回到总览 ---------- */
    await expect(page).toHaveURL(/\/overview$/)
    await expect(page.locator('.page-title')).toHaveText('项目总览')
    await expect(page.locator('.project-name', { hasText: 'E2E 完整流程项目' })).toBeVisible()

    expect(issues, `完整流程出现浏览器错误：\n${issues.join('\n')}`).toEqual([])
  })
})
