# E2E 测试（Playwright）

独立于 `src/__tests__/` 的 Vitest 单元测试。统一用 Chromium，四个视口：
`mobile` 375×812、`mobile-large` 430×932、`tablet` 768×1024、`desktop` 1440×900。

## 用例清单

| 文件 | 覆盖内容 |
| --- | --- |
| `01-smoke.spec.ts` | 主要路由在四个视口下能加载、导航随断点切换、无未处理错误 |
| `02-layout.spec.ts` | 横向溢出、关键按钮与卡片标题可见性、表格内部滚动 |
| `03-navigation.spec.ts` | 移动端底部 Tab 切换与高亮、桌面侧边栏跳转 |
| `04-interaction-basic.spec.ts` | 移动端导航交互（高亮、重复点击、浏览器返回）与删除项目弹窗（开合、宽度、取消 / X / 遮罩关闭） |
| `05-form-interaction.spec.ts` | 添加项目表单：必填校验、非法路径检查、外部平台检测、提交 Loading / 防重复、完整 Happy Path（第 1→4 步到总览） |
| `06-core-business.spec.ts` | 项目生命周期：停用 / 启用（PUT `enabled`、灰色「已停用」标签）、删除项目（名称确认、DELETE、跳回总览） |
| `overview.mobile.spec.ts` | 早期总览页移动端冒烟（走真实测试后端） |

## 首次准备

```bash
cd client
npm i
node node_modules/@playwright/test/cli.js install chromium
```

## 运行

```bash
cd client
npm run test:e2e          # 无头跑全部用例（自动拉起前端 + 后端）
npm run test:e2e:ui       # UI 模式，本地调试用
npm run test:e2e:report   # 打开上一次的 HTML 报告
```

只测前端壳、不启动后端：

```bash
E2E_BACKEND=0 npm run test:e2e
```

## CI（Gitee Go）

`.workflow/流水线-202611041745.yml` 的 `mobile-e2e-tests` Job 单独跑这一套，不依赖后端：

- `E2E_BACKEND=0`：只拉起 Vite，接口全部走 `setupApiMocks`
- `CI=true`：单 worker、失败重试 2 次、用例超时放宽（见 `playwright.config.ts`）
- 浏览器装在仓库内 `.playwright-browsers`（`PLAYWRIGHT_BROWSERS_PATH`），
  该目录进 Gitee Go `caches`，版本没变时不再重新下载
- 命令：`npm run test:e2e:ci`（即 `playwright test`）
- 产物：`playwright-report/` 和 `test-results/` 作为 artifacts 上传

## API Mock

`helpers/api-mock.ts` 的 `setupApiMocks(page)` 会拦截所有 `/api/**` 请求，返回稳定的假数据，
E2E 因此不依赖后端真实数据，也不会再因空库 404 产生 console.error。
必须在 `page.goto` 之前调用（通常放在 `beforeEach` 里）。

新增接口时补到 `resolveMock`。未覆盖的接口会返回 200 空对象，并在测试输出里打印
`[api-mock] 未覆盖的接口` 警告。

**约定**：所有布局 / DOM 渲染用例必须在 `beforeEach` 里调用 `setupApiMocks(page)`，
不能依赖测试后端的数据库状态。确实需要真实后端（例如验证 POST 提交后的落库流程）的
交互测试，单独放一个 spec，并在文件头注释说明为什么不能 Mock；不要和布局用例混在同一个文件里。

## 端口与数据隔离

| 服务 | 端口 | 说明 |
| ---- | ---- | ---- |
| Vite | 5273 | `--strictPort`，不占用开发时的 5173 |
| 测试后端 | 3100 | `NODE_ENV=test`，`db.ts` 走 `:memory:`，绝不连接 `server/data.db` |

`playwright.config.ts` 里两个 `webServer` 都是 `reuseExistingServer: false`：
端口被占用时直接失败，不会复用可能连着真实库的进程。

## 端口占用 / ERR_CONNECTION_REFUSED

Playwright 正常退出时会杀掉 webServer 进程树，但测试被 Ctrl+C、IDE 强制停止
或异常中断后，Vite / 测试后端可能残留并继续占着 5273 / 3100。

`npm run test:e2e` 和 `npm run test:e2e:ui` 会先自动执行
`npm run e2e:free-ports`，清掉这两个端口上的残留进程，再启动测试。

如果是直接调用 `npx playwright test`（或在 VS Code 里点运行）绕过了 npm 钩子，
遇到 `port is already used` 或页面报 `ERR_CONNECTION_REFUSED` 时，手动执行：

```bash
npm run e2e:free-ports
```

仍然不行就手动结束占用端口的 node 进程：

```bash
# Windows
netstat -ano | findstr :5273
taskkill /PID <pid> /T /F
```

只清理 E2E 的 5273 / 3100；开发用的 5173 / 3000 不受影响。

## 产物

- `test-results/`：失败截图、trace、视频、JUnit 报告
- `playwright-report/`：HTML 报告

两个目录都已在 `client/.gitignore` 中。失败用例可用
`npx playwright show-trace test-results/<case>/trace.zip` 回放。
