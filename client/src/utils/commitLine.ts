/* snapshots.recent_commits 里一行的解析。和 server/src/git/commitLine.ts
   同一套格式定义：采集命令是 `%h%x09%an%x09%cd%x09%s`——短 hash、作者、
   带时区偏移的提交时刻、标题，四段 Tab 分隔。

   2026-11-04 之前的快照存的是 `git log --oneline` 的「短 hash + 空格 + 标题」，
   那批行还在库里，两种都要认。旧行没有作者和时刻，给 null，不编空串。

   抽成公共函数是因为 GitView 的「最近提交」和报告页「原始快照」弹窗
   都要解析同一列：两处各写一份 split 规则，改了一处另一处不会跟着改，
   同一条快照在两个页面就会显示成两种样子。 */

export interface SplitCommitLine {
  hash: string
  /* 作者名（%an），旧快照为 null */
  author: string | null
  /* git 输出的原始时刻文本（如 '2026-11-03 11:50:13 +0800'），
     旧快照或格式不对时为 null。展示格式由调用方决定 */
  date: string | null
  subject: string
}

/* 旧格式「短 hash + 空格 + 标题」。hash 长度由 git 定（默认 7 位，
   撞前缀时会加长），按第一个空白切，不写死 7 */
export function splitCommitLine(line: string): SplitCommitLine {
  const fields = line.split('\t')

  if (fields.length >= 4) {
    const [hash = '', author = '', date = ''] = fields
    return {
      hash,
      author: author === '' ? null : author,
      date: date === '' ? null : date,
      /* 标题是最后一段：它自己带 Tab 时多出来的段也全归它，
         前三段的位置不会被挤乱 */
      subject: fields.slice(3).join('\t'),
    }
  }

  const separator = line.search(/[ \t]/)
  if (separator === -1) {
    return { hash: line, author: null, date: null, subject: '' }
  }

  return {
    hash: line.slice(0, separator),
    author: null,
    date: null,
    subject: line.slice(separator + 1),
  }
}
