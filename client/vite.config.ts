import { fileURLToPath, URL } from 'node:url'

import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import vueDevTools from 'vite-plugin-vue-devtools'

// https://vite.dev/config/
export default defineConfig({
  /* 产物由后端在根路径托管：index.html 里的 /assets/* 必须按站点根解析。
     保持默认的 '/' 也写明，避免以后有人为了子路径部署改了它却忘了后端 */
  base: '/',
  build: {
    /* 相对 client 根目录，最终落在 client/dist，与 server/src/index.ts 的托管路径一致 */
    outDir: 'dist',
    /* 每次构建清空旧产物，避免上一次的 hash 文件残留、被误当成有效资源 */
    emptyOutDir: true,
  },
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
