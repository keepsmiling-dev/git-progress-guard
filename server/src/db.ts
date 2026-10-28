import Database from 'better-sqlite3'
import path from 'node:path'
import fs from 'node:fs'

/* 数据库固定放 server/data.db，用本文件的位置定位，不用 process.cwd()。
   cwd 是「在哪儿敲的命令」，不是「代码在哪儿」：在仓库根目录跑
   npx tsx server/src/index.ts 和在 server/ 里跑，cwd 不同，
   data.db 就会落到两个地方——看起来就像数据丢了。

   用 __dirname 而不是 import.meta.url：后端是 CJS
   （package.json 里 type: commonjs，tsx 把 import 转成 require），
   tsconfig 的 module 也是 commonjs，写 import.meta.url 直接编译不过
   （TS1470）。__dirname 由 @types/node 声明，运行时也真有 */
const dbPath = path.join(__dirname, '..', 'data.db')

/* SQLite 不会自己建目录，父目录不存在时 new Database() 直接
   报 SQLITE_CANTOPEN。现在路径是 server/，这个目录一定存在，
   这一行是防着以后把库挪进子目录；recursive 对已存在的目录是空操作 */
fs.mkdirSync(path.dirname(dbPath), { recursive: true })

/* timeout 交给 better-sqlite3 设 busy_timeout：另一条连接正在写时，
   这里最多等 5 秒再报 SQLITE_BUSY，而不是立刻失败。手动审查、定时审查
   和评估结果落库会同时发生，没有这个等待，PUT /api/tasks/:id 这类
   短写操作很容易撞上锁直接 500 */
export const db = new Database(dbPath, { timeout: 5000 })

/* 开启 WAL：读写不互斥，写操作不再阻塞查询。
   切换 WAL 要拿数据库的排他锁，旧进程还没退干净时会抛 SQLITE_BUSY。
   这里绝不能让它冒出去：WAL 是写进数据库头的持久设置，这次没切上，
   下次启动会补上；为了一个可以下次再来的优化把整个服务打死不值当 */
try {
  db.pragma('journal_mode = WAL')
} catch (err) {
  console.warn(
    '[DB] WAL 模式启用失败（可能是旧进程未退出），将在下次启动时重试',
    err instanceof Error ? err.message : String(err)
  )
}

// SQLite 默认不开外键，必须手动开
db.pragma('foreign_keys = ON')

// 执行SQL语句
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
    milestone_reminder_days INTEGER NOT NULL DEFAULT 7,
    task_stale_days INTEGER NOT NULL DEFAULT 5,
    review_failed_reminder_enabled INTEGER NOT NULL DEFAULT 1,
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
    untracked_count INTEGER,
    error_message TEXT,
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
    ai_status TEXT,
    title TEXT,
    summary TEXT,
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
    FOREIGN KEY (snapshot_id) REFERENCES snapshots(id) ON DELETE CASCADE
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
     只存文本，不存「改了哪条结论」——M3 的评估还没有落 reviews，
     现在没有稳定的评估行可挂。task_id 是「这条纠错针对哪个任务」，
     选填：既可能是整次评估判断错了，也可能是某个任务被误标。

     task_id 用 ON DELETE SET NULL 而不是 CASCADE：纠错内容是用户写的
     历史结论，删掉一个任务不该连带把「当时为什么这么判」一起抹掉；
     置 NULL 后会显示成项目级纠错，内容仍在。项目和 milestones 的
     级联口径保持一致（删项目才会连带删纠错） */
  CREATE TABLE IF NOT EXISTS corrections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL,
    task_id INTEGER,
    content TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
    FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE SET NULL
  );
`)

/* 上面是 CREATE TABLE IF NOT EXISTS：库文件已经存在时整段都不生效，
   新加的列不会自己长出来。所以老库在这里补一次 ALTER TABLE。

   先查 PRAGMA table_info 再补，而不是无脑 ALTER 再吞异常：
   ALTER 失败时抛的 SQLite 错误里，除了「列已存在」还有「表不存在」
   「磁盘写不了」，一律吞掉的话后两种故障会静默到运行时才炸。 */
const projectColumns = new Set(
  (db.prepare('PRAGMA table_info(projects)').all() as { name: string }[]).map(
    (column) => column.name
  )
)

/* 列定义必须和上面 CREATE TABLE 里的一致，包括 DEFAULT：
   ALTER TABLE 加列时，默认值会写进表结构，老行读出来就是这里的值
   （auto_review_enabled 默认 0，也就是老项目不会被自动开启定时审查） */
const projectColumnMigrations = [
  { name: 'auto_review_enabled', definition: 'INTEGER NOT NULL DEFAULT 0' },
  { name: 'cron_expression', definition: "TEXT DEFAULT '0 9 * * 1-5'" },
  { name: 'last_scheduled_at', definition: 'TEXT' },
  {
    name: 'milestone_reminder_days',
    definition: 'INTEGER NOT NULL DEFAULT 7',
  },
  { name: 'task_stale_days', definition: 'INTEGER NOT NULL DEFAULT 5' },
  {
    name: 'review_failed_reminder_enabled',
    definition: 'INTEGER NOT NULL DEFAULT 1',
  },
] as const

for (const column of projectColumnMigrations) {
  if (projectColumns.has(column.name)) continue
  db.exec(`ALTER TABLE projects ADD COLUMN ${column.name} ${column.definition}`)
  console.log(`[DB] projects 表补列：${column.name}`)
}

/* reviews 的补列同理。title 是 2026-10-22 加的（Agent设计规范 3.1）：
   报告页的大字标题。原先只能拿 summary 的第一句，带铺垫、不够凝练，
   所以让模型单独给一句 20 字内的结论。老库里已有的 reviews 没有这个值，
   读出来是 NULL，前端按「无标题」降级，不回填 */
const reviewColumns = new Set(
  (db.prepare('PRAGMA table_info(reviews)').all() as { name: string }[]).map(
    (column) => column.name
  )
)

/* summary_advice / action_items 是 2026-10-26 加的（Agent设计规范 3.1，
   PROMPT_VERSION v3.0）：建议拆成「总结性建议 + 具体行动项」两层。
   老库里已有行没有这两个值，读出来是 NULL；报告接口对 action_items
   回退到旧的 next_actions 列，summary_advice 没有可回退的来源，保持 NULL */
const reviewColumnMigrations = [
  { name: 'title', definition: 'TEXT' },
  { name: 'summary_advice', definition: 'TEXT' },
  { name: 'action_items', definition: 'TEXT' },
] as const

for (const column of reviewColumnMigrations) {
  if (reviewColumns.has(column.name)) continue
  db.exec(`ALTER TABLE reviews ADD COLUMN ${column.name} ${column.definition}`)
  console.log(`[DB] reviews 表补列：${column.name}`)
}

/* tasks 的补列同理。assignee 是 2026-10-27 加的：任务负责人，选填。
   老库里已有的任务没有这个值，读出来是 NULL，前端按「未指派」显示破折号，
   不回填——首版是本地单人使用，历史任务本来就没派给谁 */
const taskColumns = new Set(
  (db.prepare('PRAGMA table_info(tasks)').all() as { name: string }[]).map(
    (column) => column.name
  )
)

const taskColumnMigrations = [{ name: 'assignee', definition: 'TEXT' }] as const

for (const column of taskColumnMigrations) {
  if (taskColumns.has(column.name)) continue
  db.exec(`ALTER TABLE tasks ADD COLUMN ${column.name} ${column.definition}`)
  console.log(`[DB] tasks 表补列：${column.name}`)
}
