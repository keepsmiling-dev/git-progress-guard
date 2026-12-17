import { Router } from 'express'
import cron from 'node-cron'
import { db } from '../db'
import type { Platform } from '../external/types'
import { buildExternalRepoUrl } from '../external/utils'
import { getProvider } from '../external/providers/factory'
import { getGitDashboardData, listLocalBranches } from '../git/collector'
import { checkRepo, type CheckResult } from '../git/repoCheck'
import { initScheduler, isProjectReviewing, removeScheduledProject } from '../jobs/scheduler'
import { loadPlatformCredential, sendCredentialDecryptFailed } from '../utils/credentials'
import { toSnapshotResponse } from '../utils/response'
import { getLatestSnapshot } from '../utils/snapshots'
import { localRepoPathKey, normalizeLocalRepoPath } from '../utils/repoPath'
import { dateIn, todayIn } from '../utils/time'
import { badRequest, parseId, requireProject, toNullableText, toRequiredText } from '../utils/http'

export interface Project {
  id: number
  name: string
  repo_path: string
  branch: string
  timezone: string
  description: string | null
  enabled: number
  auto_review_enabled: number
  cron_expression: string | null
  last_scheduled_at: string | null
  /* 错过补跑开关（FR-05，2026-12-14 加）：1 启动时补跑一次，0 关闭。
     只影响服务启动时的补跑判断，改它不需要重载调度器 */
  catch_up_enabled: number
  /* 提醒阈值（FR-07 / FR-12）：到期前多少天开始提醒、任务多少天没更新算停滞、
     采集失败是否提醒。两个天数在建表时有默认值且 NOT NULL，
     采集失败开关是 0 / 1（同 auto_review_enabled） */
  milestone_reminder_days: number
  task_stale_days: number
  review_failed_reminder_enabled: number
  /* 提醒规则单项开关（FR-07，2026-12-11 加）：1 生成、0 关闭，默认 1。
     里程碑临期 / 逾期共用一个开关（同一规则族） */
  reminder_milestone_deadline_enabled: number
  reminder_stale_task_enabled: number
  reminder_overdue_task_enabled: number
  reminder_many_changes_enabled: number
  reminder_ai_failed_enabled: number
  /* 历史保留天数（2026-12-08 加）。0 = 永久保留；新建项目默认 90。
     老库升级时补列默认 0，不会静默删历史；见 db.ts 的迁移注释 */
  retention_days: number
  /* AI 数据范围配置（FR-10，2026-11-19 加）。设置页和报告页的数据设置
     弹窗读写这五列；buildEvidencePack 按 share_plan / share_git_meta 裁剪，
     代码内容 / 远端状态本期未接入、界面禁用 */
  ai_api_mode: string
  share_plan: number
  share_git_meta: number
  share_code_content: number
  share_remote_status: number
  /* 外部托管平台绑定（FR-13）。本地仓库三个都是 NULL；
     外部项目三个一起有值。判断「是不是外部项目」只看 external_platform，
     不要去切 repo_path 里有没有斜杠——本地路径在 Windows 上也有反斜杠 */
  external_platform: string | null
  repo_owner: string | null
  repo_name: string | null
  created_at: string
  updated_at: string
}

const router = Router()

// sql预编译语句对象
const selectAll = db.prepare('SELECT * FROM projects ORDER BY id ASC')
const selectById = db.prepare('SELECT * FROM projects WHERE id = ?')
/* 本地路径唯一性预检：UPDATE 撞唯一索引也能拦住，但那要等执行到 SQL。
   先查一次能给出更干净的 400，而且不必先跑 git 检查。
   规范化后仍可能存在 Windows 大小写差异（SQLite UNIQUE 按字节比较），
   所以取全部本地项目在应用层按 localRepoPathKey 比较 */
const selectLocalRepoPaths = db.prepare(
  'SELECT id, repo_path FROM projects WHERE external_platform IS NULL',
)
/* 外部项目按平台 + owner + repo 查重，大小写不敏感，与唯一索引同口径 */
const selectIdByExternalRepo = db.prepare(`
  SELECT id FROM projects
  WHERE external_platform = ?
    AND lower(repo_owner) = lower(?)
    AND lower(repo_name) = lower(?)
`)
const selectExternalProjects = db.prepare(
  'SELECT id, external_platform, repo_owner, repo_name FROM projects WHERE external_platform IS NOT NULL',
)

function findLocalRepoPathConflict(
  repoPath: string,
  excludeId?: number,
): { id: number; repo_path: string } | undefined {
  const key = localRepoPathKey(repoPath)
  const rows = selectLocalRepoPaths.all() as { id: number; repo_path: string }[]
  return rows.find((row) => row.id !== excludeId && localRepoPathKey(row.repo_path) === key)
}

/* 外部仓库查重：SQL 索引查不到时再兜一层应用层比较，兼容老库里大小写 /
   空白写法不一致的绑定列。返回值仅用于给出 400，不用于写库 */
function findExternalRepoConflict(
  platform: string,
  owner: string,
  repo: string,
  excludeId?: number,
): { id: number } | undefined {
  const indexed = selectIdByExternalRepo.get(platform, owner, repo) as { id: number } | undefined
  if (indexed && indexed.id !== excludeId) return indexed
  const rows = selectExternalProjects.all() as {
    id: number
    external_platform: string
    repo_owner: string | null
    repo_name: string | null
  }[]
  return rows.find(
    (row) =>
      row.id !== excludeId &&
      row.external_platform.toLowerCase() === platform.toLowerCase() &&
      (row.repo_owner ?? '').trim().toLowerCase() === owner.trim().toLowerCase() &&
      (row.repo_name ?? '').trim().toLowerCase() === repo.trim().toLowerCase(),
  )
}
/* 只删 projects 这一行：milestones / tasks / snapshots / reviews /
   corrections / reminders / project_integrations 都是 ON DELETE CASCADE
   （见 db.ts 建表），连接上已开 foreign_keys，级联由 SQLite 完成 */
const deleteById = db.prepare('DELETE FROM projects WHERE id = ?')
/* 新项目的默认保留期限。显式写进 INSERT，不依赖列默认值：
   老库的 retention_days 是 ALTER TABLE 补的，默认值是 0（为了不静默删历史），
   如果这里也吃默认值，老库上新建的项目会变成「永久保留」而不是 90 天 */
const DEFAULT_RETENTION_DAYS = 90

const insertProject = db.prepare(`
  INSERT INTO projects (name, repo_path, branch, timezone, description,
                        external_platform, repo_owner, repo_name, retention_days)
  VALUES (@name, @repoPath, @branch, @timezone, @description,
          @platform, @repoOwner, @repoName, @retentionDays)
`)
/* 账号级授权是否存在（建项目前置检查只需知道有没有这一行）。
   实际解密统一走 utils/credentials.ts，密文不出后端（铁律 8） */
const selectCredentialToken = db.prepare(
  'SELECT access_token_encrypted FROM platform_credentials WHERE platform = ?',
)

const EXTERNAL_PLATFORMS: readonly Platform[] = ['github', 'gitlab', 'gitee']

function isExternalPlatform(value: string): value is Platform {
  return (EXTERNAL_PLATFORMS as readonly string[]).includes(value)
}

// better-sqlite3 抛出的错误带 code 字段，唯一约束冲突是客户端问题
function isUniqueViolation(err: unknown): boolean {
  return err instanceof Error && (err as { code?: string }).code === 'SQLITE_CONSTRAINT_UNIQUE'
}

// GET /api/projects
router.get('/', (_req, res) => {
  try {
    const projects = selectAll.all() as Project[]
    // 将项目数组转成json发送
    res.json(projects)
  } catch (err) {
    console.error('GET /api/projects failed:', err)
    res.status(500).json({ error: '查询项目列表失败' })
  }
})

// POST /api/projects
router.post('/', async (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>

  // 判断类型正确并去空赋值
  const name = toRequiredText(body.name)
  const repoPathRaw = toRequiredText(body.repoPath)

  // 安全判断
  if (!name) {
    badRequest(res, 'name 为必填项', 'name')
    return
  }
  if (!repoPathRaw) {
    badRequest(res, 'repoPath 为必填项', 'repoPath')
    return
  }

  /* 选填字段没传时给什么：branch / timezone 补默认值，description 存 NULL
     ——「没填」和「填了空串」在库里是两回事。
     toNullableText 把空串和只有空白的都归到 null，所以 ?? 两边一起兜住 */
  const branch = toNullableText(body.branch) ?? 'main'
  const timezone = toNullableText(body.timezone) ?? 'Asia/Shanghai'
  /* 时区名最终交给 node-cron，非法值只会在调度器里报错并跳过这个项目。
     和 PUT 同一道校验，拦在落库之前 */
  if (!isValidTimezone(timezone)) {
    badRequest(res, 'timezone 不是合法的 IANA 时区名', 'timezone')
    return
  }
  const description = toNullableText(body.description)

  /* 外部托管平台的绑定（FR-13）。三个字段要么都给、要么都不给：
     只给 platform 不知道拉哪个仓库，只给 owner/repo 不知道去哪个平台。
     它们直接写在 projects 行上、和建项目同一条 INSERT 完成——
     分成「先建项目、再建绑定」两次请求的话，第二次失败会留下一条
     绑不上仓库的项目，而重试又会撞上 repo_path 唯一约束。
     不写 project_integrations：那张表是按项目存 Token 的旧模型，
     2026-11-16 起已被账号级的 platform_credentials 取代 */
  const platformInput = toNullableText(body.platform)
  let externalPlatform: Platform | null = null
  let repoOwner: string | null = null
  let repoName: string | null = null

  if (platformInput) {
    if (!isExternalPlatform(platformInput)) {
      badRequest(res, `platform 只支持 ${EXTERNAL_PLATFORMS.join(' / ')}`, 'platform')
      return
    }
    externalPlatform = platformInput

    repoOwner = toRequiredText(body.repo_owner) ?? toRequiredText(body.repoOwner)
    if (!repoOwner) {
      badRequest(res, 'repo_owner 为必填项', 'repo_owner')
      return
    }

    repoName = toRequiredText(body.repo_name) ?? toRequiredText(body.repoName)
    if (!repoName) {
      badRequest(res, 'repo_name 为必填项', 'repo_name')
      return
    }

    /* 和 check-remote 同一道前置条件：没授权，这个项目存下来也拉不到
       任何数据。前端已经限定只能选已授权平台，这里是后端的兜底 */
    if (!selectCredentialToken.get(externalPlatform)) {
      badRequest(res, `尚未配置 ${externalPlatform} 授权，请先在设置页添加`, 'platform')
      return
    }
  } else if (
    body.repo_owner !== undefined ||
    body.repoOwner !== undefined ||
    body.repo_name !== undefined ||
    body.repoName !== undefined
  ) {
    badRequest(res, 'platform 为必填项', 'platform')
    return
  }

  /* repo_path 的口径按接入方式分开：
     - 外部项目由服务端按平台 + owner + repo 生成完整仓库链接，不信任调用方
       传来的 repoPath，避免同一仓库因手拼写法不同绕过唯一性；
     - 本地项目必须能规范化为绝对路径，且目录存在、是 Git 工作区、观察分支存在。
       不可访问 / 不存在的路径明确回 400「路径无效」，而不是静默保存一条坏配置 */
  let repoPath: string
  if (externalPlatform) {
    if (findExternalRepoConflict(externalPlatform, repoOwner!, repoName!)) {
      badRequest(res, '该仓库已添加过', 'repoPath')
      return
    }
    repoPath = buildExternalRepoUrl(externalPlatform, repoOwner!, repoName!)
  } else {
    const normalized = normalizeLocalRepoPath(repoPathRaw)
    if (!normalized.ok) {
      badRequest(res, `路径无效：${normalized.error}`, 'repoPath')
      return
    }
    repoPath = normalized.path

    if (findLocalRepoPathConflict(repoPath)) {
      badRequest(res, '重复路径：该仓库路径已被其他项目使用', 'repoPath')
      return
    }

    let result: CheckResult
    try {
      result = await checkRepo(repoPath, branch)
    } catch (err) {
      console.error('POST /api/projects repo check failed:', err)
      res.status(500).json({ error: '检查仓库失败' })
      return
    }
    if (!result.pathAccessible) {
      badRequest(res, `路径无效：路径不存在或无法访问：${repoPath}`, 'repoPath')
      return
    }
    if (!result.isGitRepo) {
      badRequest(res, `路径无效：不是有效的 Git 仓库：${repoPath}`, 'repoPath')
      return
    }
    if (!result.branchExists) {
      badRequest(res, `分支不存在：仓库中不存在观察分支 ${branch}`, 'branch')
      return
    }
  }

  try {
    const info = insertProject.run({
      name,
      repoPath,
      branch,
      timezone,
      description,
      platform: externalPlatform,
      repoOwner,
      repoName,
      retentionDays: DEFAULT_RETENTION_DAYS,
    })
    const project = selectById.get(Number(info.lastInsertRowid)) as Project
    res.status(201).json(project)
  } catch (err) {
    if (isUniqueViolation(err)) {
      /* 外部项目的 repo_path 是完整仓库链接，说「repoPath 已存在」
         用户看不出指的是哪个仓库；field 仍报 repoPath，前端按字段名分派 */
      badRequest(res, externalPlatform ? '该仓库已添加过' : '重复路径：该路径已存在', 'repoPath')
      return
    }
    console.error('POST /api/projects failed:', err)
    res.status(500).json({ error: '创建项目失败' })
  }
})

/* POST /api/projects/check-remote
   添加外部项目之前探一次仓库：用账号级 Token 请求各平台的仓库接口
   （GitHub / GitLab / Gitee，走 ../external/providers/factory），
   回答「这个仓库存不存在、当前 Token 能不能访问、默认分支是什么」。
   和 POST /check 一样不落库——用户还没决定要不要存这个项目，
   检测失败不该留下任何记录。

   请求体：`{ platform, repo_owner, repo_name }`（同时接受 camelCase 的
   repoOwner / repoName，添加项目表单用的就是这两个名字）。
   远端失败回 200 + `{ ok: false, error }`，和 POST /check 的定位一致：
   这是「检查没通过」，不是「请求不成立」。 */
router.post('/check-remote', async (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>

  const platform = toRequiredText(body.platform)
  if (!platform) {
    badRequest(res, 'platform 为必填项', 'platform')
    return
  }
  if (!isExternalPlatform(platform)) {
    badRequest(res, `platform 只支持 ${EXTERNAL_PLATFORMS.join(' / ')}`, 'platform')
    return
  }
  const owner = toRequiredText(body.repo_owner) ?? toRequiredText(body.repoOwner)
  if (!owner) {
    badRequest(res, 'repo_owner 为必填项', 'repo_owner')
    return
  }

  const repo = toRequiredText(body.repo_name) ?? toRequiredText(body.repoName)
  if (!repo) {
    badRequest(res, 'repo_name 为必填项', 'repo_name')
    return
  }

  /* 没有授权就不用发请求了：没 Token 的请求对私有仓库必是 404，
     对公开仓库又能通，用户会以为「检测通过」就万事俱备，
     到审查时才在认证上栽跟头。这里直接把前置条件说清楚。 */
  const credential = loadPlatformCredential(platform)
  if (!credential.ok) {
    if (credential.reason === 'missing') {
      badRequest(res, `尚未配置 ${platform} 授权，请先在设置页添加`, 'platform')
      return
    }
    sendCredentialDecryptFailed(res)
    return
  }
  const accessToken = credential.token

  try {
    const provider = getProvider(platform, accessToken)
    const repoCheck = await provider.checkRepo(owner, repo)
    if (!repoCheck.ok) {
      res.json(repoCheck)
      return
    }

    /* 同时带回远端真实分支列表，添加项目页的下拉只能选这里列出的分支。
       列表读取失败时退回「至少包含已确认的默认分支」——默认分支来自
       checkRepo 的成功响应，是真实信息，不是写死的候选 */
    const branchList = await provider.listBranches(owner, repo)
    const branches = branchList.ok ? [...branchList.branches] : []
    if (!branches.includes(repoCheck.default_branch)) {
      branches.unshift(repoCheck.default_branch)
    }
    res.json({ ...repoCheck, branches })
  } catch (err) {
    console.error(
      'POST /api/projects/check-remote failed:',
      err instanceof Error ? err.message : err,
    )
    res.status(500).json({ error: '检测远端仓库失败' })
  }
})

/* GET /api/projects/:id/branches
   编辑项目弹窗的观察分支下拉数据源：
   - 本地项目：只读列出仓库真实本地分支（refs/heads/）；
   - 外部项目：用账号级 Token 调 Provider 拉远端分支。
   读取失败回 400 + 明确文案（不是 500），前端据此显示重试入口，
   绝不拿硬编码候选列表顶替。 */
router.get('/:id/branches', async (req, res) => {
  const id = parseId(req.params.id)
  const project = id === null ? undefined : (selectById.get(id) as Project | undefined)
  if (!project) {
    res.status(404).json({ error: '项目不存在' })
    return
  }

  if (project.external_platform === null) {
    try {
      const result = await listLocalBranches(project.repo_path)
      if (!result.ok) {
        badRequest(res, `读取本地仓库分支失败：${result.error ?? '未知错误'}`, 'branch')
        return
      }
      res.json({ branches: result.branches, current_branch: result.currentBranch })
    } catch (err) {
      console.error(
        'GET /api/projects/:id/branches local failed:',
        err instanceof Error ? err.message : err,
      )
      badRequest(res, '读取本地仓库分支失败，请稍后重试', 'branch')
    }
    return
  }

  const platform = project.external_platform
  if (!isExternalPlatform(platform)) {
    badRequest(res, `不支持的外部平台：${platform}`, 'platform')
    return
  }
  const owner = project.repo_owner?.trim() ?? ''
  const repo = project.repo_name?.trim() ?? ''
  if (!owner || !repo) {
    badRequest(res, '外部仓库绑定信息不完整，请重新添加项目', 'repo_path')
    return
  }

  const credential = loadPlatformCredential(platform)
  if (!credential.ok) {
    if (credential.reason === 'missing') {
      badRequest(res, `尚未配置 ${platform} 授权，请先在设置页添加`, 'platform')
      return
    }
    sendCredentialDecryptFailed(res)
    return
  }

  try {
    const provider = getProvider(platform, credential.token)
    const result = await provider.listBranches(owner, repo)
    if (!result.ok) {
      /* 0 = 超时 / 网络，401 / 403 = 授权，其余保留协议原因 */
      const message =
        result.status === 0
          ? '读取远端分支失败，请检查网络'
          : result.status === 401 || result.status === 403
            ? '读取远端分支失败，请检查平台授权'
            : `读取远端分支失败：${result.error}`
      badRequest(res, message, 'branch')
      return
    }
    res.json({ branches: result.branches, current_branch: null })
  } catch (err) {
    console.error(
      'GET /api/projects/:id/branches remote failed:',
      err instanceof Error ? err.message : err,
    )
    badRequest(res, '读取远端分支失败，请稍后重试', 'branch')
  }
})

/* ---------- PR 活跃度趋势 ----------
   前端右侧「PR 活跃度趋势」图的数据：最近 14 天里每天新建的 PR 数。
   单独一个接口而不是塞进 git-dashboard：那个接口读本地仓库，
   这个要打外部平台 API，慢在一个数量级上，混在一起会把整页拖住。 */
const PR_TREND_DAYS = 14
const PR_TREND_PAGE_SIZE = 100
const PR_TREND_MAX_PAGES = 3

/* 14 天的日期轴，从最早到「今天」，'YYYY-MM-DD'。

   起点是**项目时区**的今天（todayIn），再往前推 13 个日历日：
   含今天正好 14 天。推日期用 UTC 零点的毫秒数做加减——这里操作的是
   「日历日」而不是时刻，不存在夏令时平移的问题，也不会因为服务器
   本地时区不同而算歪 */
function buildTrendDays(timezone: string, now: Date): string[] {
  const today = todayIn(timezone, now)
  const [yearText = '', monthText = '', dayText = ''] = today.split('-')
  const todayUtc = Date.UTC(Number(yearText), Number(monthText) - 1, Number(dayText))

  return Array.from({ length: PR_TREND_DAYS }, (_, index) => {
    const date = new Date(todayUtc - (PR_TREND_DAYS - 1 - index) * 86_400_000)
    return date.toISOString().slice(0, 10)
  })
}

/* GET /api/projects/:id/pr-trends
   `{ days: string[], counts: number[], is_truncated: boolean }`

   拉取策略：
   - 先并发拉第 1、2 页（每页 100，平台侧按 updated_at 倒序）；
   - 翻页排序靠 updated_at，**每日数量只认 created_at**。用 updated_at
     会让一个三年前建、今天改了个标题的老 PR 被算进今天，
     图上出现一根凭空冒出来的柱子；
   - 第 2 页末尾（目前最老的一条）已经早于 14 天前就停；
     否则两页都装满时再拉第 3 页；
   - 最多 300 条。第 3 页装满且末尾仍在窗口内，标 is_truncated，
     前端提示「仅统计最近 300 条」——这时不能把 counts 当成完整统计。

   时区切日必须走 Intl（utils/time.ts 的 dateIn）。按字符串截取
   '2026-11-16T23:30:00Z'.slice(0, 10) 得到的是 UTC 日期，东八区
   已经过了午夜，那一条会被算到昨天，整张图每天都会偏。 */
router.get('/:id/pr-trends', async (req, res) => {
  const id = parseId(req.params.id)
  if (id === null) {
    res.status(404).json({ error: '项目不存在' })
    return
  }

  const project = selectById.get(id) as Project | undefined
  if (!project) {
    res.status(404).json({ error: '项目不存在' })
    return
  }

  /* 本地项目没有 PR：回 400 而不是一张全 0 的图。
     全 0 会被读成「这 14 天没有 PR 活动」，而事实是这个项目根本不采集 PR */
  const platform = project.external_platform
  if (platform === null) {
    badRequest(res, '只有外部平台项目支持 PR 趋势统计', 'external_platform')
    return
  }
  if (!isExternalPlatform(platform)) {
    badRequest(res, `不支持的外部平台：${platform}`, 'external_platform')
    return
  }

  const owner = project.repo_owner?.trim() ?? ''
  const repo = project.repo_name?.trim() ?? ''
  if (!owner || !repo) {
    badRequest(res, '外部仓库绑定信息不完整，请重新添加项目', 'repo_owner')
    return
  }

  const credential = loadPlatformCredential(platform)
  if (!credential.ok) {
    if (credential.reason === 'missing') {
      badRequest(res, `尚未配置 ${platform} 授权，请先在设置页添加`, 'platform')
      return
    }
    sendCredentialDecryptFailed(res)
    return
  }
  const accessToken = credential.token

  try {
    const provider = getProvider(platform, accessToken)
    const now = new Date()
    const cutoff = now.getTime() - PR_TREND_DAYS * 86_400_000

    /* 两页并发：串行拉的话，一次至少两轮往返，
       前端 15 秒超时很容易被网络抖一下吃掉 */
    const [firstPage, secondPage] = await Promise.all([
      provider.fetchPullRequestPage(owner, repo, 1, PR_TREND_PAGE_SIZE),
      provider.fetchPullRequestPage(owner, repo, 2, PR_TREND_PAGE_SIZE),
    ])

    let items = [...firstPage.items, ...secondPage.items]
    let truncated = false

    /* 两页都装满（200 条）才可能需要第 3 页；末尾已经早于窗口起点时，
       后面的 PR 只会更老（平台按 updated_at 倒序），不用再拉 */
    const oldest = items[items.length - 1]
    if (
      items.length >= PR_TREND_PAGE_SIZE * 2 &&
      oldest !== undefined &&
      Date.parse(oldest.updated_at) >= cutoff
    ) {
      const thirdPage = await provider.fetchPullRequestPage(
        owner,
        repo,
        PR_TREND_MAX_PAGES,
        PR_TREND_PAGE_SIZE,
      )
      items = items.concat(thirdPage.items)

      const last = items[items.length - 1]
      truncated =
        items.length >= PR_TREND_PAGE_SIZE * PR_TREND_MAX_PAGES &&
        last !== undefined &&
        Date.parse(last.updated_at) >= cutoff
    }

    const days = buildTrendDays(project.timezone, now)
    const indexByDay = new Map(days.map((day, index) => [day, index]))
    const counts = Array.from({ length: days.length }, () => 0)

    for (const item of items) {
      const createdAt = new Date(item.created_at)
      if (Number.isNaN(createdAt.getTime())) continue

      /* 按项目时区切日，再和日期轴比对。窗口外的 PR（翻页顺带拉到的
         老数据）在这里自然落空，不参与统计 */
      const index = indexByDay.get(dateIn(project.timezone, createdAt))
      if (index !== undefined) counts[index] = (counts[index] ?? 0) + 1
    }

    res.json({ days, counts, is_truncated: truncated })
  } catch (err) {
    /* 平台失败（Token 失效、限流、网络、响应格式不对）一律 500：
       前端只需要知道「这次没拿到」，细节留在后端日志里。
       注意不打印 URL——Gitee 的 Token 在 query 里 */
    console.error(
      'GET /api/projects/:id/pr-trends failed:',
      err instanceof Error ? err.message : err,
    )
    res.status(500).json({ error: '拉取 PR 趋势失败' })
  }
})

/* 时区名最终要交给 node-cron，写错了只会在调度器里报错并跳过这个项目。
   在入口先用 Intl 试一次：非法的 IANA 名（"Asia/Shanghia"）会直接抛
   RangeError，能拦在保存之前，而不是等用户发现「定时审查一直没跑」 */
function isValidTimezone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value })
    return true
  } catch {
    return false
  }
}

/* 提醒阈值里的天数。只收正整数：0 和负数对「提前几天」「多少天没更新」
   没有意义（0 等于只在当天提醒，负数等于永远不提醒，后者该用开关关掉），
   小数写进 INTEGER 列会被静默截断，所以要求整数 */
function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1
}

/* 历史保留天数：0 = 永久保留，其余是正整数。上限 10 年，防止误填
   一个超大值把前端下拉 / 文档口径弄乱；真实的「永久」用 0 表达 */
const MAX_RETENTION_DAYS = 3650

function isRetentionDays(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= MAX_RETENTION_DAYS
  )
}

/* 这几个字段改了要重载调度器。放在一处，PUT 里判断完就不用再写第二遍。

   enabled 也在里面：调度器只注册 `enabled = 1 AND auto_review_enabled = 1`
   的项目（jobs/scheduler.ts 的 selectScheduledProjects），停用后重载一次
   就会把这个项目从调度器里摘掉，重新启用时再挂回去。 */
const SCHEDULE_COLUMNS = [
  'enabled',
  'auto_review_enabled',
  'cron_expression',
  'timezone',
  /* 仓库路径变了也要重载：下一次定时审查必须去读新路径。
     任务里读的是库里的最新行，重载是双保险，也让日志能说明配置已生效 */
  'repo_path',
] as const

/* AI 数据范围（FR-10）。api_mode 用英文枚举存（铁律 10），界面映射中文；
   四个 share_* 是 0 / 1，和 auto_review_enabled 同一套校验 */
const AI_API_MODES = ['api_key', 'ollama'] as const
const DATA_SCOPE_COLUMNS = [
  'share_plan',
  'share_git_meta',
  'share_code_content',
  'share_remote_status',
] as const

/* 提醒规则单项开关（FR-07）。全是 0 / 1，默认 1；改它们不影响调度器，
   下一次审查同步提醒时按新开关过滤（utils/reminders.ts 的 computeRisks） */
const REMINDER_SWITCH_COLUMNS = [
  'reminder_milestone_deadline_enabled',
  'reminder_stale_task_enabled',
  'reminder_overdue_task_enabled',
  'reminder_many_changes_enabled',
  'reminder_ai_failed_enabled',
] as const

// PUT /api/projects/:id
router.put('/:id', async (req, res) => {
  const id = parseId(req.params.id)
  if (id === null) {
    res.status(404).json({ error: '项目不存在' })
    return
  }

  const existing = selectById.get(id) as Project | undefined
  if (!existing) {
    res.status(404).json({ error: '项目不存在' })
    return
  }

  const body = (req.body ?? {}) as Record<string, unknown>

  /* 列名 → 新值的补丁，只放请求里真的出现的字段，理由同 tasks.ts 的 PUT：
     写死一条覆盖所有列的 UPDATE 的话，没传的字段会被 undefined 灌成 NULL，
     出现「只想改名字，结果把定时配置清空」 */
  const patch: Record<string, string | number | null> = {}

  if (body.name !== undefined) {
    const name = toRequiredText(body.name)
    if (!name) {
      badRequest(res, 'name 不能为空', 'name')
      return
    }
    patch.name = name
  }

  /* repo_path 是列名（前端 updateProject 传的是 Partial<Project>）。
     同时认 repoPath：POST 的请求体用的是这个写法，编辑表单照抄
     CreateProjectInput 时不会静默改不到路径 */
  const repoPathInput = body.repo_path ?? body.repoPath
  if (repoPathInput !== undefined) {
    const repoPathRaw = toRequiredText(repoPathInput)
    if (!repoPathRaw) {
      badRequest(res, 'repo_path 不能为空', 'repo_path')
      return
    }

    if (existing.external_platform !== null) {
      /* 外部项目的 repo_path 由绑定三列唯一决定，不能改成本地路径或任意
         URL；编辑弹窗里也不提供修改入口，这里按库里的绑定重新生成标准链接 */
      const platform = existing.external_platform
      const owner = existing.repo_owner?.trim() ?? ''
      const repo = existing.repo_name?.trim() ?? ''
      if (!isExternalPlatform(platform) || !owner || !repo) {
        badRequest(res, '外部仓库绑定信息不完整，请重新添加项目', 'repo_path')
        return
      }
      patch.repo_path = buildExternalRepoUrl(platform, owner, repo)
    } else {
      const normalized = normalizeLocalRepoPath(repoPathRaw)
      if (!normalized.ok) {
        badRequest(res, `路径无效：${normalized.error}`, 'repo_path')
        return
      }
      const repoPath = normalized.path

      /* 路径真的变了才做检查：只改名字时重复校验一遍原路径，
         会在仓库临时不可读时挡住一次本来合理的保存。
         斜杠 / 尾部斜杠不同的同一路径规范化后相等，不算变更 */
      if (repoPath !== existing.repo_path) {
        const conflict = findLocalRepoPathConflict(repoPath, id)
        if (conflict) {
          badRequest(res, '重复路径：该仓库路径已被其他项目使用', 'repo_path')
          return
        }

        /* 和 POST /api/projects/check 复用同一套检查：路径存在、是工作区、
           观察分支在新仓库里也存在。本地项目分支不可改，用 existing.branch
           去核对——否则换到一个没有该分支的仓库，定时采集直接失败 */
        let result: CheckResult
        try {
          result = await checkRepo(repoPath, existing.branch)
        } catch (err) {
          console.error('PUT /api/projects/:id repo check failed:', err)
          res.status(500).json({ error: '检查仓库失败' })
          return
        }

        if (!result.pathAccessible) {
          badRequest(res, `路径无效：路径不存在或无法访问：${repoPath}`, 'repo_path')
          return
        }
        if (!result.isGitRepo) {
          badRequest(res, `路径无效：不是有效的 Git 仓库：${repoPath}`, 'repo_path')
          return
        }
        if (!result.branchExists) {
          badRequest(
            res,
            `分支不存在：新路径下不存在观察分支 ${existing.branch}，请确认仓库和分支`,
            'repo_path',
          )
          return
        }
      }

      patch.repo_path = repoPath
    }
  }

  /* branch / timezone 有默认值，但那是 INSERT 时的事。更新时给空串
     不能当成「改回默认」——界面看到的是「清空了」，库里会是一个空分支，
     git 采集直接失败。所以给了就必须有值 */
  if (body.branch !== undefined) {
    const branch = toRequiredText(body.branch)
    if (!branch) {
      badRequest(res, 'branch 不能为空', 'branch')
      return
    }
    /* 本地项目的分支不允许改：旧快照属于原分支，新快照换一个分支后
       两次之间的 diff 会把「另一套代码树」当成大面积删除 / 新增，
       AI 会据此误判进度；而且本地采集只读，不能 checkout 到新分支
       （铁律 5）。外部平台走 API 拉 PR，与本地工作区无关，允许修改 */
    if (existing.external_platform === null && branch !== existing.branch) {
      badRequest(res, '本地项目不支持修改观察分支，请新建项目', 'branch')
      return
    }

    /* 外部平台允许改分支，但必须先确认远端真的有这个分支。
       否则保存成功后，下一次审查拉 PR 时才会失败，用户以为配置没问题。
       和 /pr-trends 一样从账号级授权里取 Token，不解密到响应 /
       日志（铁律 8） */
    if (existing.external_platform !== null && branch !== existing.branch) {
      const platform = existing.external_platform
      if (!isExternalPlatform(platform)) {
        badRequest(res, `不支持的外部平台：${platform}`, 'platform')
        return
      }

      const owner = existing.repo_owner?.trim() ?? ''
      const repo = existing.repo_name?.trim() ?? ''
      if (!owner || !repo) {
        badRequest(res, '外部仓库绑定信息不完整，请重新添加项目', 'repo_path')
        return
      }

      const credential = loadPlatformCredential(platform)
      if (!credential.ok) {
        if (credential.reason === 'missing') {
          badRequest(res, `尚未配置 ${platform} 授权，请先在设置页添加`, 'platform')
          return
        }
        sendCredentialDecryptFailed(res)
        return
      }
      const accessToken = credential.token

      try {
        const provider = getProvider(platform, accessToken)
        const check = await provider.branchExists(owner, repo, branch)
        if (!check.ok) {
          /* status 0 是超时 / 网络失败（http.ts 的统一口径），
             401 / 403 是授权问题，其余保留协议原因 */
          const message =
            check.status === 0
              ? '校验远端分支失败，请检查网络'
              : check.status === 401 || check.status === 403
                ? '校验远端分支失败，请检查平台授权'
                : `校验远端分支失败：${check.error}`
          badRequest(res, message, 'branch')
          return
        }
        if (!check.exists) {
          badRequest(res, '该分支在远端不存在，请检查', 'branch')
          return
        }
      } catch (err) {
        console.error(
          'PUT /api/projects/:id remote branch check failed:',
          err instanceof Error ? err.message : err,
        )
        res.status(500).json({ error: '校验远端分支失败，请稍后重试' })
        return
      }
    }

    patch.branch = branch
  }

  if (body.timezone !== undefined) {
    const timezone = toRequiredText(body.timezone)
    if (!timezone) {
      badRequest(res, 'timezone 不能为空', 'timezone')
      return
    }
    if (!isValidTimezone(timezone)) {
      badRequest(res, 'timezone 不是合法的 IANA 时区名', 'timezone')
      return
    }
    patch.timezone = timezone
  }

  /* description 是选填的，空串表示「清空」，存 NULL */
  if (body.description !== undefined) {
    patch.description = toNullableText(body.description)
  }

  /* projects 表用 0 / 1 表示开关（SQLite 没有布尔类型）。这里只认
     数字 0 和 1：true / "1" 这类写法让调用方自己转，含糊地都收下，
     会出现「前端以为传了 false，库里存的是字符串 "false"」 */

  /* enabled 是「这个项目还在不在监控里」（FR-01 的停用）。
     置 0 后调度器不再为它注册任务，热力图也不列它；
     任务、里程碑、历史快照都原样保留，重新启用后照常继续 */
  if (body.enabled !== undefined) {
    const enabled = body.enabled
    if (enabled !== 0 && enabled !== 1) {
      badRequest(res, 'enabled 只能是 0 或 1', 'enabled')
      return
    }
    patch.enabled = enabled
  }

  if (body.auto_review_enabled !== undefined) {
    const enabled = body.auto_review_enabled
    if (enabled !== 0 && enabled !== 1) {
      badRequest(res, 'auto_review_enabled 只能是 0 或 1', 'auto_review_enabled')
      return
    }
    patch.auto_review_enabled = enabled
  }

  if (body.cron_expression !== undefined) {
    const expression = toRequiredText(body.cron_expression)
    if (!expression) {
      badRequest(res, 'cron_expression 不能为空', 'cron_expression')
      return
    }
    /* 语法错在保存时就拦下：调度器那边是「跳过注册、只打日志」，
       而设置页的保存按钮会让用户以为配置已经生效 */
    if (!cron.validate(expression)) {
      badRequest(res, 'cron_expression 不是合法的 cron 表达式', 'cron_expression')
      return
    }
    patch.cron_expression = expression
  }

  /* 错过补跑开关（FR-05）。只影响下次启动时的补跑判断，不需要重载调度器；
     调度器每次启动都从库里读最新值 */
  if (body.catch_up_enabled !== undefined) {
    const enabled = body.catch_up_enabled
    if (enabled !== 0 && enabled !== 1) {
      badRequest(res, 'catch_up_enabled 只能是 0 或 1', 'catch_up_enabled')
      return
    }
    patch.catch_up_enabled = enabled
  }

  /* 提醒阈值。改这几个不吃调度器重载：规则提醒是请求时实时算的
     （server/src/routes/reminders.ts），没有注册进去的定时器要换 */
  if (body.milestone_reminder_days !== undefined) {
    if (!isPositiveInteger(body.milestone_reminder_days)) {
      badRequest(res, 'milestone_reminder_days 必须是正整数', 'milestone_reminder_days')
      return
    }
    patch.milestone_reminder_days = body.milestone_reminder_days
  }

  if (body.task_stale_days !== undefined) {
    if (!isPositiveInteger(body.task_stale_days)) {
      badRequest(res, 'task_stale_days 必须是正整数', 'task_stale_days')
      return
    }
    patch.task_stale_days = body.task_stale_days
  }

  if (body.review_failed_reminder_enabled !== undefined) {
    const enabled = body.review_failed_reminder_enabled
    if (enabled !== 0 && enabled !== 1) {
      badRequest(
        res,
        'review_failed_reminder_enabled 只能是 0 或 1',
        'review_failed_reminder_enabled',
      )
      return
    }
    patch.review_failed_reminder_enabled = enabled
  }

  /* 提醒规则单项开关。和上面的采集失败开关同一套校验；关掉后
     下一次同步不再生成该规则的风险，已有的 pending 行会被自动关闭 */
  for (const column of REMINDER_SWITCH_COLUMNS) {
    const value = body[column]
    if (value === undefined) continue
    if (value !== 0 && value !== 1) {
      badRequest(res, `${column} 只能是 0 或 1`, column)
      return
    }
    patch[column] = value
  }

  /* 历史保留天数（2026-12-08）。0 表示永久保留、不自动清理；
     其余为正整数，上限 3650。清理任务每天读一次这个值，
     改完不用重载任何定时器 */
  if (body.retention_days !== undefined) {
    if (!isRetentionDays(body.retention_days)) {
      badRequest(
        res,
        `retention_days 必须是 0 到 ${MAX_RETENTION_DAYS} 之间的整数`,
        'retention_days',
      )
      return
    }
    patch.retention_days = body.retention_days
  }

  /* AI 数据范围。目前只落库，不参与 Evidence Pack 组装：
     等 FR-10 真正接入时再在 pack 里按这几列裁剪发送内容 */
  if (body.ai_api_mode !== undefined) {
    const mode = body.ai_api_mode
    if (typeof mode !== 'string' || !(AI_API_MODES as readonly string[]).includes(mode)) {
      badRequest(res, `ai_api_mode 只支持 ${AI_API_MODES.join(' / ')}`, 'ai_api_mode')
      return
    }
    patch.ai_api_mode = mode
  }

  for (const column of DATA_SCOPE_COLUMNS) {
    const value = body[column]
    if (value === undefined) continue
    if (value !== 0 && value !== 1) {
      badRequest(res, `${column} 只能是 0 或 1`, column)
      return
    }
    patch[column] = value
  }

  const columns = Object.keys(patch)
  if (columns.length === 0) {
    res.json(existing)
    return
  }

  /* patch 的键都是上面硬编码的列名，拼进 SQL 是安全的。
     updated_at 必须显式写：DEFAULT (datetime('now')) 只在 INSERT 时生效 */
  const assignments = [
    ...columns.map((column) => `${column} = @${column}`),
    "updated_at = datetime('now')",
  ].join(', ')

  let updated: Project
  try {
    db.prepare(`UPDATE projects SET ${assignments} WHERE id = @id`).run({
      ...patch,
      id,
    })
    updated = selectById.get(id) as Project
  } catch (err) {
    if (isUniqueViolation(err)) {
      badRequest(res, '重复路径：该仓库路径已被其他项目使用', 'repo_path')
      return
    }
    console.error('PUT /api/projects/:id failed:', err)
    res.status(500).json({ error: '更新项目失败' })
    return
  }

  /* 定时配置或仓库路径变了才重载。重载会先停掉所有旧任务再按库里的
     最新配置注册：只改名字却重启一遍定时器，会在日志里留下一次毫无意义
     的注册记录，也平白多一次「旧任务刚停、新任务还没注册」的窗口 */
  const scheduleChanged = SCHEDULE_COLUMNS.some(
    (column) => patch[column] !== undefined && patch[column] !== existing[column],
  )

  if (scheduleChanged) {
    /* 重载失败不能把这次已落库的更新报成 500：配置已经写进去了，
       回 500 会让前端提示「保存失败」，但刷新后又看到新值 */
    try {
      /* catchUp: false —— 重载只是为了换 cron / 时区 / 开关，
         不是启动，不能因为保存一次设置就补跑一次审查 */
      initScheduler({ catchUp: false })
      console.log(
        `[Projects] 项目 ${id}（${updated.name}）定时配置已更新：` +
          `enabled=${updated.enabled}, ` +
          `auto_review_enabled=${updated.auto_review_enabled}, ` +
          `cron_expression=${updated.cron_expression ?? 'NULL'}, ` +
          `timezone=${updated.timezone}, ` +
          `repo_path=${updated.repo_path}，调度器已重载`,
      )
    } catch (err) {
      console.error('[Projects] 调度器重载失败，重启后端后配置才会生效:', err)
    }
  }

  res.json(updated)
})

/* DELETE /api/projects/:id

   删除项目行，关联数据由外键级联带走：里程碑、任务、快照、报告、纠错、
   提醒，以及已废弃但仍有外键的 project_integrations。不再手写一串
   DELETE——顺序写错一次就会留下孤儿行，或者因为外键挡住而删一半。

   定时任务在删除成功之后才摘：反过来先摘的话，删除失败会让项目
   既留在库里、又不再被定时审查，界面上却看不到任何异样。
   即使真有一轮定时在删除后触发，runReview 也会因项目不存在返回 null，
   调度器只记一行日志（jobs/scheduler.ts 已兜住）。 */
router.delete('/:id', (req, res) => {
  const id = parseId(req.params.id)
  const project = id === null ? undefined : (selectById.get(id) as Project | undefined)

  if (!project) {
    res.status(404).json({ error: '项目不存在' })
    return
  }

  /* 一轮定时审查正在跑时拒绝删除：采集和落快照在 await 前后是两段，
     中间删掉项目会让那次 runReview 撞上外键，落一条刺眼的 500 日志。
     409 和手动审查撞上定时任务时是同一个口径：请稍后再试 */
  if (isProjectReviewing(project.id)) {
    res.status(409).json({ error: '该项目正在审查中，请稍后再试' })
    return
  }

  try {
    deleteById.run(project.id)
  } catch (err) {
    console.error('DELETE /api/projects/:id failed:', err)
    res.status(500).json({ error: '删除项目失败' })
    return
  }

  /* 没注册过定时任务也是正常的（没开定时、或 enabled = 0），
     只把结果写进日志，不回给前端 */
  const hadTask = removeScheduledProject(project.id)
  console.log(
    `[Projects] 项目 ${project.id}（${project.name}）已删除` + (hadTask ? '，定时任务已移除' : ''),
  )

  res.json({ ok: true })
})

/* 最新快照里的未提交变更数：工作区 + 暂存区的变更（changed_files）
   加上未跟踪文件（untracked_count）。界面上的「未提交的更改」两者都算，
   只数 changed_files 会把新建但没 add 的文件漏掉。

   最近一条快照是失败的、或者还没审查过时返回 null，不回 0：
   0 是在陈述「工作区是干净的」，而那一刻根本没读到数据（同 trends.ts
   不拿一串 0 冒充「最近没有提交」） */
function uncommittedCount(projectId: number): number | null {
  const snapshot = getLatestSnapshot(projectId)
  if (!snapshot || snapshot.status !== 'success') return null

  const parsed = toSnapshotResponse(snapshot)
  return (parsed.changed_files?.length ?? 0) + (parsed.untracked_count ?? 0)
}

/* GET /api/projects/:projectId/git-dashboard
   详情页「Git 状态」Tab 的聚合数据：分支列表、未提交 / 未推送 / 未拉取、
   最近 10 条提交。

   分支和提交是请求时现采的（仓库只读，铁律 5），不读快照：
   快照只在审查时落，两次审查之间仓库可能已经动了很多。
   未提交变更数反过来只读最新快照——它要跑 git status 才能现算，
   而审查时已经采过一次，再跑一遍既慢又可能和快照对不上。

   仓库读不了时回 500，不拿空数组和 0 冒充一份看起来正常的仓库状态 */
router.get('/:projectId/git-dashboard', async (req, res) => {
  const project = requireProject(res, parseId(req.params.projectId))
  if (!project) return

  try {
    const dashboard = await getGitDashboardData(project.repo_path)

    if (!dashboard.ok) {
      console.error(
        `GET /api/projects/${project.id}/git-dashboard failed:`,
        dashboard.error ?? '未知错误',
      )
      res.status(500).json({ error: '读取仓库信息失败' })
      return
    }

    res.json({
      branches: dashboard.branches,
      status: {
        uncommitted: uncommittedCount(project.id),
        unpushed: dashboard.unpushed,
        unpulled: dashboard.unpulled,
      },
      recent_activities: dashboard.activities,
    })
  } catch (err) {
    console.error('GET /api/projects/:projectId/git-dashboard failed:', err)
    res.status(500).json({ error: '读取仓库信息失败' })
  }
})

export default router
