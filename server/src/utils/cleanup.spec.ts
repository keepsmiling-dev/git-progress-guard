import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../db'
import { cleanupProject, runCleanupAll } from './cleanup'

/* 历史清理的集成测试（方案 6.7 的 9 条）。

   用 db.ts 的单例连接：VITEST 下它固定是 ':memory:'，不会碰
   server/data.db。每个用例前清空业务表，表结构由 db.ts 统一建好。 */

let projectSeq = 0

function resetDatabase(): void {
  /* 先删子表再删父表，避免外键挡住；顺序和依赖方向一致 */
  db.exec(`
    DELETE FROM reminders;
    DELETE FROM corrections;
    DELETE FROM reviews;
    DELETE FROM snapshots;
    DELETE FROM projects;
  `)
  projectSeq = 0
}

function createProject(retentionDays: number): number {
  projectSeq += 1
  const info = db
    .prepare('INSERT INTO projects (name, repo_path, retention_days) VALUES (?, ?, ?)')
    .run(`P${projectSeq}`, `/tmp/p${projectSeq}`, retentionDays)

  return Number(info.lastInsertRowid)
}

function createSnapshot(
  projectId: number,
  status: 'success' | 'failed',
  offsetDays: number,
): number {
  const info = db
    .prepare(
      "INSERT INTO snapshots (project_id, status, created_at) VALUES (?, ?, datetime('now', ?))",
    )
    .run(projectId, status, `-${offsetDays} days`)

  return Number(info.lastInsertRowid)
}

function createReview(
  projectId: number,
  snapshotId: number,
  options: { parentReviewId?: number; offsetDays?: number } = {},
): number {
  const info = db
    .prepare(
      `INSERT INTO reviews (project_id, snapshot_id, plan_snapshot, parent_review_id, created_at)
       VALUES (?, ?, '{}', ?, datetime('now', ?))`,
    )
    .run(projectId, snapshotId, options.parentReviewId ?? null, `-${options.offsetDays ?? 0} days`)

  return Number(info.lastInsertRowid)
}

function createCorrection(projectId: number, reviewId: number): number {
  const info = db
    .prepare('INSERT INTO corrections (project_id, review_id, content) VALUES (?, ?, ?)')
    .run(projectId, reviewId, '这条评估有误')

  return Number(info.lastInsertRowid)
}

function createReminder(
  projectId: number,
  sourceId: string,
  status: 'pending' | 'resolved',
): number {
  const info = db
    .prepare(
      `INSERT INTO reminders (project_id, type, level, title, status, source_id)
       VALUES (?, 'git_collection_failed', 'danger', '代码采集失败', ?, ?)`,
    )
    .run(projectId, status, sourceId)

  return Number(info.lastInsertRowid)
}

function countRows(table: string): number {
  return (db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get() as { count: number }).count
}

function hasRow(table: string, id: number): boolean {
  return db.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(id) !== undefined
}

beforeEach(resetDatabase)

describe('历史清理', () => {
  it('只删超过保留期且不满足基线保护的快照，最新成功快照与最新快照都保留', () => {
    const projectId = createProject(90)
    const oldSuccess = createSnapshot(projectId, 'success', 100)
    const recentSuccess = createSnapshot(projectId, 'success', 80)
    const latestFailed = createSnapshot(projectId, 'failed', 10)

    const result = cleanupProject(projectId)

    expect(result).not.toBeNull()
    expect(result?.snapshots).toBe(1)
    expect(hasRow('snapshots', oldSuccess)).toBe(false)
    expect(hasRow('snapshots', recentSuccess)).toBe(true)
    expect(hasRow('snapshots', latestFailed)).toBe(true)
  })

  it('项目只有一条超期成功快照时，作为基线完整保留', () => {
    const projectId = createProject(90)
    const onlySuccess = createSnapshot(projectId, 'success', 120)

    const result = cleanupProject(projectId)

    expect(result?.snapshots).toBe(0)
    expect(result?.protectedSnapshots).toBe(1)
    expect(hasRow('snapshots', onlySuccess)).toBe(true)
  })

  it('删除快照级联删除报告，纠错内容保留但 review_id 置 NULL', () => {
    const projectId = createProject(90)
    const oldSuccess = createSnapshot(projectId, 'success', 100)
    createSnapshot(projectId, 'success', 50)
    const oldReview = createReview(projectId, oldSuccess, { offsetDays: 100 })
    const correctionId = createCorrection(projectId, oldReview)

    const result = cleanupProject(projectId)

    expect(result?.reviews).toBe(1)
    expect(result?.corrections).toBe(1)
    expect(countRows('reviews')).toBe(0)

    const correction = db
      .prepare('SELECT review_id, content FROM corrections WHERE id = ?')
      .get(correctionId) as { review_id: number | null; content: string }

    expect(correction.review_id).toBeNull()
    expect(correction.content).toBe('这条评估有误')
  })

  it('父报告被删时子报告保留，parent_review_id 置 NULL', () => {
    const projectId = createProject(90)
    const oldSuccess = createSnapshot(projectId, 'success', 100)
    const newerSuccess = createSnapshot(projectId, 'success', 50)
    const parentReview = createReview(projectId, oldSuccess, { offsetDays: 100 })
    const childReview = createReview(projectId, newerSuccess, {
      parentReviewId: parentReview,
      offsetDays: 0,
    })

    const result = cleanupProject(projectId)

    expect(result?.parentLinks).toBe(1)
    expect(hasRow('reviews', parentReview)).toBe(false)

    const child = db
      .prepare('SELECT parent_review_id FROM reviews WHERE id = ?')
      .get(childReview) as { parent_review_id: number | null }

    expect(child.parent_review_id).toBeNull()
  })

  it('保留期内新报告挂着的旧快照不会被删（P3）', () => {
    const projectId = createProject(90)
    const oldSuccess = createSnapshot(projectId, 'success', 100)
    createSnapshot(projectId, 'success', 50)
    const freshReview = createReview(projectId, oldSuccess, { offsetDays: 0 })

    const result = cleanupProject(projectId)

    expect(result?.snapshots).toBe(0)
    expect(hasRow('snapshots', oldSuccess)).toBe(true)
    expect(hasRow('reviews', freshReview)).toBe(true)
  })

  it('pending 提醒随快照删除，resolved 提醒保留', () => {
    const projectId = createProject(90)
    const oldSuccess = createSnapshot(projectId, 'success', 100)
    createSnapshot(projectId, 'success', 10)
    const pendingId = createReminder(projectId, `snapshot:${oldSuccess}`, 'pending')
    const resolvedId = createReminder(projectId, `snapshot:${oldSuccess}`, 'resolved')

    const result = cleanupProject(projectId)

    expect(result?.reminders).toBe(1)
    expect(hasRow('reminders', pendingId)).toBe(false)
    expect(hasRow('reminders', resolvedId)).toBe(true)
  })

  it('retention_days = 0 时完全不动，runCleanupAll 也不扫描该项目', () => {
    const projectId = createProject(0)
    const oldSuccess = createSnapshot(projectId, 'success', 120)

    const result = cleanupProject(projectId)
    const run = runCleanupAll()

    expect(result?.cutoff).toBeNull()
    expect(result?.snapshots).toBe(0)
    expect(run.results).toHaveLength(0)
    expect(hasRow('snapshots', oldSuccess)).toBe(true)
  })

  it('删除中途失败时整个项目事务回滚，不留下删了一半的数据', () => {
    const projectId = createProject(90)
    const oldSuccess = createSnapshot(projectId, 'success', 100)
    createSnapshot(projectId, 'success', 10)
    const reminderId = createReminder(projectId, `snapshot:${oldSuccess}`, 'pending')

    db.exec(`
      CREATE TRIGGER cleanup_abort
      BEFORE DELETE ON snapshots
      BEGIN
        SELECT RAISE(ABORT, 'boom');
      END;
    `)

    try {
      expect(() => cleanupProject(projectId)).toThrow()
    } finally {
      db.exec('DROP TRIGGER IF EXISTS cleanup_abort')
    }

    expect(countRows('snapshots')).toBe(2)
    expect(hasRow('reminders', reminderId)).toBe(true)
  })

  it('清理后外键检查无孤儿行', () => {
    const projectId = createProject(90)
    const oldSuccess = createSnapshot(projectId, 'success', 100)
    const newerSuccess = createSnapshot(projectId, 'success', 50)
    const parentReview = createReview(projectId, oldSuccess, { offsetDays: 100 })
    createCorrection(projectId, parentReview)
    createReview(projectId, newerSuccess, { parentReviewId: parentReview })
    createReminder(projectId, `snapshot:${oldSuccess}`, 'pending')

    cleanupProject(projectId)

    expect(db.pragma('foreign_key_check')).toEqual([])
  })

  it('dry-run 只统计影响，不删除任何数据', () => {
    const projectId = createProject(90)
    const oldSuccess = createSnapshot(projectId, 'success', 100)
    createSnapshot(projectId, 'success', 10)

    const result = cleanupProject(projectId, { dryRun: true })

    expect(result?.dryRun).toBe(true)
    expect(result?.snapshots).toBe(1)
    expect(hasRow('snapshots', oldSuccess)).toBe(true)
  })
})
