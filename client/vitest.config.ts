import { fileURLToPath } from 'node:url'
import { mergeConfig, defineConfig, configDefaults } from 'vitest/config'
import viteConfig from './vite.config.ts'

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      environment: 'jsdom',
      exclude: [...configDefaults.exclude, 'e2e/**'],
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
