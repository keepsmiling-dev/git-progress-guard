import { defineConfig } from '@playwright/test'

/* E2E 走独立端口：前端 5273、后端 3100。
   刻意不用开发时的 5173 / 3000——本地开着开发服务也能跑测试，
   而且 reuseExistingServer 全部关掉，避免复用到连着真实库的后端。

   E2E_BACKEND=0 时只拉前端，做纯前端壳测试（总览页会显示接口不可用）。 */
const WEB_PORT = 5273
const API_PORT = 3100
const backendEnabled = process.env.E2E_BACKEND !== '0'

const frontendServer = {
  name: 'client',
  /* 直接跑 vite 的入口，不再走 `npm run dev`：
     npm 在 Windows 上会多套一层 cmd / node，退出时进程树更难杀干净。
     webServer 默认以配置文件所在目录（client/）为 cwd，路径照常可解析 */
  command: `node node_modules/vite/bin/vite.js --host 127.0.0.1 --port ${WEB_PORT} --strictPort`,
  url: `http://127.0.0.1:${WEB_PORT}`,
  reuseExistingServer: false,
  timeout: 120_000,
  /* 前端代码里的 API_ORIGIN 读这个变量（src/api/config.ts） */
  env: { VITE_API_ORIGIN: `http://127.0.0.1:${API_PORT}` },
  /* POSIX 下先 SIGTERM 再兜底 SIGKILL；Windows 忽略这一项，
     Playwright 在那里直接走 taskkill /T /F。
     异常中断留下的进程由 scripts/free-e2e-ports.mjs 在下一轮开始前清掉 */
  gracefulShutdown: { signal: 'SIGTERM' as const, timeout: 5_000 },
}

const backendServer = {
  name: 'server',
  /* 从仓库根目录启动：dotenv 读根目录的 .env；
     数据库路径由 db.ts 用文件位置定位，与 cwd 无关 */
  cwd: '..',
  command: 'node node_modules/tsx/dist/cli.mjs server/src/index.ts',
  url: `http://127.0.0.1:${API_PORT}/api/health`,
  reuseExistingServer: false,
  timeout: 120_000,
  /* NODE_ENV=test 让 db.ts 使用 :memory:（见 server/src/db.ts），
     绝不连接 server/data.db；进程退出即丢弃，无需清理 */
  env: { NODE_ENV: 'test', PORT: String(API_PORT) },
  /* 同前端：只对 POSIX 生效，Windows 上由 taskkill 负责 */
  gracefulShutdown: { signal: 'SIGTERM' as const, timeout: 5_000 },
}

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  /* CI 的 Windows 代理机比本地慢（冷启动 Vite、单 worker、2 次重试），
     用例超时放宽到 60s；本地保持 30s，跑得快、问题暴露得也快 */
  timeout: process.env.CI ? 60_000 : 30_000,
  expect: { timeout: process.env.CI ? 15_000 : 10_000 },

  outputDir: 'test-results',

  reporter: [
    ['list'],
    ['html', { outputFolder: 'playwright-report', open: 'never' }],
    ['junit', { outputFile: 'test-results/junit.xml' }],
  ],

  use: {
    baseURL: `http://127.0.0.1:${WEB_PORT}`,
    /* 失败留证：截图 + trace；trace 只在失败时保留，跑批不会无限膨胀 */
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    video: 'retain-on-failure',
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
  },

  /* 四个专属视口，覆盖 $breakpoint-md（768）两侧和 $breakpoint-lg（1200）以上：
     mobile / mobile-large 走手机布局，tablet 恰好落在 768 断点上（≤768 走移动端），
     desktop 走完整桌面两栏布局。第一阶段全部用 Chromium */
  projects: [
    {
      name: 'mobile',
      use: {
        browserName: 'chromium',
        viewport: { width: 375, height: 812 },
        isMobile: true,
        hasTouch: true,
      },
    },
    {
      name: 'mobile-large',
      use: {
        browserName: 'chromium',
        viewport: { width: 430, height: 932 },
        isMobile: true,
        hasTouch: true,
      },
    },
    {
      name: 'tablet',
      use: {
        browserName: 'chromium',
        viewport: { width: 768, height: 1024 },
        hasTouch: true,
      },
    },
    {
      name: 'desktop',
      use: {
        browserName: 'chromium',
        viewport: { width: 1440, height: 900 },
      },
    },
  ],

  webServer: backendEnabled ? [frontendServer, backendServer] : [frontendServer],
})
