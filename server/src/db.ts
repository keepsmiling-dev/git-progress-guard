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

// 新建数据库
export const db = new Database(dbPath)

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
    summary TEXT,
    evidence TEXT,
    risks TEXT,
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
`)