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
      /* Node 26 下 forks 池会报“Vitest failed to find the runner”，
         vmForks 在本地与 CI 都稳定。文件也串行跑：多个测试文件并行时
         @vue/test-utils 的全局配置会串台，出现过 Pinia / router 注入丢失；
         79 条用例串行约 10 秒，代价可以接受。CI 共享 runner 内存也有限。 */
      pool: 'vmForks',
      maxWorkers: 1,
      fileParallelism: false,
      /* 个别 jsdom 用例卡住时按超时失败，不把整条流水线挂死 */
      testTimeout: 15000,
      setupFiles: ["./vitest.setup.ts"],
      // .tmp-verify/ 是本地临时探针用例，已在 .gitignore 里。
      // 不排掉的话它会混进套件，本地测试被噪声失败掩盖真问题
      exclude: [...configDefaults.exclude, 'e2e/**', '.tmp-verify/**'],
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
