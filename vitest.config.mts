import { defineConfig } from 'vitest/config'

/* 后端单元测试配置（前端在 client/vitest.config.ts，环境是 jsdom）。
   这里只跑 server/src 下的纯函数和内存库测试，环境用 node：
   better-sqlite3、child_process 这些在 jsdom 里没有意义。

   include 必须限定在 server/src 下，而且**不要用 --dir / --root 收窄范围**：
   vitest 一旦换 root，vi.mock('../db') 就静默失效——mock 不生效，测试里的
   DELETE FROM tasks 会落到真实的 server/data.db 上（2026-11-16 真发生过，
   整张 tasks 表被清空）。路径写在这里，root 保持仓库根目录，mock 才按测试
   文件的相对路径解析。
   前端测试从 client/ 目录跑，读的是 client/vitest.config.ts，不会被这条扫到。 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['server/src/**/*.spec.ts'],
    coverage: {
      provider: 'v8',
      /* lcov 给质量平台和 CI 下游读（coverage/lcov.info）；text 看终端，
         html 给人点开看，json 留给脚本解析。 */
      reporter: ['text', 'json', 'html', 'lcov'],
      /* 第一版只做基线，不设阈值。include 收在 server/src，
         路由 / 脚本 / 入口还没测，先排除掉，免得低百分比全是噪声。
         db.ts 已有 db.spec.ts 覆盖，不再排除，让它进入真实统计。 */
      include: ['server/src/**/*.ts'],
      exclude: [
        'server/src/**/*.spec.ts',
        'server/src/**/types.ts',
        'server/src/routes/**',
        'server/src/scripts/**',
        'server/src/index.ts',
      ],
    },
  },
})
