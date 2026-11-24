import { fileURLToPath } from 'node:url'
import { mergeConfig, defineConfig, configDefaults } from 'vitest/config'
import viteConfig from './vite.config.ts'

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      environment: 'jsdom',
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
