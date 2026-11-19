# E2E 测试（Playwright）

独立于 `src/__tests__/` 的 Vitest 单元测试。当前只有 Chromium + iPhone 14 Pro 视口。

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
