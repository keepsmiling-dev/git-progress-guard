/* 「变更记录」Tab 里文件条目的公共形状与文案。

   展开后的 CommitFileList 和顶部「尚未提交的本地变更」共用这一份：
   两处各写一套状态文案，同一个文件会在一个地方显示「修改」、
   另一个地方显示「变更」，对着看会以为不是同一件事。

   状态名和 GitView 的 fileStatus 保持同一套（modified / added / ...）；
   接口给的是 git 的单字母码，由 commitFileStatusFromGit 在这一层翻译，
   CommitFileList 和模板只认枚举。 */

export type CommitFileStatus =
  | 'modified'
  | 'added'
  | 'deleted'
  | 'renamed'
  | 'untracked'
  | 'changed'

export interface CommitFile {
  /* 相对仓库根的路径；未提交变更里的重命名沿用 git 的「旧 -> 新」写法，
     提交里的重命名只给新路径 */
  path: string
  status: CommitFileStatus
  /* 未提交变更可能读不到行数（老快照没有 changed_files_stats），
     那时是 null，界面显示「—」。提交里的行数永远是数字 */
  insertions: number | null
  deletions: number | null
}

/* git 的单字母状态码 → 界面用的状态枚举。
   M / T 都算修改（T 是文件类型变更），C（复制）和 R 一样归重命名，
   认不出的进兜底的 changed，不硬猜成「修改」 */
export function commitFileStatusFromGit(code: string): CommitFileStatus {
  const letter = code.trim().charAt(0).toUpperCase()
  if (letter === 'M' || letter === 'T') return 'modified'
  if (letter === 'A') return 'added'
  if (letter === 'D') return 'deleted'
  if (letter === 'R' || letter === 'C') return 'renamed'
  if (letter === '?') return 'untracked'
  return 'changed'
}

/* 键名就是状态枚举，界面只显示中文（铁律 10）。
   changed 是兜底档：认不出具体动作时用它，不硬猜成「修改」 */
export const COMMIT_FILE_STATUS_TEXT: Record<CommitFileStatus, string> = {
  modified: '修改',
  added: '新增',
  deleted: '删除',
  renamed: '重命名',
  untracked: '未跟踪',
  changed: '变更',
}
