import 'dotenv/config'
import express from 'express'
import checkRouter from './routes/check'
import overviewRouter from './routes/overview'
import projectsRouter from './routes/projects'
import tasksRouter from './routes/tasks'
import milestonesRouter from './routes/milestones'
import statsRouter from './routes/stats'
import heatmapRouter from './routes/heatmap'
import reviewsRouter from './routes/reviews'
import snapshotsRouter from './routes/snapshots'
import diffsRouter from './routes/diffs'
import remindersRouter from './routes/reminders'
import correctionsRouter from './routes/corrections'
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
app.use('/api/projects', heatmapRouter)
app.use('/api/projects', reviewsRouter)
app.use('/api/projects', snapshotsRouter)
app.use('/api/projects', diffsRouter)
app.use('/api/projects', remindersRouter)
app.use('/api/projects', correctionsRouter)

app.get('/api/health', (req, res) => {
  res.json({ ok: true })
})

app.listen(3000, () => {
  console.log('http://localhost:3000')
})

/* 启动定时任务 */
initScheduler()

