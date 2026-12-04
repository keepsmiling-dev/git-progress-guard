import 'dotenv/config'
import express from 'express'
import checkRouter from './routes/check'
import overviewRouter from './routes/overview'
import projectsRouter from './routes/projects'
import tasksRouter from './routes/tasks'
import milestonesRouter from './routes/milestones'
import statsRouter from './routes/stats'
import heatmapRouter from './routes/heatmap'
import reviewsRouter, { reviewExportRouter, snapshotReportsRouter } from './routes/reviews'
import snapshotsRouter, { snapshotDetailRouter } from './routes/snapshots'
import diffsRouter from './routes/diffs'
import trendsRouter from './routes/trends'
import commitLogRouter from './routes/commitLog'
import remindersRouter, { reminderActionsRouter } from './routes/reminders'
import correctionsRouter from './routes/corrections'
import settingsRouter from './routes/settings'
import userRouter from './routes/user'
import { initScheduler } from './jobs/scheduler'
import './db'
import cors from 'cors'

const app = express()

app.use(cors())
app.use(express.json())
app.use('/api/projects', checkRouter)
app.use('/api/projects', overviewRouter)
app.use('/api/projects', projectsRouter)
app.use('/api', tasksRouter)
app.use('/api', milestonesRouter)
app.use('/api/projects', statsRouter)
/* 热力图是全局的：一行一个启用中的项目，不再挂在 /api/projects/:id 下 */
app.use('/api', heatmapRouter)
app.use('/api/projects', reviewsRouter)
/* 报告详情也能只凭快照 id 打开：/api/snapshots/:snapshotId/review。
   报告页地址里没有项目 id，直接粘链接时前端不知道报告属于哪个项目 */
app.use('/api/snapshots', snapshotReportsRouter)
/* 报告页「原始快照」弹窗：GET /api/snapshots/:snapshotId 取单条快照。
   同样不带项目 id，理由和上面那条一致 */
app.use('/api/snapshots', snapshotDetailRouter)
/* 报告导出：GET /api/reviews/:id/export，按 review id 直接回 .md 文件。
   和上面两条分开挂：它的地址不带项目，也不带快照 */
app.use('/api/reviews', reviewExportRouter)
app.use('/api/projects', snapshotsRouter)
app.use('/api/projects', diffsRouter)
app.use('/api/projects', trendsRouter)
app.use('/api/projects', commitLogRouter)
app.use('/api/projects', remindersRouter)
/* 提醒自身的操作不依赖项目路径：PUT /api/reminders/:id/resolve 之类 */
app.use('/api/reminders', reminderActionsRouter)
app.use('/api/projects', correctionsRouter)
/* 全局设置不挂在项目路径下：平台授权是账号级的，和当前项目无关 */
app.use('/api/settings', settingsRouter)
/* 当前用户资料同样不挂在项目路径下：单用户，固定一行 */
app.use('/api/user', userRouter)

app.get('/api/health', (req, res) => {
  res.json({ ok: true })
})

/* 端口可用 PORT 覆盖：E2E 时起一个独立端口上的测试后端，
   不和本地开发服务抢 3000，也不会误连到正在跑的开发后端 */
const PORT = Number(process.env.PORT) || 3000

app.listen(PORT, () => {
  console.log(`http://localhost:${PORT}`)
})

/* 启动定时任务 */
initScheduler()
