import { defineConfig } from 'vitest/config'

/* 后端单元测试配置（前端在 client/vitest.config.ts，环境是 jsdom）。
   这里只跑 server/src 下的纯函数和内存库测试，环境用 node：
   better-sqlite3、child_process 这些在 jsdom 里没有意义。

   include 不写死路径：npm run test:server 用 --dir server/src 限定扫描范围，
   单独跑 vitest 时也不会把 client 的测试扫进来。 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['**/*.spec.ts'],
  },
})
