import path from 'node:path'

/* 本地仓库路径规范化。

   同一台机器上的同一个目录可能被写成 C:/Users/x/repo、C:\Users\x\repo\
   或带重复斜杠的形式。它们指向同一个仓库，直接拿去查重 / 存库会被当成
   不同路径；Windows 上还额外有 C:relative（盘符相对路径）这种看着像
   绝对路径、其实不是的写法。这里统一收口成 path.resolve 的结果：
   - 必须是绝对路径（C:foo、./repo、repo 一律拒绝）；
   - 分隔符按当前平台统一（Windows 上是反斜杠）；
   - 去掉尾部多余斜杠（根目录 C:\ 保留）；
   - 只做路径结构规范化，不检查目录是否存在——存在性与 Git 仓库校验
     由 repoCheck.ts 负责，迁移时也不该因为磁盘暂时不可用就拒绝整理路径 */

export type LocalPathNormalizeResult = { ok: true; path: string } | { ok: false; error: string }

// 盘符后没有紧跟分隔符：C:foo / C: 都属于盘符相对路径，不是绝对路径
const DRIVE_RELATIVE = /^[A-Za-z]:(?![\\/])/

export function normalizeLocalRepoPath(input: string): LocalPathNormalizeResult {
  const trimmed = input.trim()
  if (!trimmed) return { ok: false, error: '仓库路径不能为空' }
  if (trimmed.includes('\0')) return { ok: false, error: '仓库路径包含非法字符' }
  if (DRIVE_RELATIVE.test(trimmed)) {
    return { ok: false, error: '必须是完整的绝对路径（盘符后需要路径分隔符）' }
  }
  if (!path.isAbsolute(trimmed)) {
    return { ok: false, error: '必须是绝对路径' }
  }

  // path.resolve 会做 normalize 并去掉尾部多余斜杠；根目录的分隔符会保留
  return { ok: true, path: path.resolve(trimmed) }
}

/* 查重用的比较键。Windows 路径大小写不敏感，C:\Repo 和 c:\repo 是同一个
   目录；其他平台保持大小写敏感。无法规范化的历史脏数据退回原始文本的
   轻量整理，只用于避免误判重复，不用于写库 */
export function localRepoPathKey(input: string): string {
  const normalized = normalizeLocalRepoPath(input)
  const value = normalized.ok ? normalized.path : input.trim().replace(/[\\/]+$/, '')
  return process.platform === 'win32' ? value.toLowerCase() : value
}
