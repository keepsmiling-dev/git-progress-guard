import { evaluateProject, type EvaluateProjectResult } from '../agent/evaluate'
import { db } from '../db'
import { getProvider } from '../external/providers/factory'
import {
  isPlatform,
  type ExternalSnapshotData,
} from '../external/types'
import { collectSnapshot, type ChangedFileStat } from '../git/collector'
import { decryptToken } from './crypto'
import {
  toSnapshotResponse,
  type SnapshotResponse,
  type SnapshotRow,
} from './response'
import { syncReminders } from './reminders'
import { getLatestSnapshot } from './snapshots'
import { calcCompletionRate } from './stats'

/* 审查的公共执行入口：手动审查接口和定时任务都从这里走。

   采集 + 落快照原先写在 routes/reviews.ts 里。M2 加定时任务后，
   调度器也要做同一件事——复制一份的话，「采集失败也落一条快照、
   不覆盖上次成功快照」这条规则就有了两个实现，改一处漏一处，
   快照历史会悄悄分叉。所以抽到这里，路由和调度器都往下依赖。
   放 utils/ 而不是 routes/：它不导出 router，也不对应某个资源
   （和 utils/http.ts 同一类东西，见 docs/决策记录.md 2026-10-16）。 */

/* manual 来自手动审查接口，scheduled 来自调度器，
   feedback 来自用户对某份报告提交反馈后的重评。
   三个值原样落 reviews.trigger_type，报告页据此区分副标题和标签 */
export type ReviewTrigger = 'manual' | 'scheduled' | 'feedback'

/* branch 和三个外部绑定列都要取：本地审查只用 repo_path，
   外部审查要知道去哪个平台、哪个仓库拉 PR，以及观察分支 */
interface ReviewProjectRow {
  id: number
  repo_path: string
  branch: string | null
  external_platform: string | null
  repo_owner: string | null
  repo_name: string | null
}

const selectProjectForReview = db.prepare(
  'SELECT id, repo_path, branch, external_platform, repo_owner, repo_name ' +
    'FROM projects WHERE id = ?'
)

/* 外部平台的授权是账号级的（platform_credentials），和 check-remote 同一份。
   只在这里 SELECT 密文列，且只交给 decryptToken——密文不出后端（铁律 8） */
const selectCredentialToken = db.prepare(
  'SELECT access_token_encrypted FROM platform_credentials WHERE platform = ?'
)

interface CredentialTokenRow {
  access_token_encrypted: string
}

/* 一次审查拉多少个 PR。10 个足够覆盖「最近在做什么」，
   又不会让快照 JSON 和 Evidence Pack 无限膨胀 */
const EXTERNAL_PR_LIMIT = 10

/* 外部平台的一次「采集」：没有本地命令可跑，只请求平台 API。
   成功和失败都折成和 GitSnapshotResult 同形的一份事实，
   后面的落库、提醒同步、AI 评估走同一条路——两条采集路径各写一套落库逻辑，
   「失败也落快照、不覆盖上次成功」这条规则很快就会只在一个分支里成立 */
interface ExternalCollection {
  status: 'success' | 'failed'
  branch: string | null
  externalData: string | null
  errorMessage: string | null
}

function failedExternal(reason: string): ExternalCollection {
  return {
    status: 'failed',
    branch: null,
    externalData: null,
    errorMessage: reason,
  }
}

async function collectExternalSnapshot(
  project: ReviewProjectRow
): Promise<ExternalCollection> {
  const platform = project.external_platform
  if (platform === null || !isPlatform(platform)) {
    return failedExternal(`不支持的外部平台：${platform ?? '（未设置）'}`)
  }

  const owner = project.repo_owner?.trim() ?? ''
  const repo = project.repo_name?.trim() ?? ''
  if (!owner || !repo) {
    return failedExternal('外部仓库绑定信息不完整，请重新添加项目')
  }

  const credential = selectCredentialToken.get(platform) as
    | CredentialTokenRow
    | undefined
  if (!credential) {
    return failedExternal(`尚未配置 ${platform} 授权，请先在设置页添加`)
  }

  let accessToken: string
  try {
    accessToken = decryptToken(credential.access_token_encrypted)
  } catch (err) {
    /* 原因只写日志：错误信息里可能带密文片段（同 routes/projects.ts） */
    console.error(
      '[Review] 解密外部平台凭据失败:',
      err instanceof Error ? err.message : err
    )
    return failedExternal('读取授权凭据失败，请重新保存授权')
  }

  try {
    const provider = getProvider(platform, accessToken)
    const prs = await provider.fetchPullRequests(
      owner,
      repo,
      EXTERNAL_PR_LIMIT
    )

    /* 落库时去掉逐条的 source：平台、仓库坐标和 fetched_at 在外层统一给一次，
       逐条重复既占空间，又可能因为逐条时间不同而自相矛盾 */
    const data: ExternalSnapshotData = {
      platform,
      repo: `${owner}/${repo}`,
      fetched_at: new Date().toISOString(),
      pull_requests: prs.map(({ source: _source, ...rest }) => rest),
    }

    return {
      status: 'success',
      /* 外部项目没有本地 HEAD；观察分支仍然有意义（用户在看哪个分支的 PR，
         准确说是哪个仓库），用项目配置的 branch 而不是冒一个默认分支名 */
      branch: project.branch,
      externalData: JSON.stringify(data),
      errorMessage: null,
    }
  } catch (err) {
    /* 平台请求失败（Token 失效、限流、网络、响应格式不对）：
       落 failed 快照，保留原因。调用方照样往下走——提醒同步和 AI 评估
       都要能看到「这次没采到」 */
    return failedExternal(
      err instanceof Error && err.message
        ? err.message
        : '拉取外部平台数据失败'
    )
  }
}

/* 一条 INSERT 新增一条，不做任何「先删旧的」或 UPSERT：
   每次审查都要留下独立快照，改写成 upsert 就等于把历史抹了。
   采集失败时除 error_message 外全是 null——失败快照只交代失败，
   不夹带上一次的残留数据，否则界面上分不清哪份是这次的结果。

   completion_rate 在写入时就地算好（见下面 runReview）。存进快照而不是让
   Evidence Pack 事后按任务反推：反推要还原「那一刻」的权重与完成状态，
   而 completed_at 在完成后被撤回时会清空、取消与否也只有当前值，
   反推出来的数会悄悄偏开。落库这一刻算，和快照里的 branch / head
   是同一时刻的同一份事实 */
const insertSnapshot = db.prepare(`
  INSERT INTO snapshots (
    project_id, status, branch, head, recent_commits,
    changed_files, changed_files_stats, untracked_count, error_message,
    completion_rate, external_data
  )
  VALUES (
    @projectId, @status, @branch, @head, @recentCommits,
    @changedFiles, @changedFilesStats, @untrackedCount, @errorMessage,
    @completionRate, @externalData
  )
`)

/* 回读刚插入的那一行，而不是把入参拼一份返回：
   id 和 created_at 由数据库生成（默认 datetime('now')），
   自己拼的话这两个字段要么缺、要么和服务端时钟对不上 */
const selectSnapshotById = db.prepare('SELECT * FROM snapshots WHERE id = ?')

/* JSON 列入参可能是 null。不能直接 JSON.stringify：
   JSON.stringify(null) 得到字符串 "null"，落库后是个有值的字符串，
   和「这列没数据」差得很远——快照表的这几列本来就用 NULL 表示没有 */
function toJsonColumn(
  value: string[] | ChangedFileStat[] | null
): string | null {
  return value === null ? null : JSON.stringify(value)
}

/* 审查一个项目：采集 Git 快照并落库，返回这条快照的对外形状。

   项目不存在返回 null，不抛异常——调用方（手动接口）要回 404，
   而外键约束抛出来会变成 500，看着像服务端故障，实际只是 id 传错了。
   采集失败不抛异常（collectSnapshot 的约定），仍然落一条 failed 快照。 */
export async function runReview(
  projectId: number,
  triggerType: ReviewTrigger
): Promise<SnapshotResponse | null> {
  const project = selectProjectForReview.get(projectId) as
    | ReviewProjectRow
    | undefined

  if (!project) return null

  /* 判断接入方式只看 external_platform（CLAUDE.md 第五节）：
     外部项目没有本地仓库可读，collectSnapshot 拿 repo_path 去跑 git
     只会得到一条 failed 快照 */
  const isExternal = project.external_platform !== null

  /* 两条采集路径产出同一张快照的字段，落库、提醒同步、AI 评估
     在下面合流。外部项目没有 HEAD / 提交 / 工作区，这些列一律 NULL */
  let snapshotValues: {
    status: 'success' | 'failed'
    branch: string | null
    head: string | null
    recentCommits: string | null
    changedFiles: string | null
    changedFilesStats: string | null
    untrackedCount: number | null
    errorMessage: string | null
    externalData: string | null
  }

  if (isExternal) {
    const external = await collectExternalSnapshot(project)
    snapshotValues = {
      status: external.status,
      branch: external.branch,
      head: null,
      recentCommits: null,
      changedFiles: null,
      changedFilesStats: null,
      untrackedCount: null,
      errorMessage: external.errorMessage,
      externalData: external.externalData,
    }
  } else {
    const result = await collectSnapshot(project.repo_path)
    snapshotValues = {
      status: result.status,
      branch: result.branch,
      head: result.head,
      recentCommits: toJsonColumn(result.recentCommits),
      changedFiles: toJsonColumn(result.changedFiles),
      changedFilesStats: toJsonColumn(result.changedFilesStats),
      untrackedCount: result.untrackedCount,
      errorMessage: result.errorMessage,
      externalData: null,
    }
  }

  /* 失败快照不写完成率：快照差异只比成功快照，失败快照永远当不了
     下一轮 previous 的起点，写一个没人读的数只是给这张表添噪声 */
  const completionRate =
    snapshotValues.status === 'success' ? calcCompletionRate(project.id) : null

  const info = insertSnapshot.run({
    projectId: project.id,
    ...snapshotValues,
    completionRate,
  })

  const snapshot = selectSnapshotById.get(
    Number(info.lastInsertRowid)
  ) as SnapshotRow

  /* 定时任务没有接口响应可看，这行日志是它唯一的执行痕迹。
     采集失败也走到这里，status 会如实写成 failed */
  console.log(
    `[Review] 项目 ${project.id} ${triggerType} 审查完成：快照 ${snapshot.id}（${snapshot.status}）`
  )

  /* 快照落库后先同步提醒，再调 AI 评估：
     - 采集失败也要同步——git_collection_failed 这条提醒就是读刚落的
       failed 快照产生的；
     - Evidence Pack 的 system_reminders 现在读 reminders 表（不再现算），
       所以同步必须排在评估之前，否则模型看到的是上一轮的提醒。

     同步失败不往外抛：它不该把一次已经成功的采集/落库报成失败，
     调用方（手动接口和调度器）也不该因此触发补跑。 */
  try {
    syncReminders(project.id)
  } catch (err) {
    console.error(`[Review] 项目 ${project.id} 的提醒同步失败:`, err)
  }

  /* 快照落库之后调 AI 评估（规范 4.5：快照先落，AI 结论是附加的）。
     采集失败也照样评估——pack 里的 latest_snapshot 会标成 failed，
     模型据此说「本次无有效 Git 数据」，validate.ts 的规则 3 / 4 就是
     为这种情况准备的（验收场景 5）。

     失败不往外抛：调用方是手动接口和调度器，模型挂了不能把审查报成失败，
     也不能让调度器把这次执行算作「没跑成」而下一轮补跑。
     evaluateProject 自己已经把失败写成一条「评估不可用」的 reviews 记录，
     这里 catch 的只是落库本身出错这类意外 */
  try {
    await evaluateProject(project.id, {
      snapshotId: snapshot.id,
      triggerType,
    })
  } catch (err) {
    console.error(`[Review] 项目 ${project.id} 的 AI 评估未写入:`, err)
  }

  return toSnapshotResponse(snapshot)
}

/* 用户提交反馈后的重新评估：不采新快照，只带着刚写入的纠错重跑一次模型。

   为什么不复用 runReview：runReview 会采集并落一条新快照，而反馈重评
   评的是同一段证据（同一份计划、同一个「本周期」）加上用户解释——
   Git 数据没有变。再采一次快照只会把「本周期」压成几秒钟，
   模型按规则会写成「本周期无更新」，正好盖掉用户想解释的那段停滞。

   永远新增一条 reviews，不改旧行（铁律之外的历史原则）：旧报告保留原样，
   新报告用 parent_review_id 指回被反馈的那一份。

   项目还没有任何快照时返回 null：reviews.snapshot_id 是非空外键，
   没有快照就无处可挂。调用方据此告诉用户「暂无可重新评估的审查」。 */
export async function reevaluateWithFeedback(
  projectId: number,
  parentReviewId: number | null
): Promise<{ snapshotId: number; result: EvaluateProjectResult } | null> {
  const snapshot = getLatestSnapshot(projectId)
  if (snapshot === null) return null

  const result = await evaluateProject(projectId, {
    snapshotId: snapshot.id,
    triggerType: 'feedback',
    parentReviewId,
  })

  console.log(
    `[Review] 项目 ${projectId} 反馈重评完成：review ${result.reviewId}，父报告 ${parentReviewId ?? '—'}`
  )

  return { snapshotId: snapshot.id, result }
}
