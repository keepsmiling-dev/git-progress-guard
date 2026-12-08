import { db } from '../db'

/* 历史清理（2026-12-08）。

   需求：用户可设置审查历史保留期限，默认 90 天（FR-08 / 数据模型硬性约束）。
   2026-12-07 曾决定「本期不做」，本次按新方案落地，决策见 docs/决策记录.md。

   清理单位是 snapshots：reviews.snapshot_id 是 NOT NULL 外键，删快照必然
   级联删除报告；corrections.review_id 和 reviews.parent_review_id 走
   ON DELETE SET NULL，内容保留、只断链接。整条引用链由 SQLite 外键完成，
   这里不手写关联表的 DELETE——手写顺序错一次就会留下孤儿行。

   基线保护（方案 6.1）：
   - P1：每个项目最新的一条快照（任意状态），保证总览 / 详情 / 反馈重评
     仍有「最新快照」可用；
   - P2：每个项目最新的一条成功快照，保证快照差异至少还有一个起点；
   - P3：保留期内新报告所挂的快照，保证刚生成的反馈报告不会因为
     底下的 Git 证据过期而消失。

   事务以项目为单位：单个项目失败只回滚它自己，其他项目照常清理；
   清理本身幂等，崩溃后下次启动重跑即可。
   （见 docs 设计：按时间保留，不做条数上限。） */

export interface CleanupOptions {
  /* 只计算会删除什么，不落库。给脚本和首次上线前的核对用 */
  dryRun?: boolean
}

export interface CleanupProjectResult {
  projectId: number
  projectName: string
  retentionDays: number
  /* 截止时间（UTC，'YYYY-MM-DD HH:MM:SS'）；retention_days = 0 时为 null */
  cutoff: string | null
  dryRun: boolean
  /* 本次候选 / 实际影响的条数。dry-run 时是预计值，数据库没有变化 */
  snapshots: number
  reviews: number
  reminders: number
  corrections: number
  parentLinks: number
  /* 超过截止时间、但因为 P1 / P2 / P3 被留下的快照数 */
  protectedSnapshots: number
  durationMs: number
}

export interface CleanupRunResult {
  results: CleanupProjectResult[]
  failedProjectIds: number[]
}

interface CleanupProjectRow {
  id: number
  name: string
  retention_days: number
}

/* 候选 id 放临时表，避免把上千个 id 拼进 SQL 的 IN 列表；
   临时表只存在于当前连接，单线程 + 同步事务下不会被并发复用 */
const CANDIDATE_TABLE = 'cleanup_candidate_snapshots'

const selectProject = db.prepare('SELECT id, name, retention_days FROM projects WHERE id = ?')

/* 只处理启用了保留期限的项目。0 是「永久保留」，不参与扫描；
   enabled = 0 的项目照样清理——停用不等于历史永远不老化 */
const selectProjectsForCleanup = db.prepare(`
  SELECT id, name, retention_days
  FROM projects
  WHERE retention_days > 0
  ORDER BY id ASC
`)

/* cutoff 交给 SQLite 算：所有时间都存 UTC，datetime('now', '-90 days')
   和 created_at 是同一格式、同一时区，字典序就是时间序。
   在 JS 里拼时间字符串容易把本地时区带进来，跨时区会整整偏一天 */
const selectCutoff = db.prepare("SELECT datetime('now', ?) AS cutoff")

function emptyResult(
  project: CleanupProjectRow,
  dryRun: boolean,
  cutoff: string | null,
): CleanupProjectResult {
  return {
    projectId: project.id,
    projectName: project.name,
    retentionDays: project.retention_days,
    cutoff,
    dryRun,
    snapshots: 0,
    reviews: 0,
    reminders: 0,
    corrections: 0,
    parentLinks: 0,
    protectedSnapshots: 0,
    durationMs: 0,
  }
}

/* 单个项目的清理事务。

   候选条件 = 早于 cutoff，且不满足任意一条基线保护。
   P1 / P2 用 NOT IN (… ORDER BY created_at DESC, id DESC LIMIT 1)：
   子查询返回的就是「该项目最新的一条」，排除它即可。
   不要写成 NOT EXISTS(n 比 s 更新)——那描述的是「s 是最新」，
   作为删除条件会把所有非最新快照一起排除，等于永远只保护、不清理。
   P3 用 reviews.created_at 而不是快照时间：报告是用户刚生成的，
   不能因为它评的是旧证据就被清理掉。

   dry-run 也走同一个查询，但跳过两条 DELETE；临时表在事务结束时删除，
   失败回滚时随事务一起消失，下次 IF NOT EXISTS 重建 */
const runCleanupTransaction = db.transaction(
  (project: CleanupProjectRow, dryRun: boolean): CleanupProjectResult => {
    const cutoffRow = selectCutoff.get(`-${project.retention_days} days`) as { cutoff: string }
    const cutoff = cutoffRow.cutoff

    db.exec(`CREATE TEMP TABLE IF NOT EXISTS ${CANDIDATE_TABLE} (id INTEGER PRIMARY KEY)`)
    db.exec(`DELETE FROM ${CANDIDATE_TABLE}`)

    db.prepare(
      `INSERT INTO ${CANDIDATE_TABLE} (id)
       SELECT s.id
       FROM snapshots s
       WHERE s.project_id = @projectId
         AND s.created_at < @cutoff
         /* P1：排除该项目最新的一条快照（成功失败都算）。
            用「不在最新集合里」而不是 NOT EXISTS(newer)：
            后者描述的是「它是最新」，直接拿来当删除条件会把所有
            非最新快照一起排除掉 */
         AND s.id NOT IN (
           SELECT id FROM snapshots
           WHERE project_id = s.project_id
           ORDER BY created_at DESC, id DESC
           LIMIT 1
         )
         /* P2：排除该项目最新的一条成功快照 */
         AND s.id NOT IN (
           SELECT id FROM snapshots
           WHERE project_id = s.project_id AND status = 'success'
           ORDER BY created_at DESC, id DESC
           LIMIT 1
         )
         /* P3：保留期内产生的报告所挂的快照 */
         AND NOT EXISTS (
           SELECT 1 FROM reviews r
           WHERE r.snapshot_id = s.id AND r.created_at >= @cutoff
         )`,
    ).run({ projectId: project.id, cutoff })

    /* 有的统计带命名参数（protectedSnapshots），有的完全没有参数。
       better-sqlite3 对无参数语句传 {} 会报「参数过多」，所以分开调用 */
    const countIn = (sql: string, params?: Record<string, unknown>): number => {
      const statement = db.prepare(sql)
      const row = (params === undefined ? statement.get() : statement.get(params)) as
        { count: number } | undefined
      return row?.count ?? 0
    }

    const snapshots = countIn(`SELECT COUNT(*) AS count FROM ${CANDIDATE_TABLE}`)

    const protectedSnapshots = countIn(
      `SELECT COUNT(*) AS count
       FROM snapshots s
       WHERE s.project_id = @projectId
         AND s.created_at < @cutoff
         AND NOT EXISTS (SELECT 1 FROM ${CANDIDATE_TABLE} c WHERE c.id = s.id)`,
      { projectId: project.id, cutoff },
    )

    const reviews = countIn(
      `SELECT COUNT(*) AS count
       FROM reviews
       WHERE snapshot_id IN (SELECT id FROM ${CANDIDATE_TABLE})`,
    )

    /* 纠错行不会被删，只是 review_id 被置 NULL；这里统计有多少条会断链 */
    const corrections = countIn(
      `SELECT COUNT(*) AS count
       FROM corrections
       WHERE review_id IN (
         SELECT id FROM reviews
         WHERE snapshot_id IN (SELECT id FROM ${CANDIDATE_TABLE})
       )`,
    )

    /* 子报告挂在别的快照上时，父报告被删只会把 parent_review_id 置 NULL。
       和 corrections 一样，统计「断链」而不是「删除」 */
    const parentLinks = countIn(
      `SELECT COUNT(*) AS count
       FROM reviews child
       WHERE child.parent_review_id IN (
         SELECT id FROM reviews
         WHERE snapshot_id IN (SELECT id FROM ${CANDIDATE_TABLE})
       )
         AND child.snapshot_id NOT IN (SELECT id FROM ${CANDIDATE_TABLE})`,
    )

    /* 只有 pending 的工单会被删：它指向的证据已经过期，留着也处理不了。
       resolved 行是历史留痕，保留；前端只把它显示成「快照 #57」，
       悬空 id 不会导致报错 */
    const reminders = countIn(
      `SELECT COUNT(*) AS count
       FROM reminders
       WHERE status = 'pending'
         AND source_id IN (SELECT 'snapshot:' || id FROM ${CANDIDATE_TABLE})`,
    )

    if (!dryRun && snapshots > 0) {
      db.prepare(
        `DELETE FROM reminders
         WHERE status = 'pending'
           AND source_id IN (SELECT 'snapshot:' || id FROM ${CANDIDATE_TABLE})`,
      ).run()

      /* 只删这一条。reviews 级联、corrections.review_id / parent_review_id
         置 NULL 都由外键完成（foreign_keys 已在 db.ts 打开） */
      db.prepare(`DELETE FROM snapshots WHERE id IN (SELECT id FROM ${CANDIDATE_TABLE})`).run()
    }

    db.exec(`DROP TABLE IF EXISTS ${CANDIDATE_TABLE}`)

    return {
      projectId: project.id,
      projectName: project.name,
      retentionDays: project.retention_days,
      cutoff,
      dryRun,
      snapshots,
      reviews,
      reminders,
      corrections,
      parentLinks,
      protectedSnapshots,
      durationMs: 0,
    }
  },
)

function logResult(result: CleanupProjectResult): void {
  if (result.cutoff === null) {
    console.log(
      `[Cleanup] 项目 ${result.projectId}（${result.projectName}）retention_days=0，永久保留，跳过`,
    )
    return
  }

  const prefix = result.dryRun ? '[Cleanup][dry-run]' : '[Cleanup]'
  const verb = result.dryRun ? '预计删除' : '删除'

  console.log(
    `${prefix} 项目 ${result.projectId}（${result.projectName}）保留 ${result.retentionDays} 天，` +
      `cutoff=${result.cutoff}，候选快照 ${result.snapshots} 条，` +
      `基线保护 ${result.protectedSnapshots} 条，` +
      `${verb}快照 ${result.snapshots} / 报告 ${result.reviews} / 提醒 ${result.reminders} 条，` +
      `纠错断链 ${result.corrections}，父链断开 ${result.parentLinks}，耗时 ${result.durationMs}ms`,
  )
}

function executeCleanup(project: CleanupProjectRow, dryRun: boolean): CleanupProjectResult {
  const startedAt = Date.now()
  const result = runCleanupTransaction.immediate(project, dryRun)
  const finished = { ...result, durationMs: Date.now() - startedAt }
  logResult(finished)
  return finished
}

/* 清理一个项目。项目不存在返回 null（调用方回 404 / 记日志用）；
   retention_days = 0 时不碰数据库，返回全 0 的 summary。 */
export function cleanupProject(
  projectId: number,
  options: CleanupOptions = {},
): CleanupProjectResult | null {
  const project = selectProject.get(projectId) as CleanupProjectRow | undefined
  if (!project) return null

  const dryRun = options.dryRun === true

  if (project.retention_days <= 0) {
    const result = emptyResult(project, dryRun, null)
    logResult(result)
    return result
  }

  return executeCleanup(project, dryRun)
}

/* 清理全部启用了保留期限的项目。单个项目失败不阻断其他项目：
   每个项目一个事务，失败的项目会回滚并记进 failedProjectIds。 */
export function runCleanupAll(options: CleanupOptions = {}): CleanupRunResult {
  const dryRun = options.dryRun === true
  const projects = selectProjectsForCleanup.all() as CleanupProjectRow[]

  if (projects.length === 0) {
    console.log(
      `[Cleanup]${dryRun ? '[dry-run]' : ''} 没有启用历史清理的项目（retention_days > 0）`,
    )
    return { results: [], failedProjectIds: [] }
  }

  const results: CleanupProjectResult[] = []
  const failedProjectIds: number[] = []

  for (const project of projects) {
    try {
      results.push(executeCleanup(project, dryRun))
    } catch (err) {
      /* 事务已经回滚，这个项目的数据和清理前一致；下一个项目继续 */
      failedProjectIds.push(project.id)
      console.error(`[Cleanup] 项目 ${project.id}（${project.name}）清理失败，已回滚:`, err)
    }
  }

  const totalSnapshots = results.reduce((sum, result) => sum + result.snapshots, 0)
  console.log(
    `[Cleanup]${dryRun ? '[dry-run]' : ''} 完成：${results.length} 个项目，` +
      `${dryRun ? '预计删除' : '删除'}快照 ${totalSnapshots} 条` +
      (failedProjectIds.length > 0 ? `，失败项目 ${failedProjectIds.join(', ')}` : ''),
  )

  return { results, failedProjectIds }
}
