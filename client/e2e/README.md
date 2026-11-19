# E2E 测试（Playwright）

独立于 `src/__tests__/` 的 Vitest 单元测试。统一用 Chromium，四个视口：
`mobile` 375×812、`mobile-large` 430×932、`tablet` 768×1024、`desktop` 1440×900。

## 用例清单

| 文件 | 覆盖内容 |
| --- | --- |
| `01-smoke.spec.ts` | 主要路由在四个视口下能加载、导航随断点切换、无未处理错误 |
| `02-layout.spec.ts` | 横向溢出、关键按钮与卡片标题可见性、表格内部滚动 |
| `03-navigation.spec.ts` | 移动端底部 Tab 切换与高亮、桌面侧边栏跳转 |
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

## 产物

- `test-results/`：失败截图、trace、视频、JUnit 报告
- `playwright-report/`：HTML 报告

两个目录都已在 `client/.gitignore` 中。失败用例可用
`npx playwright show-trace test-results/<case>/trace.zip` 回放。
