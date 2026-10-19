import express from 'express'
import checkRouter from './routes/check'
import overviewRouter from './routes/overview'
import projectsRouter from './routes/projects'
import tasksRouter from './routes/tasks'
import milestonesRouter from './routes/milestones'
import statsRouter from './routes/stats'
import reviewsRouter from './routes/reviews'
import snapshotsRouter from './routes/snapshots'
import diffsRouter from './routes/diffs'
import { initScheduler } from './jobs/scheduler'
import './db'
import cors from 'cors'


const app = express()

app.use(cors())
app.use(express.json())
/* check 是 /api/projects/check，只有这一条路径，挂在 /api/projects 上、
   路由内部写 /check，和 stats / reviews 一个挂法。
   位置放在 projectsRouter 之前是有意的：projectsRouter 现在只有 GET / 和
   POST /，POST /check 匹配不上会放行到这里；但将来它要是加一条 POST /:id，
   /check 就会被当成 id 截走，排在前面就没有这个可能 */
app.use('/api/projects', checkRouter)
/* overview 是 /api/projects/overview，只有这一条路径，挂法和 check 一样。
   排在 projectsRouter 之前也是同样的理由：projectsRouter 现在只有 GET /
   和 POST /，匹配不上会放行到这里；将来它要是加一条 GET /:id，
   /overview 就会被当成 id 截走（id 解析失败会回 404「项目不存在」，
   看着像数据没了，其实是路由被抢了） */
app.use('/api/projects', overviewRouter)
app.use('/api/projects', projectsRouter)
/* tasks 路由挂在 /api 下而不是 /api/projects：
   它的路径有两条不同前缀——列表和创建在 /api/projects/:projectId/tasks，
   单条改删在 /api/tasks/:id，一个挂载点盖不住两种。
   路由内部写全路径，两个前缀各自完整。
   放在 projectsRouter 之后不影响：请求 /api/projects/1/tasks 时
   projectsRouter 挂在 /api/projects 上、只认根路径，匹配不上会
   自己放行给下一个中间件，不会把它截住 */
app.use('/api', tasksRouter)
/* milestones 同理：列表和创建在 /api/projects/:projectId/milestones，
   单条改删在 /api/milestones/:id，也得挂 /api 才盖得住两条前缀。
   和 tasks 的路径不重叠，挂载顺序无所谓 */
app.use('/api', milestonesRouter)
/* stats 只有 /api/projects/:projectId/stats 这一条路径，一个前缀，
   直接挂在 /api/projects 上、路由内部只写 /:projectId/stats，
   不像上面两个那样需要挂到 /api 去盖两条前缀。
   放在 projectsRouter 之后：请求 /api/projects/1/stats 进来时，
   子路径是 /1/stats，projectsRouter 只认根路径 '/'，匹配不上会放行到这里 */
app.use('/api/projects', statsRouter)
/* reviews 也只有 /api/projects/:projectId/review 一条路径，和 stats 同一个挂法。
   和 stats 的路径不重叠（子路径是 /:projectId/review vs /:projectId/stats），
   挂载顺序无所谓 */
app.use('/api/projects', reviewsRouter)
/* snapshots 也只有 /api/projects/:projectId/snapshots 一条路径，同样的挂法。
   和前面几条的路径都不重叠 */
app.use('/api/projects', snapshotsRouter)
/* diffs 只有 /api/projects/:projectId/diffs 一条路径，挂法同上。
   和 snapshots 的子路径 /:projectId/snapshots 不重叠，挂载顺序无所谓 */
app.use('/api/projects', diffsRouter)

app.get('/api/health', (req, res) => {
  res.json({ ok: true })
})

app.listen(3000, () => {
  console.log('http://localhost:3000')
})

/* 定时任务跟着服务一起起来。放在 listen 之后：先让 HTTP 能接请求，
   注册过程中就算某个项目配置有问题，也不挡着服务本身启动 */
initScheduler()

