import { fileURLToPath, URL } from 'node:url'

import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import vueDevTools from 'vite-plugin-vue-devtools'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    vue(),
    vueDevTools(),
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
    /* 根目录与 client 各有一份 node_modules 时，Vite 可能给测试和组件
       解析出两份 Vue / Pinia / Router，插件注入的 Symbol 对不上。
       显式去重，测试里 app.use(router/pinia) 才能被组件看见。 */
    dedupe: ['vue', 'vue-router', 'pinia'],
  },
})
