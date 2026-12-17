import { existsSync } from 'node:fs'
import { listLocalBranches, runGit } from './collector'

/* 本地仓库连接检查：回答「这个路径 + 这个分支能不能用」。
   原先写在 routes/check.ts 里；修改项目路径（PUT /api/projects/:id）
   也要做同一套检查，抽到这里让两处共用，避免一边改了另一边没跟上。

   三个布尔值而不是一个 ok：用户填错的地方不一样，改法也不一样。
   路径写错了要重新选目录，选对了但不是仓库要 git init，
   分支名打错了只要改输入框。合成一个 false 的话，界面只能说「不可用」，
   用户得自己猜是哪一步。 */
export interface CheckResult {
  /* 规范化后的本地仓库路径（path.resolve 的结果），供调用方落库 / 回显，
     保证前端输入的正斜杠、尾部斜杠最终都收口成同一种写法 */
  normalizedPath: string
  pathAccessible: boolean
  isGitRepo: boolean
  branchExists: boolean
  errors: string[]
  /* 仓库里真实存在的本地分支（refs/heads/），供添加项目页下拉选择。
     路径不可访问 / 不是仓库 / 读取失败时是空数组——调用方不能把它当成
     「仓库没有分支」，页面会同时拿到 pathAccessible / isGitRepo 区分原因 */
  branches: string[]
  /* 当前 HEAD 指向的分支；detached HEAD 或空仓库拿不到时为 null */
  currentBranch: string | null
}

/* 标记「这个分支名前面不能有 -」：git 自己就不允许分支名以 - 开头
   （check-ref-format 会拒），这里挡一道是因为下面要把 branch 原样
   拼进命令行参数。不挡的话 branch = "--help" 会被 git 当成选项，
   检查的对象就从「分支」变成了「git 的某个开关」，
   结果是个恒真的检查——这种检查比没有更坏，它会给用户一个假的安全感 */
export function isBranchName(value: string): boolean {
  return !value.startsWith('-')
}

export async function checkRepo(repoPath: string, branch: string): Promise<CheckResult> {
  const result: CheckResult = {
    normalizedPath: repoPath,
    pathAccessible: false,
    isGitRepo: false,
    branchExists: false,
    errors: [],
    branches: [],
    currentBranch: null,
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
    return result
  }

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
    return result
  }

  /* 列出真实本地分支（只读 for-each-ref / symbolic-ref，不 checkout）。
     即使下面要查的分支不存在，这里也照常返回列表，页面才能让用户改选 */
  const branchList = await listLocalBranches(repoPath)
  if (branchList.ok) {
    result.branches = branchList.branches
    result.currentBranch = branchList.currentBranch
  }

  /* 分支名不合法时不能交给 git：它会被当成命令行选项 */
  if (!isBranchName(branch)) {
    result.errors.push('branch 不是合法的分支名')
    return result
  }

  const ref = await runGit({ subcommand: 'rev-parse', args: ['--verify', branch] }, repoPath)
  result.branchExists = ref.ok
  if (!result.branchExists) {
    /* git 自己那句是 "fatal: Needed a single revision"，
       分支名在上一行、病因说得比结果远，不如直接报分支名 */
    result.errors.push(`分支不存在：${branch}`)
  }

  return result
}
