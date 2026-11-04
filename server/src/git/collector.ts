import { spawn } from 'node:child_process'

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

/* git采集结果 */
export interface GitSnapshotResult {
  status: 'success' | 'failed'
  branch: string | null
  head: string | null
  recentCommits: string[] | null
  changedFiles: string[] | null
  untrackedCount: number | null
  errorMessage: string | null
}

/* 单条命令的超时 */
const COMMAND_TIMEOUT_MS = 10_000

/* 最近提交取多少条。和需求文档里 evidence 那一档对齐：
   够看出「最近在动什么」，又不至于让快照 JSON 无限膨胀 */
const RECENT_COMMIT_LIMIT = 20

/* 允许的子命令白名单（CLAUDE.md 铁律 5：仓库只读）。
   联合类型，防止添加修改仓库命令 add / commit / push /
   reset / checkout等 */
type ReadOnlySubcommand = 'rev-parse' | 'log' | 'status' | 'ls-files' | 'symbolic-ref'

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
  'toplevel' | 'branch' | 'head' | 'commits' | 'status' | 'untracked',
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
  extraArgs: string[] = []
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
      { shell: false, timeout: COMMAND_TIMEOUT_MS }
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
        error:
          firstLine(stderr) || `git ${command.subcommand} 退出码 ${code}`,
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

// 采集失败的返回对象
function failed(errorMessage: string): GitSnapshotResult {
  return {
    status: 'failed',
    branch: null,
    head: null,
    recentCommits: null,
    changedFiles: null,
    untrackedCount: null,
    errorMessage,
  }
}

/* 采集一个仓库。任何失败都走返回值的 status: 'failed'，不抛异常——
   调用方（手动审查接口）拿到 failed 要落一条失败快照、给界面一句提示，
   抛出去的话这条路径就变成 500，失败快照和提示都没了 */
// 接收仓库路径--校验路径，归一子文件--并发执行git只读命令--解析git原始文本，组成成git返回结果对象
export async function collectSnapshot(
  repoPath: string
): Promise<GitSnapshotResult> {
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
  const [branchOut, headOut, commitsOut, statusOut, untrackedOut] =
    await Promise.all([
      runGit(COMMANDS.branch, root),
      runGit(COMMANDS.head, root),
      runGit(COMMANDS.commits, root),
      runGit(COMMANDS.status, root),
      runGit(COMMANDS.untracked, root),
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
    const fallback = await runGit(
      { subcommand: 'symbolic-ref', args: ['--short', 'HEAD'] },
      root
    )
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
    untrackedCount: untrackedOut.ok ? splitNul(untrackedOut.stdout).length : null,
    errorMessage: null,
  }
}
