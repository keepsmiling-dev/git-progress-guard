import Database from 'better-sqlite3'
import path from 'node:path'
import fs from 'node:fs'
import { isPlatform } from './external/types'
import { buildExternalRepoUrl } from './external/utils'
import { localRepoPathKey, normalizeLocalRepoPath } from './utils/repoPath'

/* 数据库固定放 server/data.db，用本文件的位置定位，不用 process.cwd()。
   cwd 是「在哪儿敲的命令」，不是「代码在哪儿」：在仓库根目录跑
   npx tsx server/src/index.ts 和在 server/ 里跑，cwd 不同，
   data.db 就会落到两个地方——看起来就像数据丢了。

   用 __dirname 而不是 import.meta.url：后端是 CJS
   （package.json 里 type: commonjs，tsx 把 import 转成 require），
   tsconfig 的 module 也是 commonjs，写 import.meta.url 直接编译不过
   （TS1470）。__dirname 由 @types/node 声明，运行时也真有 */
/* 跑测试时用内存库，绝不碰真实的 server/data.db。
   起因是 2026-11-16：vitest 换 root / --dir 后 vi.mock('../db') 会静默失效，
   测试里的 DELETE FROM tasks 就打在真库上，整张任务表被清空。
   换成内存库后，同样的失效最多让测试之间互相污染，不会动到用户数据。 */
const defaultDbPath =
  process.env.VITEST || process.env.NODE_ENV === 'test'
    ? ':memory:'
    : path.join(__dirname, '..', 'data.db')

/* 开一条连接并把连接级设置一次配好。

   SQLite 不会自己建目录，父目录不存在时 new Database() 直接
   报 SQLITE_CANTOPEN。现在路径是 server/，这个目录一定存在，
   这一行是防着以后把库挪进子目录；recursive 对已存在的目录是空操作。
   内存库没有目录可建，跳过。

   timeout 交给 better-sqlite3 设 busy_timeout：另一条连接正在写时，
   这里最多等 5 秒再报 SQLITE_BUSY，而不是立刻失败。手动审查、定时审查
   和评估结果落库会同时发生，没有这个等待，PUT /api/tasks/:id 这类
   短写操作很容易撞上锁直接 500 */
function openDatabase(filename: string): Database.Database {
  if (filename !== ':memory:') {
    fs.mkdirSync(path.dirname(filename), { recursive: true })
  }

  const instance = new Database(filename, { timeout: 5000 })

  /* 开启 WAL：读写不互斥，写操作不再阻塞查询。
     切换 WAL 要拿数据库的排他锁，旧进程还没退干净时会抛 SQLITE_BUSY。
     这里绝不能让它冒出去：WAL 是写进数据库头的持久设置，这次没切上，
     下次启动会补上；为了一个可以下次再来的优化把整个服务打死不值当 */
  try {
    instance.pragma('journal_mode = WAL')
  } catch (err) {
    console.warn(
      '[DB] WAL 模式启用失败（可能是旧进程未退出），将在下次启动时重试',
      err instanceof Error ? err.message : String(err),
    )
  }

  // SQLite 默认不开外键，必须手动开
  instance.pragma('foreign_keys = ON')

  return instance
}

/**
 * 建表 + 执行全部迁移，返回可直接使用的连接。
 *
 * - 传文件名（包括 ':memory:'）：新开一条连接，初始化与迁移一条龙完成。
 * - 传已有连接：在这条连接上补齐表和列。生产环境不用这条路径，是给测试
 *   复现「老库结构 → 再跑一次初始化」用的：SQLite 的 ':memory:' 每条连接
 *   都是独立数据库，老库结构建在 A 连接上，再传一次 ':memory:' 只会拿到
 *   空库 B，必须把连接本身递进来。
 *
 * 函数可以重复调用：CREATE TABLE IF NOT EXISTS 加 PRAGMA table_info 判重，
 * 已存在的表 / 列都会跳过。
 */
export function initDb(target: string | Database.Database = defaultDbPath): Database.Database {
  const db = typeof target === 'string' ? openDatabase(target) : target

  /* 外部传入的连接也要开外键，否则约束验证测的是另一套行为 */
  if (typeof target !== 'string') {
    db.pragma('foreign_keys = ON')
  }

  applySchema(db)
  migrateLegacyReminders(db)
  migrateColumns(db)
  /* 路径迁移依赖 migrateColumns 补出来的 external_platform / repo_owner /
     repo_name 三列，必须放在补列之后；外部项目唯一索引又依赖迁移结果 */
  migrateProjectRepoPaths(db)
  /* 索引依赖 migrateColumns 补出来的列（reviews.parent_review_id /
     corrections.review_id），必须放在补列之后 */
  applyIndexes(db)
  applyProjectRepoIndexes(db)

  return db
}

// 执行SQL语句
function applySchema(db: Database.Database): void {
  db.exec(`
  CREATE TABLE IF NOT EXISTS projects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    repo_path TEXT NOT NULL UNIQUE,
    branch TEXT DEFAULT 'main',
    timezone TEXT DEFAULT 'Asia/Shanghai',
    description TEXT,
    enabled INTEGER NOT NULL DEFAULT 1,
    auto_review_enabled INTEGER NOT NULL DEFAULT 0,
    cron_expression TEXT DEFAULT '0 9 * * 1-5',
    last_scheduled_at TEXT,
    /* 错过补跑开关（2026-12-14 加，FR-05）：1 = 启动时按计划频率补跑一次
       错过的定时审查，0 = 关闭。默认 1，老库补列也默认 1，升级不改变现有行为。
       补跑间隔由调度器按 cron 表达式判断（日 / 工作日 24 小时、每周 7 天、
       自定义不自动补跑），见 jobs/scheduler.ts */
    catch_up_enabled INTEGER NOT NULL DEFAULT 1,
    milestone_reminder_days INTEGER NOT NULL DEFAULT 7,
    task_stale_days INTEGER NOT NULL DEFAULT 5,
    review_failed_reminder_enabled INTEGER NOT NULL DEFAULT 1,
    /* 提醒规则单项开关（2026-12-11 加，FR-07）。1 = 生成该规则提醒，
       0 = 不生成。全部默认 1，老库补列也默认 1，升级不改变现有行为。
       规则族划分：
       - reminder_milestone_deadline_enabled：里程碑临期 + 逾期（同一规则族）
       - reminder_stale_task_enabled：任务停滞
       - reminder_overdue_task_enabled：任务逾期
       - reminder_many_changes_enabled：未提交变更过多
       - reminder_ai_failed_enabled：AI 评估不可用
       review_failed_reminder_enabled 仍然只控制采集失败（语义不变） */
    reminder_milestone_deadline_enabled INTEGER NOT NULL DEFAULT 1,
    reminder_stale_task_enabled INTEGER NOT NULL DEFAULT 1,
    reminder_overdue_task_enabled INTEGER NOT NULL DEFAULT 1,
    reminder_many_changes_enabled INTEGER NOT NULL DEFAULT 1,
    reminder_ai_failed_enabled INTEGER NOT NULL DEFAULT 1,
    /* 历史清理保留天数（2026-12-08 加）。0 表示永久保留、不自动清理；
       新建项目默认 90 天。老库由 projectColumnMigrations 补列，默认 0——
       升级不能静默删掉用户的历史。清理只删 snapshots，reviews / corrections
       由外键级联和 SET NULL 处理，见 utils/cleanup.ts */
    retention_days INTEGER NOT NULL DEFAULT 90,
    /* AI 数据范围配置（FR-10，2026-11-19 加）。设置页「AI 数据范围」
       卡片和报告页「数据设置」弹窗读写这五列。
       buildEvidencePack 按 share_plan / share_git_meta 裁剪；代码内容 /
       远端状态本期未接入、界面禁用，保存时归一化为 0（决策记录 2026-12-07）。
       四个 share_* 是 0 / 1（SQLite 没有布尔类型），默认值和当前
       pack 的实际行为一致：计划 + Git 元数据发，代码内容 / 远端不发 */
    ai_api_mode TEXT NOT NULL DEFAULT 'api_key',
    share_plan INTEGER NOT NULL DEFAULT 1,
    share_git_meta INTEGER NOT NULL DEFAULT 1,
    share_code_content INTEGER NOT NULL DEFAULT 0,
    share_remote_status INTEGER NOT NULL DEFAULT 0,
    /* FR-13 外部托管平台绑定（2026-11-17 加）。三个列要么一起有值、
       要么一起为 NULL（本地仓库）。external_platform 是判断「这条项目
       是不是外部项目」的唯一依据；repo_path 对外部项目存 owner/repo，
       只作唯一标识，不是本地路径。
       Token 不在这里：账号级授权在 platform_credentials，
       project_integrations 已不参与这条链路 */
    external_platform TEXT,
    repo_owner TEXT,
    repo_name TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS milestones (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    due_date TEXT,
    status TEXT NOT NULL DEFAULT 'not_started',
    done_criteria TEXT,
    /* 里程碑被改成 done 的那一刻（UTC）。口径和 tasks.completed_at 完全一致：
       只在 not done → done 这一次迁移里写，撤回完成时清 NULL。
       Evidence Pack 的「本周期完成的里程碑」只认这一列 */
    completed_at TEXT,
    /* 完成这条里程碑的操作人，以及完成动作的入口（'ui' 界面 / 'system' 自动）。
       和 completed_at 同生共死：只在 not done → done 时写，撤回完成时一起清 NULL。
       给证据卡片的副文本用（「张三 · 界面操作」这类），不参与任何计算 */
    completed_by TEXT,
    completion_source TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL,
    milestone_id INTEGER,
    title TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'not_started',
    weight REAL NOT NULL DEFAULT 1,
    due_date TEXT,
    done_criteria TEXT,
    assignee TEXT,
    /* 任务被改成 done 的那一刻（UTC）。NULL 表示当前不是 done，或者完成于
       这个字段存在之前的老任务。Evidence Pack 的「本周期完成了哪些任务」
       只认这一列，不再拿 updated_at 近似：改标题也会刷新 updated_at，
       早就完成的任务会被重复算成完成（见 utils/diffs.ts） */
    completed_at TEXT,
    /* 完成这条任务的操作人 / 入口，口径同 milestones 的两列：
       和 completed_at 同生共死，撤回完成时一起清 NULL。
       给证据卡片的副文本用（「张三 · 界面操作」这类），不参与任何计算 */
    completed_by TEXT,
    completion_source TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
    FOREIGN KEY (milestone_id) REFERENCES milestones(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL,
    status TEXT NOT NULL,
    branch TEXT,
    head TEXT,
    recent_commits TEXT,
    changed_files TEXT,
    /* JSON，ChangedFileStat[]：工作区 + 暂存区各文件的增删行数
       （git diff --numstat 与 --cached --numstat 按路径合并）。
       失败快照与老库里的历史快照为 NULL，界面显示「—」 */
    changed_files_stats TEXT,
    untracked_count INTEGER,
    error_message TEXT,
    /* 采集落库那一刻的计划完成率（0-100 整数，按任务权重算，口径同
       utils/stats.ts 的 calcCompletionRate）。Evidence Pack 的
       completion_rate.previous 直接读这一列：它和 current 出自同一个函数、
       同一套权重口径，相减才是真实增量。存下来而不是事后按任务反推——
       completed_at 会在完成后被撤回时清空、取消状态也只有当前值，
       反推出来的数会悄悄偏开（见 server/src/agent/pack.ts）。
       采集失败时为 NULL：快照差异只比成功快照，失败快照永远当不了
       previous 的起点，这一列对它没有读者；也和其他数据列一律为 NULL
       的约定一致（失败快照只交代失败） */
    completion_rate INTEGER,
    /* 外部托管平台（FR-13）本次拉到的 PR 列表，JSON：
       { platform, repo, fetched_at, pull_requests: [...] }
       （形状见 server/src/external/types.ts 的 ExternalSnapshotData）。
       本地仓库的快照与失败快照为 NULL——外部项目没有提交和工作区变更，
       这条快照里除完成率外的事实全在这个字段里 */
    external_data TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS reviews (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL,
    snapshot_id INTEGER NOT NULL,
    plan_snapshot TEXT NOT NULL,
    plan_version TEXT,
    trigger_type TEXT NOT NULL DEFAULT 'manual',
    /* 反馈重新评估时指向被反馈的那份报告（自引用）。新评估永远 INSERT
       新行、不改旧行，parent_review_id 是两条报告之间唯一的溯源线索 */
    parent_review_id INTEGER,
    ai_status TEXT,
    title TEXT,
    summary TEXT,
    /* 项目详情页「本次审查」卡片用的一整段纯事实摘要（Agent设计规范 3.1）。
       和 evidence 分开：evidence 带 source_id、承担点击溯源，这一列只给人看 */
    concise_evidence TEXT,
    evidence TEXT,
    risks TEXT,
    summary_advice TEXT,
    action_items TEXT,
    /* v3.0 之前的建议列表：旧行只读兼容，新行不再写入。
       报告接口读 action_items 时若为 NULL，回退到这一列（routes/reviews.ts） */
    next_actions TEXT,
    confidence TEXT,
    model_id TEXT,
    rule_version TEXT,
    data_scope TEXT,
    error_message TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
    FOREIGN KEY (snapshot_id) REFERENCES snapshots(id) ON DELETE CASCADE,
    /* SET NULL 而不是 CASCADE：父报告被删时，子报告本身仍是一次真实
       评估过的事实，不该跟着消失，只是断掉那条溯源链接 */
    FOREIGN KEY (parent_review_id) REFERENCES reviews(id) ON DELETE SET NULL
  );

  /* 提示词版本表：reviews.rule_version 存的是 PROMPT_VERSION（如 v1.1），
     原文按版本号只存一次。不存进 reviews 是避免每次审查重复写几 KB 的
     system prompt；也不加外键，因为版本原文是随代码发布的常量、不是用户数据，
     老库里的历史审查本来就没有对应原文，外键反而会让这些行无法保留。

     version 唯一：同一个版本号只允许一份原文。改 prompt 却不升版本号时，
     evaluate.ts 会打 warn，不会悄悄用旧原文覆盖（见 ensurePromptVersion） */
  CREATE TABLE IF NOT EXISTS prompt_versions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    version TEXT NOT NULL UNIQUE,
    content TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  /* 纠错记录（FR-09）：用户指出某次评估有误时写明原因，后续评估要参考。
     只存文本，不存「改了哪条结论」。task_id 是「这条纠错针对哪个任务」，
     review_id 是「这条纠错是在哪份报告上提的」，两者都选填：既可能是
     整次评估判断错了，也可能是某个任务被误标。

     review_id 是 2026-10-29 加溯源链路时补的：reviews.parent_review_id
     记的是「新报告指向旧报告」，这里记的是「纠错本身挂在旧报告上」，
     从报告页可以反查它收到过哪些反馈。两者指向同一条 review，
     但方向相反，少一个就有一端断掉。

     task_id / review_id 都用 ON DELETE SET NULL 而不是 CASCADE：纠错内容是
     用户写的历史结论，删掉一个任务或一份报告不该连带把「当时为什么这么判」
     一起抹掉；置 NULL 后会显示成项目级纠错，内容仍在。项目和 milestones 的
     级联口径保持一致（删项目才会连带删纠错） */
  CREATE TABLE IF NOT EXISTS corrections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL,
    task_id INTEGER,
    review_id INTEGER,
    content TEXT NOT NULL,
    /* 纠错是否仍然生效。当前只有 POST 写入，恒为 'active'；
       预留 'superseded' 给「撤回 / 被后续反馈取代」这类操作，
       GET 和目标表本来就把整行发出去，前端不需要改 */
    status TEXT NOT NULL DEFAULT 'active',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
    FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE SET NULL,
    FOREIGN KEY (review_id) REFERENCES reviews(id) ON DELETE SET NULL
  );

  /* 提醒 / 工单表（2026-11-12 起替代 resolved_reminders）。
     每条提醒是一行，有自己的生命周期：pending → resolved，撤销时回到
     pending。不再每次请求现算，「搜索 / 筛选 / 批量操作」都在这张表上做。

     source_id 指向触发它的实体（task:12 / milestone:3 / snapshot:57），
     和 Evidence Pack 的引用命名空间一致（Agent设计规范 2.4）。
     type 和 source_id 一起构成去重身份：同一个任务可能同时命中
     stale_task 和 overdue_task（source_id 相同），只按 source_id 会吞掉一条。

     condition_active（2026-11-12 补）记录「上一次同步时这个触发条件还在不在」：
     - 待处理行：条件还在 → 更新文案；条件已解除 → 自动关闭（status=resolved）。
     - 已处理行：条件持续存在 → 保持 resolved，不再反复生成新的待处理；
       条件中途解除再复发 → condition_active 变 0，下次同步生成一条新的待处理。

     没有这一列的话，用户处理过的提醒会在下一次审查后原样冒出来；
     或者条件恢复后永远不再提醒，两种都错。

     title / message / level 对 pending 行随同步更新（防状态变化），
     对 resolved 行保持处理那一刻的文案（历史留痕）。
     resolved_at 是 UTC（铁律 9），界面按项目时区显示。删项目级联删除。 */
  CREATE TABLE IF NOT EXISTS reminders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL,
    type TEXT NOT NULL,
    level TEXT NOT NULL,
    title TEXT NOT NULL,
    message TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    source_id TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    resolved_at TEXT,
    condition_active INTEGER NOT NULL DEFAULT 1,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
  );

  /* 同一项目、同一类型、同一对象只允许一条待处理记录。
     部分索引：已处理的历史行不参与去重，所以条件解除后复发可以再生成一条。
     （utils/reminders.ts 对里程碑临期 / 逾期做了同一规则族合并，
     由它在更新时就地改 type，不需要这里放宽） */
  CREATE UNIQUE INDEX IF NOT EXISTS idx_reminders_pending_unique
    ON reminders (project_id, type, source_id) WHERE status = 'pending';

  /* 列表主查询：按项目 + 状态过滤，按创建时间倒序；同一秒内靠 id 兜底
     （CLAUDE.md 第八节） */
  CREATE INDEX IF NOT EXISTS idx_reminders_list
    ON reminders (project_id, status, created_at DESC, id DESC);

  /* 「已处理」按处理时间倒序分组 */
  CREATE INDEX IF NOT EXISTS idx_reminders_resolved
    ON reminders (project_id, resolved_at DESC, id DESC);

  /* 外部数据接入配置（FR-13，P2）：项目与 GitHub / GitLab 仓库的绑定关系。
     一张表只放「连哪个平台的哪个仓库」和同步状态，不放任何工单 / PR / CI
     明细——那些是每次拉取时现查的远端数据，落库会立刻过期。

     access_token_encrypted 存的是密文（加密工具见 server/src/security/）：
     明文 token 不得落库、不得进日志、更不得进 Evidence Pack（铁律 8）。
     这一列只给远端采集用，任何拼 pack 的代码都不许读它。

     platform 目前只有 'github' / 'gitlab'，用英文枚举落库，界面映射中文
     （同铁律 10）。enabled 默认 0：配好了不等于授权生效，必须用户显式打开，
     对应需求文档 FR-13 的「需单独授权」。

     last_sync_at / last_sync_status 记录最近一次拉取的结果（success / failed），
     用于设置页展示「上次同步于 …」；失败原因不落这张表，进提醒工单，
     避免一列表格既是状态又是错误日志。

     删项目级联删除：集成配置是项目的附属物，项目没了配置就没有意义。 */
  CREATE TABLE IF NOT EXISTS project_integrations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL,
    platform TEXT NOT NULL DEFAULT 'github',
    repo_owner TEXT NOT NULL,
    repo_name TEXT NOT NULL,
    access_token_encrypted TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 0,
    last_sync_at TEXT,
    last_sync_status TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
  );

  /* 所有读取都按项目查（设置页、审查前取配置），按 project_id 建索引。
     不加 (project_id, platform) 唯一约束：首版没定死「一个项目只能接一个
     仓库」，同一个项目挂多个 GitHub 仓库是合理诉求，等真有这个需求再收紧 */
  CREATE INDEX IF NOT EXISTS idx_project_integrations_project
    ON project_integrations (project_id);

  /* 全局平台授权（2026-11-16 调整 FR-13 架构）：Token 是账号级的，不跟项目走。
     一个 GitHub 账号授权一次，所有接 GitHub 仓库的项目复用它——创建项目时
     那个「已授权平台」下拉框列的就是这张表。

     platform 唯一：一个平台只允许一份授权。重复授权走覆盖更新，不会在
     设置页里列出两条 GitHub。唯一约束自带索引（按 platform 查），
     不需要再单独建。

     account_name 是授权账号的展示名（如 paddie），只给界面回显用，
     不参与任何鉴权判断；取不到时允许 NULL。

     project_integrations 保留但暂时不再使用：它「按项目存 token」的模型
     已被这张表取代。等确认没有代码读它之后再删，现在删会连带丢掉已有的
     授权密文。

     access_token_encrypted 只存密文（server/src/utils/crypto.ts 的
     AES-256-CTR）。明文不得落库、不得进日志、不得出现在接口响应里
     （接口只回「已配置 / 未配置」），更不得进 Evidence Pack（铁律 8）。
     这一列只有采集适配器拼请求头时读。 */
  CREATE TABLE IF NOT EXISTS platform_credentials (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    platform TEXT NOT NULL UNIQUE,
    account_name TEXT,
    access_token_encrypted TEXT NOT NULL,
    /* 写成 TEXT + datetime('now')，和库里其他表一致：SQLite 的 DATETIME
       只是类型名，CURRENT_TIMESTAMP 存出来的也是同样格式的 UTC 字符串。
       updated_at 不会自动刷新，UPDATE 时要显式写（同其他表） */
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  /* 当前用户资料（单用户本地工具，固定只有一行 id = 1）。
     侧栏底部的姓名来自这里，PUT /api/user/profile 只允许改这一行。
     「个人工作空间」是界面固定文案，不属于用户资料，不存这张表。

     updated_at 显式写 datetime('now')：SQLite 的 DEFAULT 只在 INSERT 时生效
     （同其他表），UPDATE 时要自己写；存的是 UTC（铁律 9）。 */
  CREATE TABLE IF NOT EXISTS user_profile (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  /* 首次初始化写入默认姓名。INSERT OR IGNORE 保证重复启动不会把
     用户改过的名字覆盖回默认值（老库也会在启动时补上这张表和这一行） */
  INSERT OR IGNORE INTO user_profile (id, name) VALUES (1, '林远');

  /* 计划修改记录（FR-02）：任务 / 里程碑每次字段真的变化时追加一行。
     只增不改不删，是流水账，不是可由用户编辑的业务数据。

     entity_type + entity_id 故意不建外键：记录的价值在于「这行曾经怎么变过」，
     任务或里程碑后来被单独删掉时，历史不该跟着消失。entity_id 只作标识，
     不回查业务表；SQLite 的 AUTOINCREMENT 不会复用 id，不会串到新行上。
     只有删项目时整条历史一起删（project_id 外键级联）——项目都没了，
     它下面的计划无从谈起。

     operator 是「谁做的这次修改」。首版本地单人使用，前端不传时由
     utils/completion.ts 的 parseOperator 补成「当前用户」。

     old_value / new_value 存 TEXT：列值进来前统一 String()，null 表示空值。 */
  CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id INTEGER NOT NULL,
    field_changed TEXT NOT NULL,
    old_value TEXT,
    new_value TEXT,
    operator TEXT NOT NULL DEFAULT '当前用户',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
  );

  /* 按「某条任务的修改历史」查是主场景：实体 + 时间倒序，同一秒内用 id 兜底。
     索引以 project_id 开头，按项目查全部历史也能走前缀。 */
  CREATE INDEX IF NOT EXISTS idx_audit_logs_entity
    ON audit_logs (project_id, entity_type, entity_id, created_at DESC, id DESC);
`)
}

/* 历史清理（2026-12-08）相关索引。

   必须放在 migrateColumns 之后：老库的 reviews 可能还没有 parent_review_id，
   corrections 可能还没有 review_id；在补列前建索引会直接报
   「no such column」，把整个启动流程打死（db.spec 的「老库迁移」用例
   就是拿这种库来测的）。 */
function applyIndexes(db: Database.Database): void {
  db.exec(`
  /* 历史清理与「取最新快照」共用：按项目 + 时间倒序，同一秒内靠 id 兜底。
     没有它，清理时每条快照都要扫一遍同项目的历史。 */
  CREATE INDEX IF NOT EXISTS idx_snapshots_project_created
    ON snapshots (project_id, created_at DESC, id DESC);

  /* 外键子列索引：SQLite 执行 ON DELETE CASCADE / SET NULL 时，
     没有子列索引就要为每条父行扫一遍子表。删除 90 天前的快照会级联
     大量 reviews 行，这三个索引让级联和报告查询都走索引。 */
  CREATE INDEX IF NOT EXISTS idx_reviews_snapshot
    ON reviews (snapshot_id);
  CREATE INDEX IF NOT EXISTS idx_reviews_parent
    ON reviews (parent_review_id);
  CREATE INDEX IF NOT EXISTS idx_corrections_review
    ON corrections (review_id);
`)
}

/* 老库迁移：resolved_reminders 已废弃，先把历史行搬进 reminders，再删旧表。
   搬过来的行视为 pending 之外的已处理历史，created_at 用当时的 resolved_at
   （那是这张表里唯一已知的时间；没有更早的记录可回填）。
   condition_active 先记 1，第一次 syncReminders 会把已经解除的条件置 0。

   只在旧表存在时执行一次；搬完立刻 DROP，下次启动不会重复插入，
   也不会因为表还在而继续走旧代码路径。 */
function migrateLegacyReminders(db: Database.Database): void {
  const legacyRemindersTable = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'resolved_reminders'")
    .get() as { name: string } | undefined

  if (legacyRemindersTable) {
    /* 插入和删表放同一个事务：中途崩溃时要么都做、要么都没做，
     下次启动重来一遍也不会把历史行插两遍 */
    const migrated = db.transaction(() => {
      const changes = db
        .prepare(
          `INSERT INTO reminders (
           project_id, source_id, type, level, title, message,
           status, created_at, resolved_at, condition_active
         )
         SELECT project_id, source_id, type, level, title, message,
                'resolved', resolved_at, resolved_at, 1
         FROM resolved_reminders`,
        )
        .run().changes

      db.exec('DROP TABLE resolved_reminders')
      return changes
    })()

    console.log(`[DB] resolved_reminders 已迁移 ${migrated} 行到 reminders，旧表已删除`)
  }
}

/* 上面是 CREATE TABLE IF NOT EXISTS：库文件已经存在时整段都不生效，
   新加的列不会自己长出来。所以老库在这里补一次 ALTER TABLE。

   先查 PRAGMA table_info 再补，而不是无脑 ALTER 再吞异常：
   ALTER 失败时抛的 SQLite 错误里，除了「列已存在」还有「表不存在」
   「磁盘写不了」，一律吞掉的话后两种故障会静默到运行时才炸。 */
function migrateColumns(db: Database.Database): void {
  const projectColumns = new Set(
    (db.prepare('PRAGMA table_info(projects)').all() as { name: string }[]).map(
      (column) => column.name,
    ),
  )

  /* 列定义必须和上面 CREATE TABLE 里的一致，包括 DEFAULT：
   ALTER TABLE 加列时，默认值会写进表结构，老行读出来就是这里的值
   （auto_review_enabled 默认 0，也就是老项目不会被自动开启定时审查） */
  const projectColumnMigrations = [
    { name: 'auto_review_enabled', definition: 'INTEGER NOT NULL DEFAULT 0' },
    { name: 'cron_expression', definition: "TEXT DEFAULT '0 9 * * 1-5'" },
    { name: 'last_scheduled_at', definition: 'TEXT' },
    /* 错过补跑开关，2026-12-14 加（FR-05）。默认 1，老库升级后行为不变；
       关闭由用户在设置页 / 审查计划弹窗显式操作 */
    { name: 'catch_up_enabled', definition: 'INTEGER NOT NULL DEFAULT 1' },
    {
      name: 'milestone_reminder_days',
      definition: 'INTEGER NOT NULL DEFAULT 7',
    },
    { name: 'task_stale_days', definition: 'INTEGER NOT NULL DEFAULT 5' },
    {
      name: 'review_failed_reminder_enabled',
      definition: 'INTEGER NOT NULL DEFAULT 1',
    },
    /* 提醒规则单项开关，2026-12-11 加（FR-07）。默认 1，老库升级后
       所有规则照旧生成；关闭由用户在设置页显式操作 */
    { name: 'reminder_milestone_deadline_enabled', definition: 'INTEGER NOT NULL DEFAULT 1' },
    { name: 'reminder_stale_task_enabled', definition: 'INTEGER NOT NULL DEFAULT 1' },
    { name: 'reminder_overdue_task_enabled', definition: 'INTEGER NOT NULL DEFAULT 1' },
    { name: 'reminder_many_changes_enabled', definition: 'INTEGER NOT NULL DEFAULT 1' },
    { name: 'reminder_ai_failed_enabled', definition: 'INTEGER NOT NULL DEFAULT 1' },
    /* 历史保留天数，2026-12-08 加。这里给老库补列时默认 0（永久保留），
       和上面 CREATE TABLE 的 DEFAULT 90 故意不同：
       CREATE 只作用于新库 / 新表；老库升级时 ALTER 补出来的默认值会写进
       已有行，如果也是 90，升级后的第一次清理就会静默删掉用户的历史。
       新建项目由 routes/projects.ts 的 INSERT 显式写 90，不依赖这里 */
    { name: 'retention_days', definition: 'INTEGER NOT NULL DEFAULT 0' },
    /* AI 数据范围配置，2026-11-19 加。默认值和 CREATE TABLE 一致；
       老项目读出来就是默认值（计划 / Git 元数据开，代码 / 远端关），
       和它们此前的实际行为一样，不需要回填 */
    { name: 'ai_api_mode', definition: "TEXT NOT NULL DEFAULT 'api_key'" },
    { name: 'share_plan', definition: 'INTEGER NOT NULL DEFAULT 1' },
    { name: 'share_git_meta', definition: 'INTEGER NOT NULL DEFAULT 1' },
    { name: 'share_code_content', definition: 'INTEGER NOT NULL DEFAULT 0' },
    { name: 'share_remote_status', definition: 'INTEGER NOT NULL DEFAULT 0' },
    /* 外部平台绑定，2026-11-17 加。老库里的行读出来是 NULL，语义就是
     「本地仓库」——这正是老数据的真实情况，不需要回填 */
    { name: 'external_platform', definition: 'TEXT' },
    { name: 'repo_owner', definition: 'TEXT' },
    { name: 'repo_name', definition: 'TEXT' },
  ] as const

  for (const column of projectColumnMigrations) {
    if (projectColumns.has(column.name)) continue
    db.exec(`ALTER TABLE projects ADD COLUMN ${column.name} ${column.definition}`)
    console.log(`[DB] projects 表补列：${column.name}`)
  }

  /* milestones 的补列。completed_at 是 2026-11-04 加的：里程碑改成 done 的
   时刻，口径同 tasks.completed_at。老库里已经 done 的里程碑读出来是 NULL，
   不回填——手上的 updated_at 可能被改标题刷新过，拿它当完成时间正是
   tasks 那边修掉的误差。这些历史里程碑不会出现在「本周期完成」里，
   要等它们下一次 done → 其他 → done 之后才开始有记录 */
  const milestoneColumns = new Set(
    (db.prepare('PRAGMA table_info(milestones)').all() as { name: string }[]).map(
      (column) => column.name,
    ),
  )

  const milestoneColumnMigrations = [
    { name: 'completed_at', definition: 'TEXT' },
    /* completed_by / completion_source 是 2026-11-04 加的（操作审计）：
     老库里已经 done 的里程碑读出来是 NULL，不回填——当时没有任何记录
     说明是谁、从哪标的，补只能靠猜。这些历史里程碑的副文本一律按
     「无操作人信息」降级 */
    { name: 'completed_by', definition: 'TEXT' },
    { name: 'completion_source', definition: 'TEXT' },
  ] as const

  for (const column of milestoneColumnMigrations) {
    if (milestoneColumns.has(column.name)) continue
    db.exec(`ALTER TABLE milestones ADD COLUMN ${column.name} ${column.definition}`)
    console.log(`[DB] milestones 表补列：${column.name}`)
  }

  /* reviews 的补列同理。title 是 2026-10-22 加的（Agent设计规范 3.1）：
   报告页的大字标题。原先只能拿 summary 的第一句，带铺垫、不够凝练，
   所以让模型单独给一句 20 字内的结论。老库里已有的 reviews 没有这个值，
   读出来是 NULL，前端按「无标题」降级，不回填 */
  const reviewColumns = new Set(
    (db.prepare('PRAGMA table_info(reviews)').all() as { name: string }[]).map(
      (column) => column.name,
    ),
  )

  /* summary_advice / action_items 是 2026-10-26 加的（Agent设计规范 3.1，
   PROMPT_VERSION v3.0）：建议拆成「总结性建议 + 具体行动项」两层。
   老库里已有行没有这两个值，读出来是 NULL；报告接口对 action_items
   回退到旧的 next_actions 列，summary_advice 没有可回退的来源，保持 NULL */
  /* parent_review_id 是 2026-10-29 加的（反馈重新评估）：
   ALTER 加带 REFERENCES 的列，SQLite 要求默认值为 NULL，这里正好不写默认值

   trigger_type 早就在 CREATE TABLE 里，2026-10-29 补进迁移列表是为了
   更老的库（M1 建表前就存在、后来只跑过上面那段 CREATE IF NOT EXISTS 的）：
   那一版 reviews 没有这一列，报告页读出来全是 undefined。老行默认记成
   'manual'——那时只有手动审查一个入口，这个默认值说的是事实，不是猜的 */
  const reviewColumnMigrations = [
    { name: 'title', definition: 'TEXT' },
    /* concise_evidence 是 2026-11-03 加的（Agent设计规范 3.1）：项目详情页
     「本次审查」卡片的一段纯事实摘要。老行读出来是 NULL，前端回退到 summary，
     不回填——当时的模型没有输出过这个字段，补只能靠猜 */
    { name: 'concise_evidence', definition: 'TEXT' },
    { name: 'summary_advice', definition: 'TEXT' },
    { name: 'action_items', definition: 'TEXT' },
    {
      name: 'parent_review_id',
      definition: 'INTEGER REFERENCES reviews(id) ON DELETE SET NULL',
    },
    { name: 'trigger_type', definition: "TEXT NOT NULL DEFAULT 'manual'" },
  ] as const

  for (const column of reviewColumnMigrations) {
    if (reviewColumns.has(column.name)) continue
    db.exec(`ALTER TABLE reviews ADD COLUMN ${column.name} ${column.definition}`)
    console.log(`[DB] reviews 表补列：${column.name}`)
  }

  /* corrections 的补列：review_id 是 2026-10-29 加溯源链路时补的。
   老库里的纠错行读出来是 NULL（那时还没有「反馈挂在哪份报告上」这个概念），
   不回填——补只能靠猜，写一个错的关系比没有关系更糟。
   同样受 SQLite 的限制：ALTER 加带 REFERENCES 的列必须默认 NULL，这里正好不写 */
  const correctionColumns = new Set(
    (db.prepare('PRAGMA table_info(corrections)').all() as { name: string }[]).map(
      (column) => column.name,
    ),
  )

  const correctionColumnMigrations = [
    {
      name: 'review_id',
      definition: 'INTEGER REFERENCES reviews(id) ON DELETE SET NULL',
    },
    /* status 是 2026-10-29 加版本树时补的列。老库里的纠错行一律读成
     'active'：这些反馈当初确实生效过，也没有任何记录说明它们被撤回过 */
    { name: 'status', definition: "TEXT NOT NULL DEFAULT 'active'" },
  ] as const

  for (const column of correctionColumnMigrations) {
    if (correctionColumns.has(column.name)) continue
    db.exec(`ALTER TABLE corrections ADD COLUMN ${column.name} ${column.definition}`)
    console.log(`[DB] corrections 表补列：${column.name}`)
  }

  /* tasks 的补列同理。assignee 是 2026-10-27 加的：任务负责人，选填。
   老库里已有的任务没有这个值，读出来是 NULL，前端按「未指派」显示破折号，
   不回填——首版是本地单人使用，历史任务本来就没派给谁

   completed_at 是 2026-10-30 加的：任务改成 done 的时刻。老库里已经 done 的
   任务读出来是 NULL，同样不回填——手上只有 updated_at，而它可能是改标题
   刷新的，拿它当完成时间正是这次要修掉的误差。这些历史任务不会出现在
   「本周期完成」里，要从它们下一次 done → 其他 → done 之后才开始有记录 */
  const taskColumns = new Set(
    (db.prepare('PRAGMA table_info(tasks)').all() as { name: string }[]).map(
      (column) => column.name,
    ),
  )

  const taskColumnMigrations = [
    { name: 'assignee', definition: 'TEXT' },
    { name: 'completed_at', definition: 'TEXT' },
    /* completed_by / completion_source 是 2026-11-04 加的（操作审计），
     口径同 milestones：老库里已经 done 的任务读出来是 NULL，不回填。
     assignee 不能拿来顶替 completed_by：它是「谁负责」，不是「谁点的完成」，
     两者在单人使用下常常是同一个人，但那只是巧合，不是证据 */
    { name: 'completed_by', definition: 'TEXT' },
    { name: 'completion_source', definition: 'TEXT' },
  ] as const

  for (const column of taskColumnMigrations) {
    if (taskColumns.has(column.name)) continue
    db.exec(`ALTER TABLE tasks ADD COLUMN ${column.name} ${column.definition}`)
    console.log(`[DB] tasks 表补列：${column.name}`)
  }

  /* snapshots 的补列：completion_rate 是 2026-10-30 加的。
   老库里已有的快照读出来是 NULL，不回填——当时根本没记这个数，
   按现在的任务状态反推出来的是「今天」的完成率，挂到一条上周的快照上，
   会让模型把它当成上周的真实值去算增量，比没有对比更糟。
   这些老快照只能作为 previous 缺位处理，Prompt 会退化成「只报当前完成率」 */
  const snapshotColumns = new Set(
    (db.prepare('PRAGMA table_info(snapshots)').all() as { name: string }[]).map(
      (column) => column.name,
    ),
  )

  const snapshotColumnMigrations = [
    { name: 'completion_rate', definition: 'INTEGER' },
    /* changed_files_stats 是 2026-11-11 加的：每个变更文件的增删行数。
     老快照读出来是 NULL，不回填——当时没跑 numstat，按当前工作区反推
     出来的是「今天」的统计，挂到一条旧快照上会让模型和时间对不上，
     界面也显示「—」而不是一个看起来像当时事实的数字 */
    { name: 'changed_files_stats', definition: 'TEXT' },
    /* 外部平台快照的 PR 数据，2026-11-17 加。老快照读出来是 NULL，
     语义是「本地仓库快照」——老数据全是本地的，不需要回填 */
    { name: 'external_data', definition: 'TEXT' },
  ] as const

  for (const column of snapshotColumnMigrations) {
    if (snapshotColumns.has(column.name)) continue
    db.exec(`ALTER TABLE snapshots ADD COLUMN ${column.name} ${column.definition}`)
    console.log(`[DB] snapshots 表补列：${column.name}`)
  }
}

/* projects.repo_path 的数据迁移（2026-12-17）。

   历史数据里本地路径可能混着正斜杠 / 反斜杠 / 尾部斜杠，外部项目则把
   repo_path 存成 owner/repo。这里每次启动时做一次幂等整理：
   - 本地项目：能规范化的批量换成 path.resolve 的结果；C:foo、相对路径
     这类无法识别的脏数据保持原值并打日志，不自动猜；
   - 外部项目：按 external_platform + repo_owner + repo_name 生成完整
     仓库链接；绑定列缺失或平台未知的同样跳过并打日志。
   目标路径与其他项目冲突时也跳过——repo_path 有 UNIQUE 约束，硬改会让
   启动失败，或者把另一个项目的唯一标识覆盖掉。
   只改 projects.repo_path，不动关联的项目绑定、快照、报告等数据。 */
interface ProjectRepoPathRow {
  id: number
  repo_path: string
  external_platform: string | null
  repo_owner: string | null
  repo_name: string | null
}

function migrateProjectRepoPaths(db: Database.Database): void {
  const rows = db
    .prepare(
      'SELECT id, repo_path, external_platform, repo_owner, repo_name FROM projects ORDER BY id ASC',
    )
    .all() as ProjectRepoPathRow[]
  if (rows.length === 0) return

  interface PlannedRow {
    row: ProjectRepoPathRow
    target: string | null
    key: string
    error: string | null
  }

  const planned: PlannedRow[] = rows.map((row) => {
    if (row.external_platform !== null) {
      const owner = row.repo_owner?.trim() ?? ''
      const repo = row.repo_name?.trim() ?? ''
      if (!isPlatform(row.external_platform) || !owner || !repo) {
        return {
          row,
          target: null,
          key: `external:${row.repo_path.toLowerCase()}`,
          error: '外部仓库绑定信息不完整或平台未知',
        }
      }
      const target = buildExternalRepoUrl(row.external_platform, owner, repo)
      return {
        row,
        target,
        key: `external:${target.toLowerCase()}`,
        error: null,
      }
    }

    const normalized = normalizeLocalRepoPath(row.repo_path)
    if (!normalized.ok) {
      return {
        row,
        target: null,
        key: `local:${localRepoPathKey(row.repo_path)}`,
        error: normalized.error,
      }
    }
    return {
      row,
      target: normalized.path,
      key: `local:${localRepoPathKey(normalized.path)}`,
      error: null,
    }
  })

  /* 不改的行（已经规范 / 脏数据跳过）先占据自己的路径与比较键，
     后面要改的行若撞上它们就跳过，避免 UNIQUE 冲突或两个项目归一成同一个 */
  const occupiedExact = new Set<string>()
  const occupiedKeys = new Set<string>()
  for (const item of planned) {
    if (item.target !== null && item.target !== item.row.repo_path) continue
    occupiedExact.add(item.row.repo_path)
    occupiedKeys.add(item.key)
  }

  const update = db.prepare('UPDATE projects SET repo_path = ? WHERE id = ?')
  const pending: { id: number; target: string; key: string }[] = []

  for (const item of planned) {
    if (item.target === null) {
      console.warn(
        `[DB] 项目 ${item.row.id} 的 repo_path 无法自动规范化，已保持原值：${item.row.repo_path}（${item.error ?? '未知原因'}）`,
      )
      continue
    }
    if (item.target === item.row.repo_path) continue
    if (occupiedExact.has(item.target) || occupiedKeys.has(item.key)) {
      console.warn(
        `[DB] 项目 ${item.row.id} 的 repo_path 规范化后与其他项目冲突，已保持原值：${item.row.repo_path} → ${item.target}`,
      )
      continue
    }
    occupiedExact.add(item.target)
    occupiedKeys.add(item.key)
    pending.push({ id: item.row.id, target: item.target, key: item.key })
  }

  if (pending.length === 0) return

  db.transaction(() => {
    for (const item of pending) {
      update.run(item.target, item.id)
    }
  })()
  console.log(`[DB] projects.repo_path 已规范化 ${pending.length} 行`)
}

/* 外部项目唯一性：平台 + owner + repo（大小写不敏感）。repo_path 的 UNIQUE
   约束是整串精确比较，盖不住「同一平台同一仓库大小写不同」或「不同平台
   同名仓库」这两类情况；这个部分唯一索引只约束外部项目，本地路径继续走
   repo_path UNIQUE。老库里若已有重复外部仓库，索引建不起来——记日志跳过，
   不因为历史脏数据把整个启动流程打死，接口层仍会按三列查重 */
function applyProjectRepoIndexes(db: Database.Database): void {
  try {
    db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_projects_external_unique
        ON projects (external_platform, lower(repo_owner), lower(repo_name))
        WHERE external_platform IS NOT NULL
    `)
  } catch (err) {
    console.warn(
      '[DB] 外部项目唯一索引创建失败（可能存在重复仓库），已跳过：',
      err instanceof Error ? err.message : String(err),
    )
  }
}

/* 业务单例：路由、定时任务、采集器都 import { db }。
   模块加载时初始化一次，之后 getDb() 始终返回同一条连接；
   测试要独立的干净库，直接用 initDb(':memory:') 新建，不碰这条单例。 */
let singleton: Database.Database | null = null

export function getDb(): Database.Database {
  if (!singleton) {
    singleton = initDb(defaultDbPath)
  }
  return singleton
}

export const db = getDb()
