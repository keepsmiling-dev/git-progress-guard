/// <reference types="vite/client" />

interface ImportMetaEnv {
  /* 后端地址覆盖项，E2E 配置里由 Playwright 注入 */
  readonly VITE_API_ORIGIN?: string
}
