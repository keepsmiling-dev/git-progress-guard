import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { localRepoPathKey, normalizeLocalRepoPath } from './repoPath'

describe('normalizeLocalRepoPath', () => {
  const dir = path.resolve(os.tmpdir(), 'gpg-repo-path-test')

  it('正斜杠、尾部斜杠、重复斜杠都归一成 path.resolve 的结果', () => {
    const forward = `${dir.replace(/\\/g, '/')}//`
    const result = normalizeLocalRepoPath(forward)
    expect(result).toEqual({ ok: true, path: dir })
  })

  it('反斜杠写法和带尾部反斜杠的写法归一成同一路径', () => {
    const result = normalizeLocalRepoPath(`${dir}\\`)
    expect(result).toEqual({ ok: true, path: dir })
  })

  it('拒绝盘符相对路径 C:foo 和 C:', () => {
    expect(normalizeLocalRepoPath('C:foo')).toMatchObject({ ok: false })
    expect(normalizeLocalRepoPath('C:')).toMatchObject({ ok: false })
  })

  it('拒绝相对路径和空路径', () => {
    expect(normalizeLocalRepoPath('repo')).toMatchObject({ ok: false })
    expect(normalizeLocalRepoPath('./repo')).toMatchObject({ ok: false })
    expect(normalizeLocalRepoPath('   ')).toMatchObject({ ok: false })
    expect(normalizeLocalRepoPath('')).toMatchObject({ ok: false })
  })

  it('拒绝含 NUL 字符的路径', () => {
    expect(normalizeLocalRepoPath(`${dir}\0evil`)).toMatchObject({ ok: false })
  })

  it('localRepoPathKey 把不同斜杠 / 尾部斜杠视为同一个键', () => {
    const forward = `${dir.replace(/\\/g, '/')}/`
    expect(localRepoPathKey(forward)).toBe(localRepoPathKey(dir))
  })
})
