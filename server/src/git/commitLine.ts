/* git log 提交行的解析。采集格式定义在 collector.ts 的 COMMANDS.commits：
   `%h%x09%an%x09%cd%x09%s`，一行四段、Tab 分隔——短 hash、作者名、
   带时区的提交时刻、标题。

   为什么解析只写这一份：diffs.ts 要拿 hash 当比对键，pack.ts 要把作者和
   时间发给模型。两处各写一套 split 规则，改了一处另一处不跟着改，
   就会出现「差异里认出 3 条新提交、证据包里只带 2 条」这类对不上的问题
   （CLAUDE.md 第八节：多一层翻译就多一处对不上的地方）。

   2026-11-04 之前的快照存的是 `git log --oneline` 的「短 hash + 空格 + 标题」。
   解析器兼容两种格式：旧行没有作者和时间，两个字段给 null，不编空串——
   「没采集过」和「作者叫空字符串」是两回事。 */

export interface ParsedCommitLine {
  hash: string
  /* 作者名（%an）。旧快照为 null */
  author: string | null
  /* 提交时刻的绝对时间，转成和库里 created_at 同一种 UTC 文本
     'YYYY-MM-DD HH:mm:ss'；旧快照或格式不对时为 null。
     返回 UTC 文本是为了和库里其余时间同一口径，发给模型时再由 pack.ts
     用 toLocalIn 转成项目时区（铁律 9） */
  committedAtUtc: string | null
  subject: string
}

/* --date=iso 的输出形如 '2026-11-03 11:50:13 +0800'。
   显式拆字段再用 Date.UTC 组装，不交给 new Date() 的宽松解析：
   这个格式不是严格 ISO 8601，能不能认取决于 JS 引擎的兼容分支。

   偏移里的小时和分钟之间允许带冒号：collector.ts 的 git-dashboard
   用 for-each-ref 的 iso-strict，输出 '2026-11-03T11:50:13+08:00'，
   和 --date=iso 只差这一个冒号。两种格式共用一个解析器，
   分两套的话偏移正负号、夏令时这些规则迟早有一边漏改。

   偏移的含义是「本地时间 − UTC」，所以 UTC 毫秒数 = 按 UTC 组装出的
   毫秒数 − 偏移。例子：'14:23 +0800' 是 UTC 06:23，
   组装出 14:23Z 再减 8 小时就对了 */
export function parseGitDate(text: string): string | null {
  const match =
    /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})\s*([+-])(\d{2}):?(\d{2})$/.exec(
      text.trim()
    )
  if (!match) return null

  const [
    ,
    year = '',
    month = '',
    day = '',
    hour = '',
    minute = '',
    second = '',
    sign = '+',
    offsetHour = '',
    offsetMinute = '',
  ] = match

  const offsetMinutes =
    (Number(offsetHour) * 60 + Number(offsetMinute)) * (sign === '-' ? -1 : 1)
  const ms =
    Date.UTC(
      Number(year),
      Number(month) - 1,
      Number(day),
      Number(hour),
      Number(minute),
      Number(second)
    ) -
    offsetMinutes * 60_000

  const date = new Date(ms)
  if (Number.isNaN(date.getTime())) return null
  return date.toISOString().slice(0, 19).replace('T', ' ')
}

/* 旧格式「短 hash + 空格 + 标题」。hash 长度由 git 定（默认 7 位，
   撞上前缀时会加长），所以按第一个空白切，不写死 7。
   没有空白说明提交信息为空，git 只输出 hash */
function parseOneline(line: string): ParsedCommitLine {
  const separator = line.search(/[ \t]/)
  return {
    hash: separator === -1 ? line : line.slice(0, separator),
    author: null,
    committedAtUtc: null,
    subject: separator === -1 ? '' : line.slice(separator + 1),
  }
}

export function parseCommitLine(line: string): ParsedCommitLine {
  const fields = line.split('\t')
  if (fields.length < 4) return parseOneline(line)

  const [hash = '', author = '', date = ''] = fields
  return {
    hash,
    author: author === '' ? null : author,
    committedAtUtc: parseGitDate(date),
    /* 标题是最后一段。它自己万一带 Tab，split 后会多出第 5、6 段——
       全归标题，前三段的位置不会被打乱。前面选 Tab 当分隔符，正是
       因为标题里出现 Tab 远比出现 '|'、':' 罕见 */
    subject: fields.slice(3).join('\t'),
  }
}
