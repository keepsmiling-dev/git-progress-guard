import 'dotenv/config'
import express from 'express'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import checkRouter from './routes/check'
import overviewRouter from './routes/overview'
import projectsRouter from './routes/projects'
import tasksRouter from './routes/tasks'
import milestonesRouter from './routes/milestones'
import auditLogsRouter from './routes/auditLogs'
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
import systemRouter from './routes/system'
import { initScheduler } from './jobs/scheduler'
import { initCleanupJob, runCleanupOnce } from './jobs/cleanup'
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
/* 计划修改记录的只读查询，挂在 /api/projects/:projectId/audit-logs 下 */
app.use('/api', auditLogsRouter)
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
/* 本机系统能力：添加项目页的「浏览」按钮调起原生文件夹选择框。
   路由内部只放行环回地址，理由见 routes/system.ts */
app.use('/api/system', systemRouter)

app.get('/api/health', (req, res) => {
  res.json({ ok: true })
})

/* 未知 /api 路径统一回 JSON 404，不能掉进下面的前端 SPA 回退：
   否则前端拿到的是一段 HTML，res.json() 解析失败，报错方向会歪到前端去 */
app.use('/api', (req, res) => {
  res.status(404).json({ error: 'Not found' })
})

/* 交付形态：后端直接托管前端构建产物，单进程即可使用。
   client/dist 不存在时（本地开发、只起 Vite 的 E2E）整段跳过，
   /api 照常可用，不影响原来的两进程开发模式。
   __dirname 在 server/src 下是 server/src，向上两级就是仓库根 */
const CLIENT_DIST = path.resolve(__dirname, '../../client/dist')
const hasClientDist = fs.existsSync(path.join(CLIENT_DIST, 'index.html'))

if (hasClientDist) {
  app.use(
    express.static(CLIENT_DIST, {
      /* 带 hash 的 assets 可以放心缓存；index.html 是入口壳，必须每次回源，
         否则重新构建后浏览器还在用旧的资源引用 */
      setHeaders(res, filePath) {
        if (path.basename(filePath) === 'index.html') {
          res.setHeader('Cache-Control', 'no-cache')
        }
      },
    }),
  )

  /* SPA 路由回退：/projects/1/plan 这类前端路由在服务端没有对应文件，
     直接刷新会 404，统一回 index.html 交给 vue-router。
     只处理 GET / HEAD；带扩展名的静态资源找不到就保持 404，
     不能拿 HTML 冒充 js / css，否则浏览器报 MIME 错误更难排查 */
  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next()
    if (path.extname(req.path)) return next()
    res.sendFile(path.join(CLIENT_DIST, 'index.html'))
  })
}

/* 统一错误处理中间件：Express 5 会把路由里未捕获的异常（含 async 抛出）
   送到这里。打印完整 stack 到后端控制台，方便定位 500；响应体不回堆栈，
   避免把内部路径 / 细节暴露给前端 */
app.use(
  (err: unknown, req: express.Request, res: express.Response, next: express.NextFunction) => {
    console.error(
      `[Express] ${req.method} ${req.path} unhandled error:`,
      err instanceof Error ? (err.stack ?? err.message) : err,
    )
    if (res.headersSent) {
      next(err)
      return
    }
    res.status(500).json({ error: '服务器内部错误' })
  },
)

/* 用系统默认浏览器打开页面。detached + stdio ignore 让浏览器成为独立进程，
   关掉服务窗口不会连带关掉页面；打不开也不影响服务本身 */
function openBrowser(url: string) {
  /* 显式关闭：自动化环境或已经开着页面时不想再弹一个 */
  if (process.env.OPEN_BROWSER === '0') return

  const command =
    process.platform === 'win32'
      ? /* start 的第一个引号参数会被当成窗口标题，所以先传一个空标题 */
        { cmd: 'cmd', args: ['/c', 'start', '', url] }
      : process.platform === 'darwin'
        ? { cmd: 'open', args: [url] }
        : { cmd: 'xdg-open', args: [url] }

  try {
    const child = spawn(command.cmd, command.args, {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    })
    /* spawn 找不到命令时异步抛 error，没有监听器会直接打挂进程 */
    child.on('error', () => {})
    child.unref()
  } catch {
    /* 浏览器打不开不是启动失败 */
  }
}

/* 端口可用 PORT 覆盖：E2E 时起一个独立端口上的测试后端，
   不和本地开发服务抢 3000，也不会误连到正在跑的开发后端 */
const PORT = Number(process.env.PORT) || 3000

app.listen(PORT, () => {
  const url = `http://localhost:${PORT}`
  console.log(url)
  console.log(
    hasClientDist
      ? `静态托管：${CLIENT_DIST}`
      : '未找到 client/dist，仅提供 /api（开发模式请用 Vite）',
  )

  /* 只有交付态（有前端产物）才自动开浏览器：
     纯后端开发时打开 3000 只能看到 404；测试环境也不能弹窗 */
  if (hasClientDist && process.env.NODE_ENV !== 'test') {
    openBrowser(url)
  }
})

/* 启动定时任务 */
initScheduler()
initCleanupJob()

/* 启动后补跑一次历史清理。放到下一轮事件循环，不挡服务就绪；
   没有项目设置保留期限时只打一行日志（retention_days 默认 0） */
setImmediate(runCleanupOnce)
