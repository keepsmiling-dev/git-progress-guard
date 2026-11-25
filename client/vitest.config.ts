import { fileURLToPath } from 'node:url'
import { mergeConfig, defineConfig, configDefaults } from 'vitest/config'
import viteConfig from './vite.config.ts'

// 禁用 Node 实验性 Web Storage，交还控制权给 jsdom
const flag = '--no-experimental-webstorage'
if (!process.env.NODE_OPTIONS?.includes(flag)) {
  process.env.NODE_OPTIONS = `${process.env.NODE_OPTIONS || ''} ${flag}`.trim()
}

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      environment: 'jsdom',
      /* CI（Gitee Go）的共享 runner 内存有限，默认按 CPU 核数起 worker，
         几个 jsdom 用例并行就能把内存吃满，日志断在半路。
         Vitest 4 已移除 v3 的 poolOptions.forks.singleFork，
         maxWorkers: 1 是它的等价写法：同一时刻最多一个 worker。 */
      pool: 'forks',
      maxWorkers: 1,
      /* 个别 jsdom 用例卡住时按超时失败，不把整条流水线挂死 */
      testTimeout: 15000,
      setupFiles: ["./vitest.setup.ts"],
      // .tmp-verify/ 是本地临时探针用例，已在 .gitignore 里。
      // 不排掉的话它会混进套件，本地测试被噪声失败掩盖真问题
      exclude: [...configDefaults.exclude, 'e2e/**', '.tmp-verify/**'],
      root: fileURLToPath(new URL('./', import.meta.url)),
      server: {
        deps: {
          // vant 的按需样式入口会 import .css，默认 node_modules 被外部化
          // 交给 Node 原生加载会报 Unknown file extension ".css"，
          // inline 后交给 Vite 处理
          inline: ['vant'],
        },
      },
    },
  }),
)
