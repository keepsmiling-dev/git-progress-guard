import { Router } from 'express'
import { countCommitsPerDay, recentDays } from '../utils/commits'
import { badRequest, parseId, requireProject } from '../utils/http'
import { todayIn } from '../utils/time'

/* 单个项目的提交趋势：近 N 天每天几条提交，项目详情页「Git 状态」的
   提交趋势卡片用。

   和 GET /api/heatmap 共用 utils/commits.ts 的计数逻辑，但两者的窗口和
   时区口径不同，不是同一次请求：
   - 热力图是全局的，所有项目共用一套日期轴，用服务进程时区；
   - 这里只服务一个项目，日期轴按项目自己的时区切（铁律 9：界面按项目
     时区展示），所以项目的「今天」和热力图那一列可能差一天。

   数的是仓库里的真实提交（git log 的作者时间），不是快照。
   snapshots.recent_commits 只有最近 20 条，覆盖不了 7 / 14 / 30 天窗口，
   忙的仓库一天就能超过 20 条；按快照的 created_at 归档得到的又是
   「哪次审查看到了几条提交」，和「哪一天提交了几次」不是一回事。 */

const router = Router()

const DEFAULT_DAYS = 7

/* 只接受 7 / 14 / 30：前端下拉就这三档，图的横轴标签密度也按这三档
   调（CommitTrendChart 的 labelIntervalFor）。放行任意整数，前端传个
   365 就会拉一次很长的 git log，标签还得另外算密度。
   非法值回 400，不静默退回 7——前端传错却拿到一张看起来正常的图，
   这个错会一直藏着（同 snapshots.ts 的 parseLimit） */
const ALLOWED_DAYS = [7, 14, 30]

function parseDays(value: unknown): number | null {
  if (value === undefined || value === '') return DEFAULT_DAYS
  if (typeof value !== 'string') return null
  const n = Number(value)
  return ALLOWED_DAYS.includes(n) ? n : null
}

// GET /api/projects/:projectId/trends?days=7|14|30
router.get('/:projectId/trends', async (req, res) => {
  const project = requireProject(res, parseId(req.params.projectId))
  if (!project) return

  /* 外部平台项目的 repo_path 是 owner/repo，不是本地仓库路径。
     拿去跑 git log 必然失败（cannot change to ...），回 500 只会把
     「这个项目不支持」伪装成服务故障——和 /pr-trends 对本地项目回 400
     对称，这里直接回 400 */
  if (project.external_platform !== null) {
    badRequest(res, '只有本地仓库项目支持提交趋势统计', 'external_platform')
    return
  }

  const days = parseDays(req.query.days)
  if (days === null) {
    badRequest(res, 'days 只能是 7、14 或 30', 'days')
    return
  }

  try {
    const now = new Date()
    /* 时区由 requireProject 一起取回（ProjectRef.timezone）。
       NULL 交给 todayIn / countCommitsPerDay 退回服务进程本地时区 */
    const timezone = project.timezone

    /* 日期轴由后端算好再发，前端不自己推：两边各算一遍，
       跨时区的那几小时会错开一格（同 heatmap.ts 的 days） */
    const dates = recentDays(todayIn(timezone, now), days)
    const result = await countCommitsPerDay(project, dates, timezone, now)

    /* 仓库读不了时回 500，不拿一串 0 冒充「这几天没有提交」：
       0 是在陈述一个观测结果，而这一刻什么都没读到（铁律 7 的
       同一套逻辑——证据不足时不下结论）。热力图那边少一半还能看任务
       更新，这里整张图只有提交数，零值会直接画成一条贴底的假趋势 */
    if (!result.ok) {
      console.error(`GET /api/projects/${project.id}/trends failed:`, result.error ?? '未知错误')
      res.status(500).json({ error: '读取仓库提交记录失败' })
      return
    }

    res.json({ days, dates, counts: result.counts })
  } catch (err) {
    console.error('GET /api/projects/:projectId/trends failed:', err)
    res.status(500).json({ error: '查询提交趋势失败' })
  }
})

export default router
