import { Router } from 'express'
import { db } from '../db'
import { calcCompletionRate } from '../utils/stats'
import { getNextMilestone } from '../utils/milestones'
import { getLatestSnapshot } from '../utils/snapshots'

/* 总览页项目表格的一行：projects 表的几个字段 + 几个算出来的数。

   为什么单开一个接口、不让前端拿着项目列表再去逐个拉 stats：
   表格一屏要显示全部项目，逐个拉是 N 个请求，第一行出现的时间取决于
   最慢的那个；而这里四条查询都是本地同步 SQLite，一次拿完。

   字段名一律 snake_case（CLAUDE.md 第八节）：前六个就是 projects 表的列名，
   进来的 SQL 里写的是什么、发出去的 JSON 就是什么，中间不隔一层翻译。
   后六个是算出来的，名字说明它是什么、不算列名 */
/* 查询取回的那部分，字段和列名一一对应 */
interface ProjectRow {
  id: number
  name: string
  repo_path: string
  branch: string
  timezone: string
  enabled: number
  /* 上一次定时审查触发的时间，UTC；从来没定时跑过是 null。
     副标题的「最近一次定时审查」用它，前端按该项目自己的时区展示 */
  last_scheduled_at: string | null
}

interface OverviewRow extends ProjectRow {
  completion_rate: number
  next_milestone: string | null
  /* 上面那个里程碑的目标日期，'YYYY-MM-DD'。只在这一行有里程碑**且**
     它填了日期时才有值——两条是分开的，有里程碑不代表有日期。
     和 next_milestone 成对出现：前端要显示「标题 · 日期」，
     日期跟着标题一起发，不然还要为它再调一次接口 */
  next_milestone_due_date: string | null
  /* 最后一条快照的时间，UTC、形如 "2026-10-16 08:13:50"，和库里存的一致。
     不在后端换算成某个时区：铁律 9 是「存 UTC，界面按项目时区展示」，
     换算发生在有项目时区的地方（前端），这里跟着 timezone 一起发出去 */
  last_review_at: string | null
  /* 最新那条快照记下的 HEAD，完整的 40 位 sha；这个项目一条快照都没有时是 null。
     不在后端截短：截几位是显示的事，总览页要 7 位就在那边切 7 位，
     将来某处要显示完整 sha 也不用回头改接口。
     和 last_review_at 出自同一次 getLatestSnapshot 调用，见下面 map 里那段 */
  latest_head: string | null
  /* 这个项目一共审查过几次。数的是 snapshots 而不是 reviews 表——
     M1 的审查只落快照、不写 reviews（见 routes/reviews.ts），
     而「一次审查 = 一条快照」和上面 last_review_at 是同一套口径：
     同一次审查既定下最后审查时间，也计入次数。
     采集失败的那次同样算一次：确实审查过了，只是没采到东西 */
  review_count: number
  /* 最新一条快照的采集结果：success / failed；没有快照是 null。
     「判断」列用它区分「采集失败」和其他状态 */
  latest_snapshot_status: string | null
  /* 最新一条报告的 AI 结论（推进中 / 存在风险 / 停滞 / 已完成 /
     证据不足 / 评估不可用）；没评估过是 null。
     「判断」列用它区分「AI 不可用 / 有风险 / 正常」 */
  latest_ai_status: string | null
  /* 这个项目当前待处理的提醒数。表格里挂在「判断」列下方，
     不新增第七列（移动端精简列按列号定位） */
  pending_reminder_count: number
}

/* 总览页「审查记录」卡片：全部项目里最新的三条**报告**（reviews 行）。
   和 GET /api/projects/:projectId/reviews 取的是同一张表，只是不带项目
   限定、条数固定；字段也照那个列表来，外加 JOIN 出来的 project_name。

   为什么从 reviews 出发而不是 snapshots：这张卡片要显示 AI 结论
   （ai_status）和触发方式（trigger_type），两者都只存在于 reviews 行上；
   从快照出发再 LEFT JOIN 最新报告，等于先拿一批可能没有报告的老快照
   再来筛，最后还是要读 reviews。M3 起每次审查落快照后都会写一条报告
   （采集失败也写，见 utils/review.ts），所以「一次审查 = 一条报告」
   对当前的数据成立。 */
const RECENT_REVIEW_LIMIT = 3

/* 一次快照上可能挂着多条报告（重试、反馈重评），这里**不做去重**：
   反馈重评产出的是更新的结论，藏掉它反而让卡片停在旧结论上。
   trigger_type 里就会出现第三种值 feedback，前端按「反馈」显示。 */
interface RecentReviewRow {
  review_id: number
  project_id: number
  project_name: string
  snapshot_id: number
  /* manual / scheduled / feedback */
  trigger_type: string
  /* 推进中 / 存在风险 / 停滞 / 已完成 / 证据不足 / 评估不可用；
     理论上也可能为 NULL（老库里的行），前端按「—」处理 */
  ai_status: string | null
  /* 那条快照的采集结果：success / failed */
  snapshot_status: string
  /* 采集失败的原因；评估自己失败（ai_status = 评估不可用）时退回
     报告行上的 error_message。两处都有值时优先采集失败——那是更近的
     一次事实，前端「原因」按钮弹的就是它 */
  error_message: string | null
  /* 报告的生成时间，UTC。不是快照时间：反馈重评不会新采快照，
     卡片这一列回答的是「这份结论什么时候出的」 */
  created_at: string
}

/* 按 id DESC 取最近三条：id 是自增主键，插入顺序就是业务先后
   （反馈重评必然晚于被反馈的报告），和 reviews 列表接口同一套排序。
   created_at 只到秒，同一秒内的两行靠它分不出先后，所以不拿它当主排序 */
const selectRecentReviews = db.prepare(`
  SELECT r.id AS review_id, r.project_id, p.name AS project_name,
         r.snapshot_id, r.trigger_type, r.ai_status,
         s.status AS snapshot_status,
         COALESCE(s.error_message, r.error_message) AS error_message,
         r.created_at
  FROM reviews r
  JOIN projects p ON p.id = r.project_id
  JOIN snapshots s ON s.id = r.snapshot_id
  ORDER BY r.id DESC
  LIMIT ?
`)

const router = Router()

/* 排序用 id ASC，和 projects.ts 的 GET / 保持一致：
   两个接口在总览页上并排出现（列表 vs 表格），顺序不一样会让人以为
   中间加过项目。只取要用的列，理由同 utils/http.ts 的 ProjectRef——
   多取的列没人读，改表时还得跟着看 */
const selectAllProjects = db.prepare(`
  SELECT id, name, repo_path, branch, timezone, enabled, last_scheduled_at
  FROM projects
  ORDER BY id ASC
`)

const selectSnapshotCount = db.prepare(`
  SELECT COUNT(*) AS count
  FROM snapshots
  WHERE project_id = ?
`)

interface SnapshotCount {
  count: number
}

/* 这个项目最新一条报告的 AI 结论。排序口径和 reviews 列表接口一致：
   created_at 只到秒，同一秒内的两条靠 id DESC 兜底（CLAUDE.md 第八节）。
   评估失败的报告同样落库（ai_status = 评估不可用），所以不按状态过滤 */
const selectLatestReviewStatus = db.prepare(`
  SELECT ai_status
  FROM reviews
  WHERE project_id = ?
  ORDER BY created_at DESC, id DESC
  LIMIT 1
`)

interface LatestReviewStatus {
  ai_status: string | null
}

/* 待处理提醒数。reminders 按项目存，待处理和已处理共用一张表，
   这里只数 status = 'pending' 的那些 */
const selectPendingReminderCount = db.prepare(`
  SELECT COUNT(*) AS count
  FROM reminders
  WHERE project_id = ? AND status = 'pending'
`)

interface ReminderCount {
  count: number
}

/* 审查次数。留在这个文件里、不抽到 utils/：完成率那三个数抽出去是因为
   别的接口（stats、详情页）也要同一个规则，两处各算会算出两个结果；
   而「这个项目审过几次」目前只有总览页要，一条 COUNT(*) 也没有第二份规则
   可以走偏。真出现第二个调用方时再挪，那时候才知道它该长什么样 */
function countSnapshots(projectId: number): number {
  return (selectSnapshotCount.get(projectId) as SnapshotCount).count
}

// GET /api/projects/overview
router.get('/overview', (_req, res) => {
  try {
    const projects = selectAllProjects.all() as ProjectRow[]

    /* 一个项目四条查询。这是有意接受的 N+1：M1 只有一两个项目，
       而换来的东西是「完成率、下一里程碑、最后审查」三个数分别由
       它们自己的公共函数算——和 stats 接口、详情页用的是同一份规则。

       合并成一条 JOIN 能省两次查询，但总览页的完成率就不再是
       calcCompletionRate 算的那个了，两个页面迟早对不上，
       而这正是当初把这三个函数抽到 utils/ 要避免的事。
       项目多到几十个再谈批量化，那时候也是把这三个函数改成收一批 id，
       不是在总览里另写一份 SQL */
    const rows: OverviewRow[] = projects.map((project) => {
      /* 取一次、两个字段都用它：调两次拿同一件事的两个字段，
         两次之间里程碑被改掉就会发出一个标题配另一个日期的行。
         SQLite 单条语句落在自己的事务里，一次取回的这两个值同属一个时刻 */
      const next = getNextMilestone(project.id)

      /* 同理取一次、两个字段都用它：最后审查时间和最新 HEAD 出自同一条快照。
         调两次的话，两次之间可能已经落进一条新快照，
         发出去的行就成了「上一次的时间和这一次的 HEAD」 */
      const latest = getLatestSnapshot(project.id)
      const latestReview = selectLatestReviewStatus.get(project.id) as
        | LatestReviewStatus
        | undefined

      return {
        ...project,
        completion_rate: calcCompletionRate(project.id),
        next_milestone: next?.title ?? null,
        /* 里程碑没填日期时是 null，前端那时只显示标题——不是破折号，
           因为标题本身已经在那一格里了 */
        next_milestone_due_date: next?.due_date ?? null,
        /* 最新一条快照，成功失败都算：这一列问的是「最后一次审查是什么时候」，
           那次采集成没成是另一件事（快照列表里有） */
        last_review_at: latest?.created_at ?? null,
        /* 和上面同一时刻的 HEAD。采集失败的那条快照里 head 是 null
           （见 routes/reviews.ts 的 insertSnapshot），于是这一格跟着空——
           那是这次的事实：失败的那次没读到 HEAD，不该拿上一条的顶上 */
        latest_head: latest?.head ?? null,
        review_count: countSnapshots(project.id),
        /* 和上面 latest / latest_head 出自同一次 getLatestSnapshot：
           一次取回，三个字段同属一个时刻 */
        latest_snapshot_status: latest?.status ?? null,
        latest_ai_status: latestReview?.ai_status ?? null,
        pending_reminder_count: (
          selectPendingReminderCount.get(project.id) as ReminderCount
        ).count,
      }
    })

    /* 审查记录卡片和项目表格出自同一个请求：卡片原来单独拉一次
       当前项目的快照列表，而它现在列的是全部项目里最新的报告——
       两件事本来就要一起拿，分两个接口只会多一次往返
       （和当初把项目列表四个数合并进这个接口是同一个理由） */
    const recentReviews = selectRecentReviews.all(RECENT_REVIEW_LIMIT) as RecentReviewRow[]

    res.json({ projects: rows, recent_reviews: recentReviews })
  } catch (err) {
    console.error('GET /api/projects/overview failed:', err)
    res.status(500).json({ error: '查询项目总览失败' })
  }
})

export default router
