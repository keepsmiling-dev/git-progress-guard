import { spawn } from 'node:child_process'
import { parseGitDate } from './commitLine'

/* Git 采集器。读一个本地仓库，返回一批可落库的事实。

   本模块只采集，不碰数据库——快照的落库、审查记录的组装都在调用方。
   拆开是因为采集这条路会失败（路径不在、git 没装、超时），
   而失败也要落成一条快照（snapshots.status = 'failed'），
   把「采集」和「写库」混在一起时，采集失败那条路径很难写对。

   调用方（手动审查接口）的约束：采集失败产生的快照要另存一条，
   不能覆盖上一次成功的快照——「采集失败不覆盖上次成功快照」是
   docs/数据模型.md 里的硬性要求。本模块只把成败如实报出来，
   覆盖与否由调用方决定，所以这里也不做任何「防止覆盖」的处理。

   为什么用 child_process 而不是 simple-git：
   这里要的是每条命令的原始输出行，simple-git 会把 status / log 解析成对象，
   本模块再摊平回字符串，等于加一层翻译——CLAUDE.md 第八节刚说过，
   多一层翻译就多一处对不上的地方。另外这里要分清三类失败
   （路径不是仓库 / git 没装 / 超时），child_process 的退出码和信号最直接；
   simple-git 本来就是 child_process 的封装，用它反而隔了一层看不到信号。
   定了 child_process 之后，simple-git 这个依赖已经从 package.json 移除了。 */

/* 一个变更文件的行数统计。`git diff --numstat` 给的是跟踪文件相对 HEAD
   的增删行数，二进制文件两项都是 '-'，解析时按 0 计（行数这个概念对二进制
   没有意义，0 表示 numstat 没有可计的文本行） */
export interface ChangedFileStat {
  /* 和 changedFiles 里同一口径：相对仓库根的路径；
     重命名 / 复制拼成 "旧 -> 新"（见 parseNumstat） */
  path: string
  insertions: number
  deletions: number
}

/* git采集结果 */
export interface GitSnapshotResult {
  status: 'success' | 'failed'
  branch: string | null
  head: string | null
  recentCommits: string[] | null
  changedFiles: string[] | null
  /* changedFiles 的行数统计，按路径一一对应。
     老快照没有这一列时为 null；采集成功但 numstat 读失败时同样是 null，
     界面据此退回「—」，不拿空数组冒充「没有行数变化」 */
  changedFilesStats: ChangedFileStat[] | null
  untrackedCount: number | null
  errorMessage: string | null
}

/* 详情页「Git 状态」的一次采集结果。和 GitSnapshotResult 分开：
   快照要落库、形状受 docs/数据模型.md 约束；这里是请求时现采现发，
   不落表，字段按界面需要取。混成一个类型会让两边都不好改 */
export interface GitBranchSummary {
  name: string
  /* 当前分支由 symbolic-ref 单独判。detached HEAD 时所有分支都是 false
     ——那时「当前」没有名字，编一个出来反而会误导 */
  is_current: boolean
  /* UTC 文本 'YYYY-MM-DD HH:mm:ss'，和库里其余时间同一口径（铁律 9）。
     空分支没有提交时间，给 null */
  last_commit_time: string | null
}

export interface GitActivitySummary {
  hash: string
  author: string
  /* 同上，UTC 文本；格式解析不了时为 null */
  time: string | null
  message: string
}

export interface GitDashboardResult {
  /* false 表示这个路径读不了（路径不在、不是仓库、git 没装、超时）。
     调用方不能把这份空数据当成「仓库里什么都没有」 */
  ok: boolean
  branches: GitBranchSummary[]
  /* 与上游的差距。没配远程 / 上游分支时 git 会直接失败，
     这里按 0 计（见 getGitDashboardData 里的说明）。
     它区分不了「真的没有差异」和「没有上游可对比」，界面标注要留余地 */
  unpushed: number
  unpulled: number
  activities: GitActivitySummary[]
  error: string | null
}

/* 详情页「Git 状态」的聚合结果里，一条提交的明细（变更记录页用）。
   status 保留 git 的单字母状态码：M / A / D / R / C / T / U …
   不在这里翻成中文或改写成 modified 这类词——展示层要按自己的枚举映射，
   在这里翻一次等于把 git 的原始语义丢掉一层 */
export interface DetailedCommitFile {
  /* 相对仓库根的路径。重命名 / 复制取**新路径**（见 parseNameStatusLog），
     和 changed_files_stats 的路径口径一致 */
  path: string
  status: string
  /* 二进制文件 numstat 是 '-' '-'，按 0 计（和 parseLineCount 同一口径） */
  insertions: number
  deletions: number
}

/* 变更记录页的一条提交。和 GitSnapshotResult.recentCommits 的字符串行分开：
   那边是落库用的原始文本，这里是把 --name-status / --numstat 合并后的结构 */
export interface DetailedCommit {
  hash: string
  author: string
  /* 提交时刻，UTC 文本 'YYYY-MM-DD HH:mm:ss'（铁律 9）。
     格式解析不了时为 null，不编一个空字符串冒充时间 */
  date: string | null
  message: string
  files: DetailedCommitFile[]
}

/* 和 GitDashboardResult 同一套成败口径：仓库读不了要能报出来，
   调用方不能把空数组当成「这个仓库没有提交」 */
export interface DetailedCommitLogResult {
  ok: boolean
  commits: DetailedCommit[]
  error: string | null
}

/* 单条命令的超时 */
const COMMAND_TIMEOUT_MS = 10_000

/* 最近提交取多少条。和需求文档里 evidence 那一档对齐：
   够看出「最近在动什么」，又不至于让快照 JSON 无限膨胀 */
const RECENT_COMMIT_LIMIT = 20

/* 允许的子命令白名单（CLAUDE.md 铁律 5：仓库只读）。
   联合类型，防止添加修改仓库命令 add / commit / push /
   reset / checkout等。
   for-each-ref / rev-list 只读引用和提交图，不碰工作区 */
type ReadOnlySubcommand =
  | 'rev-parse'
  | 'log'
  | 'status'
  | 'ls-files'
  | 'symbolic-ref'
  | 'for-each-ref'
  | 'rev-list'
  /* 只读：numstat 读的是文件行数差异，不碰工作区和索引 */
  | 'diff'

/* 导出给 check.ts 用：那边要跑 rev-parse 但不需要一份采集结果，
   与其把 spawn／超时／utf8 解码那套再抄一遍，不如共用这一个执行器。
   只读的保证跟着 GitCommand 的类型走——subcommand 仍是白名单联合类型，
   调用方传不进 add / commit 这些写命令 */
export interface GitCommand {
  subcommand: ReadOnlySubcommand
  args: string[]
}

/* 要跑的命令，摆成一张表。
   它们的输出和下面的返回字段一一对应，散在函数体里就看不出谁对应谁了。
   toplevel 是唯一一条不直接产出返回字段的：它是后面五条的输入 */
const COMMANDS: Record<
  'toplevel' | 'branch' | 'head' | 'commits' | 'status' | 'untracked' | 'numstat' | 'numstatStaged',
  GitCommand
> = {
  /* 仓库根目录。用户填的路径可能是仓库里的子目录，先归一化到根，
     后面所有命令都基于根跑（见 collectSnapshot 里的说明） */
  toplevel: { subcommand: 'rev-parse', args: ['--show-toplevel'] },
  /* --abbrev-ref 把 HEAD 解析成分支名。detached HEAD 时 git 自己返回 "HEAD"，
     这个字符串是 git 的约定，不另外翻译成「游离状态」——原样透出去，
     上层要在界面上区分时再判断 */
  branch: { subcommand: 'rev-parse', args: ['--abbrev-ref', 'HEAD'] },
  head: { subcommand: 'rev-parse', args: ['HEAD'] },
  /* 一行四段、Tab 分隔：短 hash、作者名、提交时刻、标题。
     解析在 git/commitLine.ts（diffs 和 pack 共用同一份规则）。

     --date=iso：把时间固定成 'YYYY-MM-DD HH:mm:ss +0800' 这种带偏移的文本，
     不受系统 locale 和显示设置影响，解析出来的是绝对时刻。
     %x09 是 Tab：分隔符必须选一个几乎不可能出现在提交标题里的字符，
     '|' / ':' 在标题里很常见，用它们 split 会把一条提交拆成几条。
     %s 放最后，标题里万一有 Tab 也只多出后面的段，不会挤掉前三段。
     参数走 spawn 的数组，所以不写 shell 语法里的引号——引号会原样传给 git */
  commits: {
    subcommand: 'log',
    args: [
      '-n',
      String(RECENT_COMMIT_LIMIT),
      '--date=iso',
      '--pretty=format:%h%x09%an%x09%cd%x09%s',
    ],
  },
  /* -z：NUL 分隔的机器可读格式。
     不用默认的按行格式，是因为它会把非 ASCII 路径转成八进制转义
     ——中文文件名输出成 "\344\270\255\346\226\207"，
     带空格的路径又会被套上双引号。这个项目的中文文件名是常态，
     按行读进来在界面上直接是乱码。-z 输出的路径是原样的 UTF-8，
     不需要我们自己去实现一套反转义的规则 */
  status: { subcommand: 'status', args: ['--porcelain', '-z'] },
  untracked: {
    subcommand: 'ls-files',
    args: ['--others', '--exclude-standard', '-z'],
  },
  /* 行数统计同样用 -z：不加的话非 ASCII 路径会被转成八进制转义，
     和上面 status 的路径对不上，统计就挂不到对应的文件上。
     两条各管一半：numstat 是「暂存区 ↔ 工作区」，numstatStaged 是
     「HEAD ↔ 暂存区」，两者相加才是文件相对上次提交的总变更。
     不带 -M：让 rename 检测跟着 git 配置走，和 status 保持同一口径——
     这里强制打开的话，配置关掉了重命名的仓库会出现
     「status 报删+增、统计却是重命名」的错位 */
  numstat: { subcommand: 'diff', args: ['--numstat', '-z'] },
  numstatStaged: {
    subcommand: 'diff',
    args: ['--cached', '--numstat', '-z'],
  },
}

/* 详情页 Git 状态要的命令。和上面那张快照表分开摆：
   它们不参与落库，改这些命令不会影响任何历史快照的字段 */
const DASHBOARD_COMMANDS: Record<
  'branches' | 'current' | 'unpushed' | 'unpulled' | 'activities',
  GitCommand
> = {
  /* 本地分支，按最近提交时间倒序。
     iso-strict 给 '2026-11-03T11:50:13+08:00'，带偏移的绝对时刻，
     解析在 commitLine.ts 的 parseGitDate（和快照里的提交时间共用一份规则）。
     不用 %(committerdate:relative)：「2 小时前」这类文案会随时间过期，
     存进响应里过几分钟就不准了，相对时间应该由展示层按当前时刻算 */
  branches: {
    subcommand: 'for-each-ref',
    args: [
      '--sort=-committerdate',
      'refs/heads/',
      '--format=%(refname:short)|%(committerdate:iso-strict)',
    ],
  },
  /* 当前分支。不用 rev-parse --abbrev-ref：detached HEAD 时它返回字符串
     "HEAD"，会被当成一个真叫 HEAD 的分支。symbolic-ref 在游离状态直接失败，
     这里正好把「没有当前分支」如实报成 null */
  current: { subcommand: 'symbolic-ref', args: ['--short', 'HEAD'] },
  /* 未推送到上游的本地提交数。@{u} 是「当前分支的上游」的简写，
     没配远程或没设上游时这条命令失败——调用方按 0 计 */
  unpushed: { subcommand: 'rev-list', args: ['--count', '@{u}..HEAD'] },
  /* 上游有、本地还没有的提交数（未拉取） */
  unpulled: { subcommand: 'rev-list', args: ['--count', 'HEAD..@{u}'] },
  /* 最近 10 条提交：短 hash、作者、提交时刻、标题。
     --date=iso 的格式由 parseGitDate 解析；%s 放最后，
     标题里万一有 '|' 只会多出后面的段，不会挤掉前三段 */
  activities: {
    subcommand: 'log',
    args: ['-n', '10', '--date=iso', '--pretty=format:%h|%an|%cd|%s'],
  },
}

/* ---------------- 变更记录（详细提交日志） ---------------- */

/* 变更记录页取多少条提交。和详情页的最近 10 条对齐：
   一屏能读完，又足够看出最近在动什么 */
const DETAILED_COMMIT_LIMIT = 10

/* --pretty 的头部格式。COMMIT_START| 是 NUL 分隔输出里的分节标记；
   hash / 日期格式固定，%an 和 %s 里都可能出现 '|'，所以解析用正则
   从两侧夹住（见 parseDetailedHeader），不按 '|' 硬切 */
const DETAILED_LOG_FORMAT = '--pretty=format:COMMIT_START|%H|%an|%ad|%s'

/* 用户最初给的命令是 --name-status --numstat 一条跑完。实测 git 的
   两种 diff 格式开关同时出现时只会输出其中一种（当前版本输出
   --name-status，--numstat 被吞掉），拿不到行数。所以拆成两条 log：
   一条拿状态码，一条拿增删行数，最后按 hash + 路径合并。
   两条都带 -z：非 ASCII 路径和带空格的路径原样输出，
   不会变成八进制转义或加引号的字符串（同 COMMANDS.status 的说明） */
const DETAILED_COMMANDS: Record<'nameStatus' | 'numstat', GitCommand> = {
  nameStatus: {
    subcommand: 'log',
    args: [
      '-n',
      String(DETAILED_COMMIT_LIMIT),
      '--date=iso',
      DETAILED_LOG_FORMAT,
      '--name-status',
      '-z',
    ],
  },
  /* 不强制 -M：rename 检测跟着 git 配置走，和 status / numstat 保持同一口径 */
  numstat: {
    subcommand: 'log',
    args: [
      '-n',
      String(DETAILED_COMMIT_LIMIT),
      '--date=iso',
      DETAILED_LOG_FORMAT,
      '--numstat',
      '-z',
    ],
  },
}

export interface CommandOutcome {
  ok: boolean
  stdout: string
  error: string | null
}

/* stderr 可能是多行（比如 rev-parse 解析不到 HEAD 时会附一段用法提示），
   只取第一行——第一行是 fatal: 那句真正的病因，后面的提示对用户没用 */
function firstLine(text: string): string {
  return text.trim().split('\n')[0]?.trim() ?? ''
}

// 运行git命令
export function runGit(
  command: GitCommand,
  repoPath: string,
  extraArgs: string[] = [],
): Promise<CommandOutcome> {
  return new Promise((resolve) => {
    /* 参数走数组、shell: false：仓库路径是用户填的，中间可能带空格。
       拼成字符串交给 shell 的话，带空格或引号的路径会被拆成好几个参数，
       更糟的是路径里的分号、$() 会被 shell 当命令执行
       ——GitHub 上这类「工具被仓库路径注入」的漏洞是同一个成因 */
    const child = spawn(
      'git',
      [
        /* 关掉 git 的「可选锁」：不加这个，status 为了回写刷新后的索引
           会去抢 index.lock，等于对用户仓库产生一次写。
           只读是铁律 5 的要求，这个开关让它名副其实——
           顺带也让下面几条命令可以并发跑而不互相抢锁 */
        '--no-optional-locks',
        '-C',
        repoPath,
        command.subcommand,
        ...command.args,
        ...extraArgs,
      ],
      { shell: false, timeout: COMMAND_TIMEOUT_MS },
    )

    let stdout = ''
    let stderr = ''

    /* 显式按 utf8 解码：默认也是 utf8，写出来是因为 git 输出的提交信息
       是原始 UTF-8 字节，中文提交信息能不能读对取决于这里 */
    child.stdout?.setEncoding('utf8')
    child.stderr?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string) => {
      stdout += chunk
    })
    child.stderr?.on('data', (chunk: string) => {
      stderr += chunk
    })

    /* git 没装或不在 PATH 时走这里，进程根本没起来，没有退出码。
       和下面的 close 可能都触发，先 resolve 的那个生效，后面的被忽略 */
    child.on('error', (err) => {
      resolve({ ok: false, stdout: '', error: `无法执行 git：${err.message}` })
    })

    child.on('close', (code, signal) => {
      if (code === 0) {
        resolve({ ok: true, stdout, error: null })
        return
      }

      /* code 为 null 说明进程是被信号杀掉的而不是自己退出的。
         这里只有超时一条路径会走到（spawn 的 timeout 选项，
         到点发 SIGTERM），所以直接报超时 */
      if (code === null && signal) {
        resolve({
          ok: false,
          stdout: '',
          error: `git ${command.subcommand} 超时（${COMMAND_TIMEOUT_MS / 1000} 秒）`,
        })
        return
      }

      resolve({
        ok: false,
        stdout: '',
        error: firstLine(stderr) || `git ${command.subcommand} 退出码 ${code}`,
      })
    })
  })
}

function splitNul(raw: string): string[] {
  return raw.split('\0').filter((item) => item !== '')
}

/* porcelain 的每条是 "XY 路径"：两位状态码 + 一个空格 + 路径。
   重命名和复制（X 是 R 或 C）会多带一个 NUL 字段存原路径，
   形如 "R  新名\0旧名\0"——两个字段说的是同一条变更。
   不合并的话，旧路径会冒充成一条独立变更混进列表里 */
function parsePorcelain(raw: string): string[] {
  const fields = splitNul(raw)
  const entries: string[] = []

  for (let i = 0; i < fields.length; i += 1) {
    const field = fields[i] ?? ''
    const code = field.slice(0, 2)

    /* "??" 是未跟踪文件，不进 changedFiles。
       这些文件不在版本库里，谈不上「变更」——数据模型里 changed_files
       写的是「工作区+暂存区变更」，未跟踪文件只由 untracked_count
       交代数量。两边都列的话，同一个事实会以两种形式出现在界面上，
       改动其中一处就会对不上 */
    if (code === '??') {
      continue
    }

    /* slice(3)：跳过两位状态码和中间那个空格 */
    if (code.startsWith('R') || code.startsWith('C')) {
      const to = field.slice(3)
      const from = fields[i + 1] ?? ''
      i += 1
      entries.push(`${code} ${from} -> ${to}`)
      continue
    }
    entries.push(field)
  }

  return entries
}

/* numstat 的一项行数。二进制文件两项都是 '-'，Number('-') 是 NaN，
   按 0 记：numstat 本身没给它计文本行，0 是这套口径下的真实值。
   负数或非整数说明 git 输出变了，同样归 0，不让 NaN 落库 */
function parseLineCount(value: string): number {
  const count = Number(value)
  return Number.isInteger(count) && count >= 0 ? count : 0
}

/* `git diff --numstat -z` 的输出。每条是 "增<TAB>删<TAB>路径\0"；
   重命名 / 复制是 "增<TAB>删<TAB>\0旧路径\0新路径\0"——第三段是空的，
   后面跟两个独立的 NUL 字段。路径拼成 "旧 -> 新"，
   和 parsePorcelain 拼出来的 changedFiles 条目同一写法，前端才能按路径对上 */
function parseNumstat(raw: string): ChangedFileStat[] {
  const fields = splitNul(raw)
  const stats: ChangedFileStat[] = []

  for (let i = 0; i < fields.length; i += 1) {
    const field = fields[i] ?? ''
    const firstTab = field.indexOf('\t')
    const secondTab = field.indexOf('\t', firstTab + 1)
    /* 一行至少要有两个 Tab。少了说明输出被截断或格式变了，
       跳过这一条，不让它变成一条路径是整行文字的假记录 */
    if (firstTab === -1 || secondTab === -1) continue

    const insertions = parseLineCount(field.slice(0, firstTab))
    const deletions = parseLineCount(field.slice(firstTab + 1, secondTab))
    const path = field.slice(secondTab + 1)

    if (path !== '') {
      stats.push({ path, insertions, deletions })
      continue
    }

    /* 重命名：路径字段为空，后面两个字段是旧名、新名。
       缺任何一个说明输出不完整，停下——后面的字段已经对不齐了 */
    const from = fields[i + 1]
    const to = fields[i + 2]
    if (from === undefined || to === undefined) break
    i += 2
    stats.push({ path: `${from} -> ${to}`, insertions, deletions })
  }

  return stats
}

/* 工作区统计和暂存区统计按路径合并。
   同一个文件可能两边都有（一部分改动 add 了、一部分还没有），
   porcelain 只输出一条（XY 两位分别记暂存和工作区），这里也合并成一条，
   否则界面上会出现同一个文件两行、行数各是总数的一半 */
function mergeNumstat(worktree: ChangedFileStat[], staged: ChangedFileStat[]): ChangedFileStat[] {
  const merged = new Map<string, ChangedFileStat>()

  for (const item of [...worktree, ...staged]) {
    const existing = merged.get(item.path)
    if (existing === undefined) {
      merged.set(item.path, { ...item })
      continue
    }
    existing.insertions += item.insertions
    existing.deletions += item.deletions
  }

  return [...merged.values()]
}

// 采集失败的返回对象
function failed(errorMessage: string): GitSnapshotResult {
  return {
    status: 'failed',
    branch: null,
    head: null,
    recentCommits: null,
    changedFiles: null,
    changedFilesStats: null,
    untrackedCount: null,
    errorMessage,
  }
}

/* 采集一个仓库。任何失败都走返回值的 status: 'failed'，不抛异常——
   调用方（手动审查接口）拿到 failed 要落一条失败快照、给界面一句提示，
   抛出去的话这条路径就变成 500，失败快照和提示都没了 */
// 接收仓库路径--校验路径，归一子文件--并发执行git只读命令--解析git原始文本，组成成git返回结果对象
export async function collectSnapshot(repoPath: string): Promise<GitSnapshotResult> {
  // 接收仓库路径
  const target = typeof repoPath === 'string' ? repoPath.trim() : ''
  if (!target) {
    return failed('仓库路径为空')
  }

  // 获取仓库根目录（校验是否为git仓库）
  /* 先把仓库根目录问出来，后面所有命令都基于它跑。

     用户填的可能是仓库里的某个子目录，git 的 -C 对这种路径是接受的
     ——它会自己往上层找 .git。不归一化的话，status 输出的路径会相对于
     那个子目录，同一个仓库从不同层级添加进来就会得到两套「变更文件」列表，
     两份快照没法比对。

     --show-toplevel 顺带当「这个路径能不能当仓库用」的探针。
     路径不存在、不是仓库、是裸仓库、指向一个普通文件，它都失败；
     而一个刚 git init、一条提交都还没有的仓库它照样成功。
     用它而不是 rev-parse HEAD：后者在空仓库上会失败，把「还没提交」
     误判成「采集失败」——那是铁律 2 说的另一种情况 */
  const toplevel = await runGit(COMMANDS.toplevel, target)
  if (!toplevel.ok) {
    return failed(toplevel.error ?? '读取仓库根目录失败')
  }
  const root = toplevel.stdout.trim()
  /* 成功却拿到空路径说明 git 的行为变了。不能拿空串去 -C：
     -C '' 会让命令退回「相对于服务进程的当前工作目录」执行，
     采集成别的仓库而不报错 */
  if (!root) {
    return failed('无法确定仓库根目录')
  }

  // 并发跑git的5条只读命令
  /* 并发跑。五条都是只读、且加了 --no-optional-locks 不写索引，
     彼此不会抢锁；串行跑最坏情况要等 5 × 10 秒。
     加上前面那次 toplevel，最坏情况是两次超时串起来 */
  const [branchOut, headOut, commitsOut, statusOut, untrackedOut, numstatOut, numstatStagedOut] =
    await Promise.all([
      runGit(COMMANDS.branch, root),
      runGit(COMMANDS.head, root),
      runGit(COMMANDS.commits, root),
      runGit(COMMANDS.status, root),
      runGit(COMMANDS.untracked, root),
      runGit(COMMANDS.numstat, root),
      runGit(COMMANDS.numstatStaged, root),
    ])

  /* toplevel 已经确认过这是个能用的工作区，正常到不了这里。
     留着是因为失败时 statusOut.stdout 是空串，解析出来是空数组——
     「读不到变更」会被当成「没有变更」报出去，那比直接失败更糟：
     上层会拿一份看起来正常的快照去和计划对照 */
  if (!statusOut.ok) {
    return failed(statusOut.error ?? '采集仓库状态失败')
  }

  // 解析组装字段
  /* 分支名。rev-parse 在空仓库上解析不了 HEAD（退出码 128，
     虽然 stdout 会打一个 "HEAD" 出来，那是解析失败的兜底值，不能信），
     所以失败时改用 symbolic-ref——它读的是 HEAD 指向哪个分支的符号引用，
     不看提交存不存在，空仓库也能拿到 "main"。
     两条都失败才是真的拿不到（比如 detached HEAD 上 symbolic-ref 会报
     "ref HEAD is not a symbolic ref"，但那时 rev-parse 已经成功返回 "HEAD" 了） */
  let branch: string | null = branchOut.ok ? branchOut.stdout.trim() : null
  if (branch === null) {
    const fallback = await runGit({ subcommand: 'symbolic-ref', args: ['--short', 'HEAD'] }, root)
    branch = fallback.ok ? fallback.stdout.trim() : null
  }

  // 返回采集结果
  return {
    status: 'success',
    branch,
    /* 空仓库拿不到 HEAD。给 null 而不是编一个空字符串：
       「没有提交」和「提交号是空的」在这里是两回事 */
    head: headOut.ok ? headOut.stdout.trim() : null,
    /* 空仓库的 log 同样失败（your current branch 'main' does not have
       any commits yet），recentCommits 跟着是 null。
       成功时每条是 COMMANDS.commits 定义的 Tab 分隔行，原样落库——
       展示和解析都交给消费方（GitView / git/commitLine.ts） */
    recentCommits: commitsOut.ok
      ? commitsOut.stdout
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter((line) => line !== '')
      : null,
    /* 路径相对于仓库根（上面已经归一化过），不含未跟踪文件——
       那些只由下面的 untrackedCount 交代 */
    changedFiles: parsePorcelain(statusOut.stdout),
    /* 行数统计是附加信息：任何一条 numstat 读失败就给 null，
       让界面退回「—」。只拿到一半（比如暂存区失败）就拼出来的数会少算，
       比没有数字更容易被当真 */
    changedFilesStats:
      numstatOut.ok && numstatStagedOut.ok
        ? mergeNumstat(parseNumstat(numstatOut.stdout), parseNumstat(numstatStagedOut.stdout))
        : null,
    untrackedCount: untrackedOut.ok ? splitNul(untrackedOut.stdout).length : null,
    errorMessage: null,
  }
}

/* ---------------- 详情页 Git 状态 ---------------- */

function failedDashboard(errorMessage: string): GitDashboardResult {
  return {
    ok: false,
    branches: [],
    unpushed: 0,
    unpulled: 0,
    activities: [],
    error: errorMessage,
  }
}

/* 分支列表的一行：`分支名|时间`。
   分支名里允许出现 '|'（git 只禁了空白、~ ^ : ? * [ \ 等少数几个字符），
   时间不会带 '|'，所以从最后一个分隔符切，前面全部归分支名 */
function parseBranches(raw: string, current: string | null): GitBranchSummary[] {
  const branches: GitBranchSummary[] = []

  for (const line of raw.split(/\r?\n/)) {
    if (line === '') continue

    const separator = line.lastIndexOf('|')
    if (separator === -1) continue

    const name = line.slice(0, separator)
    if (name === '') continue

    branches.push({
      name,
      is_current: name === current,
      last_commit_time: parseGitDate(line.slice(separator + 1)),
    })
  }

  return branches
}

/* 只读列出本地分支（refs/heads/，按最近提交时间倒序）和当前分支。
   复用于 POST /api/projects/check 与 GET /api/projects/:id/branches：
   两处都必须回答仓库里的真实分支，不能给一份硬编码候选列表。
   读取失败报 ok: false，调用方不能把空数组当成「仓库没有分支」 */
export interface LocalBranchListResult {
  ok: boolean
  branches: string[]
  currentBranch: string | null
  error: string | null
}

export async function listLocalBranches(repoPath: string): Promise<LocalBranchListResult> {
  const target = typeof repoPath === 'string' ? repoPath.trim() : ''
  if (!target) {
    return { ok: false, branches: [], currentBranch: null, error: '仓库路径为空' }
  }

  const [branchesOut, currentOut] = await Promise.all([
    runGit(DASHBOARD_COMMANDS.branches, target),
    runGit(DASHBOARD_COMMANDS.current, target),
  ])

  if (!branchesOut.ok) {
    return {
      ok: false,
      branches: [],
      currentBranch: null,
      error: branchesOut.error ?? '读取分支列表失败',
    }
  }

  /* detached HEAD 时 symbolic-ref 失败，current 为 null，这是如实的「没有当前分支」 */
  const current = currentOut.ok ? currentOut.stdout.trim() || null : null
  const branches = parseBranches(branchesOut.stdout, current).map((branch) => branch.name)

  return { ok: true, branches, currentBranch: current, error: null }
}

/* 一条提交：`短 hash|作者|提交时刻|标题`。前三段位置固定，标题是剩下的全部——
   标题里出现 '|' 只会在第四段之后多几段，不会把 hash 和作者挤歪 */
function parseActivities(raw: string): GitActivitySummary[] {
  const activities: GitActivitySummary[] = []

  for (const line of raw.split(/\r?\n/)) {
    if (line === '') continue

    const [hash = '', author = '', date = '', ...rest] = line.split('|')
    if (hash === '') continue

    activities.push({
      hash,
      author,
      time: parseGitDate(date),
      message: rest.join('|'),
    })
  }

  return activities
}

/* rev-list --count 的输出是一个非负整数。失败（没配上游）按 0 计，
   这是接口约定；成功但输出不是整数说明 git 行为变了，同样按 0 兜住，
   不让一个异常字符串变成 NaN 发出去 */
function parseCount(outcome: CommandOutcome): number {
  if (!outcome.ok) return 0

  const count = Number(outcome.stdout.trim())
  return Number.isInteger(count) && count >= 0 ? count : 0
}

/* 详情页「Git 状态」的聚合采集：分支、与上游的差距、最近 10 条提交。
   三样东西来自同一个仓库，一次请求一起采——拆成三个接口的话，
   三次请求之间仓库可能已经变了，界面上会出现「分支是新的、
   提交列表还是旧的」这种自相矛盾的组合。

   和 collectSnapshot 一样，先问 toplevel 再基于根目录跑：
   用户填的可能是仓库里的子目录，归一化之后所有命令看到的是同一个仓库。

   失败口径：
   - 路径读不了 / 分支列表读不到 → ok: false，调用方回 500，
     不拿空数组冒充「这个仓库没有分支」；
   - 未推送 / 未拉取读不到 → 0（没配远程时 git 本来就会失败，
     这是接口约定；但它和「真的没有差异」在数据上分不开，界面上要留余地）；
   - 最近提交读不到 → 当前分支还没有提交（空仓库 / 孤儿分支）时
     log 本来就会失败，按「没有提交」报 []；当前分支有提交却读不到
     log 属于异常，按 ok: false 上报，不静默吞掉 */
export async function getGitDashboardData(repoPath: string): Promise<GitDashboardResult> {
  const target = typeof repoPath === 'string' ? repoPath.trim() : ''
  if (!target) {
    return failedDashboard('仓库路径为空')
  }

  const toplevel = await runGit(COMMANDS.toplevel, target)
  if (!toplevel.ok) {
    return failedDashboard(toplevel.error ?? '读取仓库根目录失败')
  }
  const root = toplevel.stdout.trim()
  if (!root) {
    return failedDashboard('无法确定仓库根目录')
  }

  const [branchesOut, currentOut, unpushedOut, unpulledOut, activitiesOut] = await Promise.all([
    runGit(DASHBOARD_COMMANDS.branches, root),
    runGit(DASHBOARD_COMMANDS.current, root),
    runGit(DASHBOARD_COMMANDS.unpushed, root),
    runGit(DASHBOARD_COMMANDS.unpulled, root),
    runGit(DASHBOARD_COMMANDS.activities, root),
  ])

  if (!branchesOut.ok) {
    return failedDashboard(branchesOut.error ?? '读取分支列表失败')
  }

  /* detached HEAD 时 symbolic-ref 失败，current 是 null，
     所有分支的 is_current 都是 false——这是如实的「没有当前分支」 */
  const current = currentOut.ok ? currentOut.stdout.trim() || null : null
  const branches = parseBranches(branchesOut.stdout, current)

  /* log 失败时先分清是「当前分支还没有提交」还是真故障：
     刚 git init 的空仓库、或者 checkout --orphan 建出来的孤儿分支，
     HEAD 指向的分支名不在 refs/heads 里（没有提交就不会有引用），
     这时 log 报 "does not have any commits yet" 是正常的，activities 报 []。
     当前分支有提交却读不到 log，才是异常，按失败上报，不静默吞掉 */
  const currentHasCommits = current !== null && branches.some((item) => item.name === current)

  if (!activitiesOut.ok && (current === null || currentHasCommits)) {
    return failedDashboard(activitiesOut.error ?? '读取最近提交失败')
  }

  return {
    ok: true,
    branches,
    unpushed: parseCount(unpushedOut),
    unpulled: parseCount(unpulledOut),
    activities: activitiesOut.ok ? parseActivities(activitiesOut.stdout) : [],
    error: null,
  }
}

/* ---------------- 变更记录：详细提交日志 ---------------- */

/* 头部一行：COMMIT_START|完整 hash|作者|提交时刻|标题。
   作者和标题里都允许出现 '|'（git 只禁了少数几个字符），所以不能用
   split('|') 取第 2、3、4 段：作者名里带一根竖线就会把后面的字段挤歪。
   正则里日期格式是固定的，作者用贪婪匹配、标题吃掉剩下的全部 */
const DETAILED_HEADER_PATTERN =
  /^COMMIT_START\|([0-9a-f]{40})\|(.*)\|(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} [+-]\d{4})\|(.*)$/

function parseDetailedHeader(line: string): Omit<DetailedCommit, 'files'> | null {
  const match = DETAILED_HEADER_PATTERN.exec(line)
  if (match === null) return null

  const [, hash = '', author = '', date = '', message = ''] = match
  return {
    hash,
    author,
    /* --date=iso 是带偏移的绝对时刻，统一转成 UTC 文本再出接口（铁律 9）。
       服务进程和仓库作者可能不在同一时区，原样透出会让前端按错时区解析 */
    date: parseGitDate(date),
    message,
  }
}

/* -z 输出里，一条提交的头部和第一条文件记录可能粘在同一个 NUL token 里：
   "COMMIT_START|...|标题\nM"。这里把它拆成头部和剩下的第一条记录。
   剩下的部分为空串表示这条提交没有文件变更（git commit --allow-empty） */
function takeDetailedHeader(
  token: string,
): { header: Omit<DetailedCommit, 'files'>; rest: string } | null {
  if (!token.startsWith('COMMIT_START|')) return null

  const newline = token.indexOf('\n')
  const header = parseDetailedHeader(newline === -1 ? token : token.slice(0, newline))
  if (header === null) return null

  return {
    header,
    rest: newline === -1 ? '' : token.slice(newline + 1),
  }
}

/* 解析 `git log --name-status -z`。NUL 分隔下每条记录是
   "状态\0路径\0"；重命名 / 复制是 "R083\0旧路径\0新路径\0"。
   按 NUL 切之后旧名和新名是两个独立 token，路径里的空格、Tab、
   中文都不会被拆开——这正是不能按空格或 Tab 二次切分的原因 */
/* --name-status 只给状态和路径，行数还没合并进来。
   用一个中间类型，避免把 insertions / deletions 先编成 0 再在合并时覆盖 */
type DetailedCommitStatus = Omit<DetailedCommit, 'files'> & {
  files: Array<Pick<DetailedCommitFile, 'status' | 'path'>>
}

function parseNameStatusLog(raw: string): DetailedCommitStatus[] {
  const tokens = splitNul(raw)
  const commits: DetailedCommitStatus[] = []
  let current: DetailedCommitStatus | null = null

  for (let i = 0; i < tokens.length; i += 1) {
    let token = tokens[i] ?? ''

    if (token.startsWith('COMMIT_START|')) {
      const split = takeDetailedHeader(token)
      /* 头部格式认不出说明 git 输出变了。清空 current，
         免得后面的状态行挂到上一条提交上，等下一个 COMMIT_START 重新同步 */
      current = split === null ? null : { ...split.header, files: [] }
      if (current !== null) commits.push(current)
      if (split === null) continue

      token = split.rest
      if (token === '') continue
    }

    if (current === null) continue

    /* 状态码可能带相似度后缀（R083 / C075），只取首字母。
       判定顺序和 GitView 的 fileStatus 一致：重命名 / 复制先判，
       它们的第二位也可能是 M（改了名又改了内容） */
    const status = token.charAt(0).toUpperCase()

    if (status === 'R' || status === 'C') {
      const from = tokens[i + 1]
      const to = tokens[i + 2]
      /* 缺字段说明输出被截断。后面的 token 已经对不齐，停下比继续猜安全 */
      if (from === undefined || to === undefined) break
      i += 2
      /* 取新路径：旧路径只是 git 用来表达「从哪儿来」，
         界面上这一行代表的是现在这个文件 */
      current.files.push({ status, path: to })
      continue
    }

    const path = tokens[i + 1]
    if (path === undefined) break
    i += 1
    current.files.push({ status, path })
  }

  return commits
}

interface DetailedFileStat {
  insertions: number
  deletions: number
}

/* 解析 `git log --numstat -z`，按提交 hash → 新路径 → 行数存起来。
   普通记录是 "增\t删\t路径"；重命名 / 复制是 "增\t删\t\0旧路径\0新路径"，
   第三段为空。二进制文件两项都是 '-'，parseLineCount 按 0 兜住 */
function parseNumstatLog(raw: string): Map<string, Map<string, DetailedFileStat>> {
  const tokens = splitNul(raw)
  const byCommit = new Map<string, Map<string, DetailedFileStat>>()
  let current: Map<string, DetailedFileStat> | null = null

  for (let i = 0; i < tokens.length; i += 1) {
    let token = tokens[i] ?? ''

    if (token.startsWith('COMMIT_START|')) {
      const split = takeDetailedHeader(token)
      current = split === null ? null : new Map<string, DetailedFileStat>()
      if (current !== null && split !== null) {
        byCommit.set(split.header.hash, current)
      }
      if (split === null) continue

      token = split.rest
      if (token === '') continue
    }

    if (current === null) continue

    const firstTab = token.indexOf('\t')
    const secondTab = token.indexOf('\t', firstTab + 1)
    if (firstTab === -1 || secondTab === -1) continue

    const insertions = parseLineCount(token.slice(0, firstTab))
    const deletions = parseLineCount(token.slice(firstTab + 1, secondTab))
    const path = token.slice(secondTab + 1)

    if (path !== '') {
      current.set(path, { insertions, deletions })
      continue
    }

    const from = tokens[i + 1]
    const to = tokens[i + 2]
    if (from === undefined || to === undefined) break
    i += 2
    /* 和状态那一路同一口径：统计挂到新路径上 */
    current.set(to, { insertions, deletions })
  }

  return byCommit
}

/* 两条 log 的结果按 hash + 路径合并。文件清单以 --name-status 为准：
   它给出每一条变更的状态和顺序；--numstat 只补行数。
   统计里找不到的路径按 0 计——两条命令看的是同一个 diff，
   正常不会缺；真缺了也不能让 NaN 或 undefined 跑到接口里 */
function mergeDetailedLog(nameStatusRaw: string, numstatRaw: string): DetailedCommit[] {
  const statsByCommit = parseNumstatLog(numstatRaw)

  return parseNameStatusLog(nameStatusRaw).map((commit) => {
    const stats = statsByCommit.get(commit.hash)

    return {
      ...commit,
      files: commit.files.map((file) => {
        const stat = stats?.get(file.path)
        return {
          ...file,
          insertions: stat?.insertions ?? 0,
          deletions: stat?.deletions ?? 0,
        }
      }),
    }
  })
}

function failedDetailed(errorMessage: string): DetailedCommitLogResult {
  return { ok: false, commits: [], error: errorMessage }
}

/* 变更记录页的提交明细：最近 10 条提交 + 每条改了哪些文件、增删多少行。
   和 getGitDashboardData 一样现采现发、不落表；失败口径也一样——
   仓库读不了报 ok: false，不拿空数组冒充「没有提交」。

   空仓库 / 孤儿分支（当前分支还没有提交）走 ok: true + commits: []：
   那是仓库的真实状态，不是故障。用 rev-parse HEAD 区分这两种情况 */
export async function getDetailedCommitLog(repoPath: string): Promise<DetailedCommitLogResult> {
  const target = typeof repoPath === 'string' ? repoPath.trim() : ''
  if (!target) {
    return failedDetailed('仓库路径为空')
  }

  /* 先把仓库根目录问出来，后面所有命令都基于根跑（同 collectSnapshot） */
  const toplevel = await runGit(COMMANDS.toplevel, target)
  if (!toplevel.ok) {
    return failedDetailed(toplevel.error ?? '读取仓库根目录失败')
  }
  const root = toplevel.stdout.trim()
  if (!root) {
    return failedDetailed('无法确定仓库根目录')
  }

  const [nameStatusOut, numstatOut] = await Promise.all([
    runGit(DETAILED_COMMANDS.nameStatus, root),
    runGit(DETAILED_COMMANDS.numstat, root),
  ])

  if (!nameStatusOut.ok || !numstatOut.ok) {
    /* log 在空仓库上会失败（your current branch 'main' does not have any
       commits yet），这是正常状态。HEAD 也解析不到说明确实还没有提交，
       回空数组；HEAD 有值却读不到 log 才是异常 */
    const headOut = await runGit(COMMANDS.head, root)
    if (!headOut.ok) {
      return { ok: true, commits: [], error: null }
    }

    return failedDetailed(
      (!nameStatusOut.ok ? nameStatusOut.error : numstatOut.error) ?? '读取提交日志失败',
    )
  }

  return {
    ok: true,
    commits: mergeDetailedLog(nameStatusOut.stdout, numstatOut.stdout),
    error: null,
  }
}
