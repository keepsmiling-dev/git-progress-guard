import { evaluateProject } from '../agent/evaluate'
import { db } from '../db'
import { collectSnapshot } from '../git/collector'
import {
  toSnapshotResponse,
  type SnapshotResponse,
  type SnapshotRow,
} from './response'

/* 审查的公共执行入口：手动审查接口和定时任务都从这里走。

   采集 + 落快照原先写在 routes/reviews.ts 里。M2 加定时任务后，
   调度器也要做同一件事——复制一份的话，「采集失败也落一条快照、
   不覆盖上次成功快照」这条规则就有了两个实现，改一处漏一处，
   快照历史会悄悄分叉。所以抽到这里，路由和调度器都往下依赖。
   放 utils/ 而不是 routes/：它不导出 router，也不对应某个资源
   （和 utils/http.ts 同一类东西，见 docs/决策记录.md 2026-10-16）。 */

/* manual 来自手动审查接口，scheduled 来自调度器。
   目前只用于日志和返回值；reviews.trigger_type 要等 M2 审查记录
   真正开始写 reviews 表时才落库——那时的取值就沿用这两个 */
export type ReviewTrigger = 'manual' | 'scheduled'

const selectProjectForReview = db.prepare(
  'SELECT id, repo_path FROM projects WHERE id = ?'
)

/* 一条 INSERT 新增一条，不做任何「先删旧的」或 UPSERT：
   每次审查都要留下独立快照，改写成 upsert 就等于把历史抹了。
   采集失败时除 error_message 外全是 null——失败快照只交代失败，
   不夹带上一次的残留数据，否则界面上分不清哪份是这次的结果 */
const insertSnapshot = db.prepare(`
  INSERT INTO snapshots (
    project_id, status, branch, head, recent_commits,
    changed_files, untracked_count, error_message
  )
  VALUES (
    @projectId, @status, @branch, @head, @recentCommits,
    @changedFiles, @untrackedCount, @errorMessage
  )
`)

/* 回读刚插入的那一行，而不是把入参拼一份返回：
   id 和 created_at 由数据库生成（默认 datetime('now')），
   自己拼的话这两个字段要么缺、要么和服务端时钟对不上 */
const selectSnapshotById = db.prepare('SELECT * FROM snapshots WHERE id = ?')

/* JSON 列入参可能是 null。不能直接 JSON.stringify：
   JSON.stringify(null) 得到字符串 "null"，落库后是个有值的字符串，
   和「这列没数据」差得很远——快照表的这几列本来就用 NULL 表示没有 */
function toJsonColumn(value: string[] | null): string | null {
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
    | { id: number; repo_path: string }
    | undefined

  if (!project) return null

  const result = await collectSnapshot(project.repo_path)

  const info = insertSnapshot.run({
    projectId: project.id,
    status: result.status,
    branch: result.branch,
    head: result.head,
    recentCommits: toJsonColumn(result.recentCommits),
    changedFiles: toJsonColumn(result.changedFiles),
    untrackedCount: result.untrackedCount,
    errorMessage: result.errorMessage,
  })

  const snapshot = selectSnapshotById.get(
    Number(info.lastInsertRowid)
  ) as SnapshotRow

  /* 定时任务没有接口响应可看，这行日志是它唯一的执行痕迹。
     采集失败也走到这里，status 会如实写成 failed */
  console.log(
    `[Review] 项目 ${project.id} ${triggerType} 审查完成：快照 ${snapshot.id}（${snapshot.status}）`
  )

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
