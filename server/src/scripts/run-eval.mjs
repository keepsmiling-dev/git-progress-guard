/* 跨平台启动 6 个 AI 评测场景（npm run test:eval）。

   为什么不用 `RUN_AI_EVAL=true vitest run ...`：
   npm 在 Windows 上通过 cmd.exe 执行脚本，`VAR=value command` 只有
   POSIX shell 认；为这一个环境变量装 cross-env 不值得。
   这里用 node 直接拉起 vitest 的入口（本机 npx 不可靠），
   把 RUN_AI_EVAL 注入子进程，Windows / macOS / Linux 表现一致。

   不加这个变量时，eval.spec.ts 里那组真实调用会整体 skip——
   CI 跑 `vitest run` 或 `npm run test:server` 都不会扣费。 */

import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

/* 按脚本自身位置找根目录，不依赖调用时的 cwd */
const vitestBin = fileURLToPath(
  new URL('../../../node_modules/vitest/vitest.mjs', import.meta.url)
)
const specPath = fileURLToPath(new URL('./eval.spec.ts', import.meta.url))

const result = spawnSync(
  process.execPath,
  [vitestBin, 'run', specPath],
  {
    stdio: 'inherit',
    env: { ...process.env, RUN_AI_EVAL: 'true' },
  }
)

if (result.error) {
  console.error(result.error.message)
  process.exit(1)
}

process.exit(result.status ?? 1)
