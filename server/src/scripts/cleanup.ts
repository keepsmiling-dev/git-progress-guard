import { cleanupProject, runCleanupAll } from '../utils/cleanup'

/* 手动执行历史清理 / 预览（2026-12-08）。

   用法：
     node node_modules/tsx/dist/cli.mjs server/src/scripts/cleanup.ts --dry-run
     node node_modules/tsx/dist/cli.mjs server/src/scripts/cleanup.ts --project=1
     node node_modules/tsx/dist/cli.mjs server/src/scripts/cleanup.ts --project=1 --dry-run

   默认操作 server/data.db（真实库）。--dry-run 只统计不落库；
   正式删除前建议先跑一次 dry-run 核对条数。 */

const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')
const projectArg = args.find((arg) => arg.startsWith('--project='))

if (projectArg) {
  const raw = projectArg.slice('--project='.length)
  const projectId = Number(raw)

  if (!Number.isInteger(projectId) || projectId <= 0) {
    console.error(`--project 需要一个正整数项目 id，收到：${raw}`)
    process.exit(1)
  }

  const result = cleanupProject(projectId, { dryRun })

  if (result === null) {
    console.error(`项目 ${projectId} 不存在`)
    process.exit(1)
  }

  console.log(JSON.stringify(result, null, 2))
} else {
  const run = runCleanupAll({ dryRun })
  console.log(JSON.stringify(run, null, 2))

  if (run.failedProjectIds.length > 0) {
    process.exitCode = 1
  }
}
