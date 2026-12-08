import cron, { type ScheduledTask } from 'node-cron'
import { runCleanupAll } from '../utils/cleanup'

/* 历史清理调度（2026-12-08）。

   和定时审查分开：清理是全局任务，不按项目注册。每天凌晨 03:30 跑一次，
   服务启动后再补跑一次——本地工具不是常驻服务，可能连续几天没开机，
   只靠每日 cron 会让「该清的东西」一直堆着。

   清理失败不影响服务：runCleanupAll 内部逐项目 try/catch，
   这里再兜一层，避免定时任务抛出的异常变成 unhandled rejection。 */

const CLEANUP_CRON = '30 3 * * *'

let task: ScheduledTask | null = null

/* 跑一次。启动流程和 cron 都走这里，日志只有一份 */
export function runCleanupOnce(): void {
  try {
    runCleanupAll()
  } catch (err) {
    console.error('[Cleanup] 定时清理执行失败:', err)
  }
}

/* 注册每日任务。重复调用不会叠加：index.ts 只在启动时调一次 */
export function initCleanupJob(): void {
  if (task) return

  task = cron.schedule(CLEANUP_CRON, runCleanupOnce, {
    noOverlap: true,
    name: 'history-cleanup',
  })

  console.log(`[Cleanup] 已注册每日历史清理任务：${CLEANUP_CRON}`)
}

/* 停掉任务。目前没有重载场景，导出给测试和以后的设置页「立即清理」用 */
export function stopCleanupJob(): void {
  if (!task) return
  task.destroy()
  task = null
}
