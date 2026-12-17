import { Router } from 'express'
import { checkRepo, isBranchName } from '../git/repoCheck'
import { badRequest, toRequiredText } from '../utils/http'
import { normalizeLocalRepoPath } from '../utils/repoPath'

/* 连接检查：保存项目之前先回答「这个路径 + 这个分支能不能用」。
   和 review 的区别是它什么都不落库——检查失败不该在快照表里留痕，
   用户还没决定要不要存这个项目。

   为什么拆成三个布尔值而不是一个 ok：
   用户填错的地方不一样，改法也不一样。路径写错了要重新选目录，
   选对了但不是仓库要 git init，分支名打错了只要改输入框。
   合成一个 false 的话，界面只能说「不可用」，用户得自己猜是哪一步。

   返回体是 camelCase，和第八节「响应体一律 snake_case」不一致，
   这一条是有意的：那条规则的理由是「数据库的行读出来直接发，
   中间不隔一层翻译」，而这份返回体不是任何一张表的行，
   它和请求体的字段一一对应（repoPath / branch 进，pathAccessible 出），
   跟着请求体走反而少一层对不上的地方。 */

export type { CheckResult } from '../git/repoCheck'

const router = Router()

// POST /api/projects/check
router.post('/check', async (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>

  /* 缺字段回 400 而不是「三个 false + 一句错误」：那不是检查没通过，
     是请求本身不成立，和 projects.ts 的必填校验同一套处理 */
  const repoPath = toRequiredText(body.repoPath)
  if (!repoPath) {
    badRequest(res, 'repoPath 为必填项', 'repoPath')
    return
  }

  /* 路径检查与创建 / 编辑共用同一套规范化：斜杠、尾部斜杠不同视为同一路径。
     语法上就不是绝对路径（C:foo、相对路径）属于请求不成立，直接 400；
     路径存在性与 Git 仓库校验仍交给 checkRepo，用 200 + 各项布尔值回给前端 */
  const normalized = normalizeLocalRepoPath(repoPath)
  if (!normalized.ok) {
    badRequest(res, `路径无效：${normalized.error}`, 'repoPath')
    return
  }

  const branch = toRequiredText(body.branch)
  if (!branch) {
    badRequest(res, 'branch 为必填项', 'branch')
    return
  }
  if (!isBranchName(branch)) {
    badRequest(res, 'branch 不是合法的分支名', 'branch')
    return
  }

  try {
    res.json(await checkRepo(normalized.path, branch))
  } catch (err) {
    /* runGit 本身不抛（失败都走返回值），走这里的是 spawn 同步抛出的极端情况
       （比如参数里混进了 NUL 字节）。不 catch 的话 async 处理函数里的
       拒绝 Express 4 接不住，请求会挂在那儿既不回包也不报错 */
    console.error('POST /api/projects/check failed:', err)
    res.status(500).json({ error: '检查仓库失败' })
  }
})

export default router
