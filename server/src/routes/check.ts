import { Router } from 'express'
import { existsSync } from 'node:fs'
import { runGit } from '../git/collector'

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

export interface CheckResult {
  pathAccessible: boolean
  isGitRepo: boolean
  branchExists: boolean
  errors: string[]
}

const router = Router()

/* 标记「这个分支名前面不能有 -」：git 自己就不允许分支名以 - 开头
   （check-ref-format 会拒），这里挡一道是因为下面要把 branch 原样
   拼进命令行参数。不挡的话 branch = "--help" 会被 git 当成选项，
   检查的对象就从「分支」变成了「git 的某个开关」，
   结果是个恒真的检查——这种检查比没有更坏，它会给用户一个假的安全感 */
function isBranchName(value: string): boolean {
  return !value.startsWith('-')
}

// POST /api/projects/check
router.post('/check', async (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>

  /* 缺字段回 400 而不是「三个 false + 一句错误」：那不是检查没通过，
     是请求本身不成立，和 projects.ts 的必填校验同一套处理 */
  const repoPath = typeof body.repoPath === 'string' ? body.repoPath.trim() : ''
  if (!repoPath) {
    res.status(400).json({ error: 'repoPath 为必填项', field: 'repoPath' })
    return
  }

  const branch = typeof body.branch === 'string' ? body.branch.trim() : ''
  if (!branch) {
    res.status(400).json({ error: 'branch 为必填项', field: 'branch' })
    return
  }
  if (!isBranchName(branch)) {
    res.status(400).json({ error: 'branch 不是合法的分支名', field: 'branch' })
    return
  }

  const result: CheckResult = {
    pathAccessible: false,
    isGitRepo: false,
    branchExists: false,
    errors: [],
  }

  /* existsSync：路径存在就算通过，不管它是目录还是文件。
     是文件的情况不用在这里区分——下一步 is-inside-work-tree 会失败，
     报出来的原因比「这不是目录」更贴切（用户多半是路径拼错了，
     而不是真拿一个文件当仓库填） */
  result.pathAccessible = existsSync(repoPath)
  if (!result.pathAccessible) {
    /* 路径都不在，后面两条 git 命令必然是同一个结果，
       不跑——省两次 spawn，也省掉两行重复的 "cannot change to" */
    result.errors.push(`路径不存在或无法访问：${repoPath}`)
    res.json(result)
    return
  }

  try {
    /* --is-inside-work-tree 而不是别的探针：它对裸仓库回 "false"（退出码 0），
       正好把「能跑 git」和「这是个工作区」区分开；
       而一个刚 init、还没有提交的仓库它照样成功——
       拿 rev-parse HEAD 当探针的话，空仓库会被误判成「不是仓库」 */
    const workTree = await runGit(
      { subcommand: 'rev-parse', args: ['--is-inside-work-tree'] },
      repoPath,
    )
    result.isGitRepo = workTree.ok && workTree.stdout.trim() === 'true'
    if (!result.isGitRepo) {
      /* 裸仓库走的是这条路：命令成功但输出 "false"，没有 error 可报，
         补一句自己的说明。不补的话 errors 是空的，
         前端拿着三个 false 和零条错误没东西可显示 */
      result.errors.push(workTree.error ?? `不是 Git 工作区：${repoPath}`)
      /* 不是仓库就不用查分支了：那条命令只会再报一次
         "not a git repository"，同一件事在 errors 里出现两遍，
         用户会以为有两个问题 */
      res.json(result)
      return
    }

    const ref = await runGit(
      { subcommand: 'rev-parse', args: ['--verify', branch] },
      repoPath,
    )
    result.branchExists = ref.ok
    if (!result.branchExists) {
      /* git 自己那句是 "fatal: Needed a single revision"，
         分支名在上一行、病因说得比结果远，不如直接报分支名 */
      result.errors.push(`分支不存在：${branch}`)
    }

    res.json(result)
  } catch (err) {
    /* runGit 本身不抛（失败都走返回值），走这里的是 spawn 同步抛出的极端情况
       （比如参数里混进了 NUL 字节）。不 catch 的话 async 处理函数里的
       拒绝 Express 4 接不住，请求会挂在那儿既不回包也不报错 */
    console.error('POST /api/projects/check failed:', err)
    res.status(500).json({ error: '检查仓库失败' })
  }
})

export default router



