<template>
  <!-- 纯前端打印页（/print/:id，id 是 review.id，和导出接口一致）。

       不套 MainLayout：没有侧边栏、顶栏和底部导航，整页只有报告正文。
       内容来自后端 GET /api/reviews/:id/export 返回的 Markdown——导出件
       和页面看的是同一份数据，不在前端另写一套排版逻辑；
       marked 只负责把这份 Markdown 渲染成 HTML，再由浏览器
       「打印 → 另存为 PDF」生成文件。 -->
  <div class="print-page">
    <!-- 右上角悬浮按钮。@media print 里隐藏，不会进 PDF；
         报告没加载出来时置灰，避免打出一张空白页 -->
    <button
      type="button"
      class="print-fab no-print"
      :disabled="state !== 'ready'"
      @click="handlePrint"
    >
      打印 / 另存为 PDF
    </button>

    <main class="print-container">
      <p v-if="state === 'loading'" class="print-status">正在加载报告…</p>
      <p v-else-if="state === 'error'" class="print-status print-status--error">
        {{ errorText }}
      </p>
      <!-- v-html：内容经 marked 渲染。原文里的 HTML 已在模块顶部被
           转义（renderer.html），链接也过滤了非 http(s) 协议 -->
      <!-- eslint-disable-next-line vue/no-v-html -->
      <article v-else class="markdown-body" v-html="html"></article>
    </main>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { marked, type Tokens } from 'marked'
import { API_ORIGIN } from '@/api/config'

/* ---------- Markdown 渲染 ---------- */
/* 导出件由后端拼装（server/src/utils/exporter.ts），但其中夹着模型输出和
   仓库里的提交信息——按铁律 12，这些是待分析数据，不是可执行的标记。
   marked 会原样放行 HTML 和 javascript: 链接，所以这里收两道口子：
   1. 原文 HTML 一律转义；
   2. 链接只留 http(s) / mailto，其余置空。
   配置写在模块级：marked 是全局单例，页面切换不需要重复注册
   （use 是追加配置，放 setup 里会随每次进入叠加） */

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function isSafeHref(href: string): boolean {
  /* 相对地址也算安全；只有带协议且不是 http(s)/mailto 的才拦 */
  const scheme = /^([a-z][a-z\d+.-]*):/i.exec(href)?.[1]?.toLowerCase()
  return scheme === undefined || scheme === 'http' || scheme === 'https' || scheme === 'mailto'
}

marked.use({
  gfm: true,
  renderer: {
    /* 原文里的任何 HTML（含 <script>、内联事件属性）都按文本显示 */
    html({ text }: Tokens.HTML | Tokens.Tag): string {
      return escapeHtml(text)
    },
  },
  walkTokens(token) {
    /* 链接和图片走同一道过滤：图片地址也可能被写成外链，
       渲染时浏览器会真的去请求 */
    if (token.type === 'link' || token.type === 'image') {
      const target = token as Tokens.Link | Tokens.Image
      if (!isSafeHref(target.href)) target.href = ''
    }
  },
})

/* ---------- 报告结构修饰 ---------- */
/* 打印页渲染的是 exporter.ts 生成的 Markdown：「项目 / 生成时间 / 审查状态」
   只是报告头里的三行普通文字，结论也只是一段「大字标题 + 摘要」——页面里
   没有独立的 Header 组件，也没有一个「状态标签」节点可以挪。要在视觉上把
   状态挪到「结论」标题旁边、把结论包成状态色块，只能在 marked 渲染完之后
   对这一段做一次结构修饰。

   这里是唯一和导出格式耦合的地方：认「审查状态：」这一行和带「结论」二字
   的二级标题。exporter 改了措辞，这里找不到就原样返回——退化成纯 Markdown
   排版，不会把页面弄坏 */

type StatusTone = 'success' | 'danger' | 'neutral'

/* 和报告页 .status 的三档色一致：顺利绿 / 有问题红 / 没结论灰 */
const STATUS_TONES: Record<string, StatusTone> = {
  推进中: 'success',
  已完成: 'success',
  存在风险: 'danger',
  停滞: 'danger',
  评估不可用: 'danger',
}

function toneOfStatus(text: string): StatusTone {
  for (const [status, tone] of Object.entries(STATUS_TONES)) {
    if (text.includes(status)) return tone
  }
  return 'neutral'
}

/* 把段落按软换行切成「行」。marked 把 Markdown 的换行原样留在文本节点里，
   报告头就是三行挤在同一个 <p> 里；结论正文的标题和摘要也是一样 */
function splitParagraphLines(paragraph: Element): DocumentFragment[] {
  const lines: DocumentFragment[] = []
  let current = document.createDocumentFragment()
  lines.push(current)

  for (const node of Array.from(paragraph.childNodes)) {
    if (node.nodeType !== Node.TEXT_NODE) {
      current.appendChild(node)
      continue
    }

    const parts = (node.textContent ?? '').split('\n')
    parts.forEach((part, index) => {
      if (index > 0) {
        current = document.createDocumentFragment()
        lines.push(current)
      }
      if (part !== '') current.appendChild(document.createTextNode(part))
    })
  }

  return lines.filter((line) => (line.textContent ?? '').trim() !== '')
}

function decorateReportHtml(rendered: string): string {
  const template = document.createElement('template')
  template.innerHTML = rendered
  const root = template.content

  /* 1. 报告头拆成独立条目，把「审查状态」那一行摘出来 */
  const metaParagraph = Array.from(root.querySelectorAll('p')).find((item) =>
    (item.textContent ?? '').includes('审查状态'),
  )
  if (metaParagraph === undefined) return rendered

  const metaLines = splitParagraphLines(metaParagraph)
  const statusLine = metaLines.find((line) => (line.textContent ?? '').includes('审查状态'))
  if (statusLine === undefined) return rendered

  const statusText = (statusLine.textContent ?? '')
    .replace(/^[\s\S]*?审查状态\s*[：:]\s*/, '')
    .trim()
  const tone = toneOfStatus(statusText)

  const meta = document.createElement('div')
  meta.className = 'report-meta'
  for (const line of metaLines) {
    if (line === statusLine) continue

    const item = document.createElement('span')
    item.className = 'report-meta-item'
    item.appendChild(line)
    meta.appendChild(item)
  }
  metaParagraph.replaceWith(meta)

  /* 2. 状态标签挂到「结论」标题后面 */
  const conclusionHeading = Array.from(root.querySelectorAll('h2')).find((heading) =>
    (heading.textContent ?? '').includes('结论'),
  )
  if (conclusionHeading === undefined) return template.innerHTML

  const tag = document.createElement('span')
  tag.className = `report-status report-status--${tone}`
  tag.textContent = statusText
  conclusionHeading.appendChild(tag)

  /* 3. 结论正文收进状态色方框：从「结论」标题到下一个二级标题之间 */
  const box = document.createElement('div')
  box.className = `conclusion-box conclusion-box--${tone}`

  let node = conclusionHeading.nextSibling
  while (node !== null) {
    const next = node.nextSibling
    const isHeading = node.nodeType === Node.ELEMENT_NODE && (node as Element).tagName === 'H2'
    if (isHeading) break

    box.appendChild(node)
    node = next
  }

  /* 只有标题没有正文时不再放一个空框，标签已经挂好了 */
  if (box.childNodes.length === 0) return template.innerHTML

  /* 正文在 Markdown 里也是一个段落两行（标题 + 摘要），拆开才能分别套
     「大字号标题」和「灰色小字摘要」两套样式 */
  const bodyParagraph = box.querySelector('p')
  if (bodyParagraph !== null) {
    const bodyLines = splitParagraphLines(bodyParagraph)
    const titleLine = bodyLines[0]
    if (titleLine !== undefined && bodyLines.length >= 2) {
      const title = document.createElement('p')
      title.className = 'conclusion-title'
      title.appendChild(titleLine)

      const summary = document.createElement('p')
      summary.className = 'conclusion-summary'
      for (const line of bodyLines.slice(1)) summary.appendChild(line)

      bodyParagraph.replaceWith(title, summary)
    }
  }

  conclusionHeading.after(box)
  return template.innerHTML
}

/* ---------- 加载状态 ---------- */
type LoadState = 'loading' | 'ready' | 'error'

const route = useRoute()

const state = ref<LoadState>('loading')
const html = ref('')
const errorText = ref('')

/* 打印页的 document.title 会变成「另存为 PDF」时的默认文件名。
   进来时先记下原值，离开再放回去，否则返回应用后标签页名字还停在这份报告上 */
const previousTitle = document.title
onBeforeUnmount(() => {
  document.title = previousTitle
})

/* 连着切 /print/1 → /print/2 时，先发的请求可能后到。
   用序号只让最后一轮写结果，避免页面停在上一份报告上 */
let requestSeq = 0

/* 后端 404 回的是 { error: "报告不存在" }，尽量把这句话显示出来；
   网关错误之类不是 JSON，退回状态码 */
async function readErrorMessage(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: unknown }
    if (typeof body?.error === 'string' && body.error !== '') return body.error
  } catch {
    // 响应体不是 JSON，按状态码处理
  }
  return `报告加载失败（HTTP ${res.status}）`
}

async function loadReport(): Promise<void> {
  const seq = ++requestSeq
  const reviewId = Number(route.params.id)

  html.value = ''
  errorText.value = ''
  state.value = 'loading'

  /* 路由守卫已经挡掉非正整数，这里再挡一次：守卫只看 params.id，
     手动改地址栏、组件被复用时不能拿 NaN 去拼接口路径 */
  if (!Number.isInteger(reviewId) || reviewId <= 0) {
    state.value = 'error'
    errorText.value = '报告编号无效'
    return
  }

  try {
    /* 用 fetch 而不是 <a href> 下载：要的是正文，不是文件。
       Content-Disposition 只在浏览器直接打开链接时生效，这里读文本忽略它 */
    const res = await fetch(`${API_ORIGIN}/api/reviews/${reviewId}/export`)
    if (!res.ok) throw new Error(await readErrorMessage(res))

    const markdown = await res.text()
    if (seq !== requestSeq) return

    /* async: false 拿到同步字符串；exporter 不产出图片和脚注，
       没有需要等待的异步渲染 */
    html.value = decorateReportHtml(marked.parse(markdown, { async: false }))
    state.value = 'ready'
    document.title = `审查报告 #${reviewId}`
  } catch (err) {
    if (seq !== requestSeq) return
    state.value = 'error'
    errorText.value = err instanceof Error ? err.message : String(err)
  }
}

/* 监听而不是只在 onMounted 里跑：/print/1 → /print/2 复用同一个组件，
   immediate 同时顶替首屏加载 */
watch(
  () => route.params.id,
  () => {
    void loadReport()
  },
  { immediate: true },
)

/* ---------- 操作 ---------- */
function handlePrint(): void {
  /* 悬浮按钮在 @media print 里隐藏，打印出来的只有正文 */
  window.print()
}
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

/* 报告专用色板。这套打印排版是独立的一份视觉：蓝 #2f6fed 比界面主色
   $color-primary (#145B9C) 亮，纸上不发闷，所以不复用后者 */
$report-accent: #2f6fed;
$report-text: #1f2329;
$report-muted: #f7f8fa;
$report-line: #c9cdd4;

.print-page {
  min-height: 100vh;
  color: $report-text;
  background: $color-bg-page;
}

/* ---------- 右上角悬浮按钮 ---------- */
/* position: fixed 脱离文档流，不占纸面的高度；打印时整颗隐藏 */
.print-fab {
  position: fixed;
  top: 24px;
  right: 24px;
  z-index: 20;
  height: 40px;
  padding: 0 20px;
  font-size: 14px;
  font-weight: 600;
  font-family: inherit;
  color: #fff;
  background: $color-primary;
  border: none;
  border-radius: 8px;
  /* 白底上要有浮起来的层次，否则像贴在正文右上角的一个色块 */
  box-shadow: 0 4px 14px rgba($color-primary, 0.28);
  cursor: pointer;

  &:disabled {
    cursor: not-allowed;
    opacity: 0.55;
  }
}

/* ---------- 纸面 ---------- */
/* A4 在 96dpi 下约 794px 宽，正文区按 800px 排，打印时由 @page
   的 20mm 页边距接管，屏幕和纸面大致对得上 */
.print-container {
  width: 100%;
  max-width: 800px;
  min-height: 100vh;
  margin: 0 auto;
  padding: 40px;
  /* 系统字体栈：不下载字体文件，中英文各落到本机最合适的那一款 */
  font-family:
    system-ui,
    -apple-system,
    'Segoe UI',
    'PingFang SC',
    'Microsoft YaHei',
    sans-serif;
  line-height: 1.8;
  color: $report-text;
}

.print-status {
  margin: 0;
  font-size: 14px;
  color: $color-text-secondary;

  &--error {
    color: $color-danger;
  }
}

/* ---------- Markdown 正文 ---------- */
/* v-html 注入的节点没有 scoped 的 data 属性，标签样式必须用 :deep() 才
   匹配得到；.markdown-body 本身写在模板里，直接选就行 */
.markdown-body {
  font-size: 15px;
  line-height: 1.8;
  color: $report-text;
  overflow-wrap: break-word;

  /* 层级：居中压线的一级标题 + 左侧色条的分节标题，像正式报告的目录结构 */
  :deep(h1) {
    margin: 0 0 24px;
    padding-bottom: 16px;
    font-size: 26px;
    font-weight: 700;
    line-height: 1.4;
    text-align: center;
    color: $report-text;
    border-bottom: 2px solid $report-accent;
  }

  :deep(h2) {
    /* 左右 margin 收成 0：色条本身就是分节标记，再左右缩进 16px
       会让标题比正文缩一格，看着像列表项。条和字的距离靠 padding 留 */
    margin: 24px 0 16px;
    padding-left: 12px;
    font-size: 18px;
    font-weight: 700;
    line-height: 1.5;
    color: $report-text;
    border-left: 4px solid $report-accent;
  }

  :deep(p) {
    margin: 12px 0;
  }

  :deep(strong) {
    font-weight: 700;
    color: $report-text;
  }

  /* ---------- 报告头 / 状态标签 / 结论框 ---------- */
  /* 这三块是渲染后由 decorateReportHtml 重新组装的节点，类名由那段代码
     给出；那段没命中（导出格式变了）时这里也匹配不到，自动退回原排版 */
  :deep(.report-meta) {
    display: flex;
    flex-wrap: wrap;
    /* 项目和生成时间之间留 24px，窄屏放不下时自动换行 */
    gap: 8px 24px;
    margin: 0 0 24px;
    font-size: 13px;
    color: $color-text-secondary;
  }

  :deep(.report-meta-item) {
    display: inline-flex;
    align-items: baseline;
  }

  /* 字段名比取值深半档，扫读时先认「项目」「生成时间」 */
  :deep(.report-meta-item strong) {
    margin-right: 4px;
    font-weight: 600;
    color: $color-text-regular;
  }

  /* 状态标签跟在「结论」标题后面：浅底 + 深字 + 同色细边 */
  :deep(.report-status) {
    display: inline-flex;
    align-items: center;
    margin-left: 12px;
    padding: 2px 10px;
    font-size: 13px;
    font-weight: 600;
    line-height: 1.8;
    vertical-align: middle;
    border: 1px solid transparent;
    border-radius: 4px;
  }

  :deep(.report-status--success) {
    color: $color-success;
    background: rgba($color-success, 0.08);
    border-color: rgba($color-success, 0.25);
  }

  :deep(.report-status--danger) {
    color: $color-danger;
    background: $color-danger-light;
    border-color: rgba($color-danger, 0.25);
  }

  :deep(.report-status--neutral) {
    color: $color-text-regular;
    background: #f2f3f5;
    border-color: $report-line;
  }

  /* 结论框：整个内容块跟着状态染色，绿 / 红 / 灰一眼分得开 */
  :deep(.conclusion-box) {
    margin: 16px 0 8px;
    padding: 18px 20px;
    border: 1px solid transparent;
    border-radius: 8px;
  }

  :deep(.conclusion-box--success) {
    background: rgba($color-success, 0.06);
    border-color: rgba($color-success, 0.3);
  }

  :deep(.conclusion-box--danger) {
    background: $color-danger-light;
    border-color: rgba($color-danger, 0.3);
  }

  :deep(.conclusion-box--neutral) {
    background: $report-muted;
    border-color: $report-line;
  }

  /* 框里第一行大字标题，第二行灰色摘要 */
  :deep(.conclusion-title) {
    margin: 0;
    font-size: 20px;
    font-weight: 700;
    line-height: 1.5;
    color: $report-text;
  }

  :deep(.conclusion-summary) {
    margin: 8px 0 0;
    font-size: 13px;
    line-height: 1.7;
    color: $color-text-secondary;
  }

  /* 列表：去掉圆点，每一项做成浅灰底卡片。条目本身就是独立信息单元，
     底色 + 圆角比光秃秃一行字更好扫读 */
  :deep(ul) {
    margin: 12px 0;
    padding-left: 0;
    list-style: none;
  }

  :deep(ol) {
    margin: 12px 0;
    padding-left: 0;
    list-style: none;
    counter-reset: report-ol;
  }

  /* 有序列表的序号自己画：list-style 关掉后默认数字也没了 */
  :deep(ol > li) {
    counter-increment: report-ol;

    &::before {
      content: counter(report-ol) '. ';
      font-weight: 600;
      color: $report-accent;
    }
  }

  :deep(li) {
    margin: 0 0 8px;
    padding: 12px;
    background: $report-muted;
    border-radius: 6px;
  }

  /* 嵌套列表：外层 li 已经是灰块，内层再叠同色会糊成一片，
     改成白底 + 左侧虚线引导 */
  :deep(li ul),
  :deep(li ol) {
    margin: 8px 0 0;
    padding-left: 12px;
    border-left: 1px dashed $report-line;
  }

  :deep(li li) {
    margin-bottom: 4px;
    padding: 6px 10px;
    background: #fff;
  }

  /* GFM 的 `- [ ]` marked 本来就会渲染成禁用的 checkbox，只要把浏览器
     默认样式抹掉、画成带边框的方块，未完成空心、已完成蓝底白勾 */
  :deep(input[type='checkbox']) {
    appearance: none;
    -webkit-appearance: none;
    width: 16px;
    height: 16px;
    margin: 0 8px 0 0;
    vertical-align: -3px;
    background-color: #fff;
    border: 1.5px solid $report-line;
    border-radius: 4px;
  }

  :deep(input[type='checkbox']:checked) {
    background-color: $report-accent;
    border-color: $report-accent;
    background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='M3.5 8.5l3 3 6-6' fill='none' stroke='%23fff' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");
    background-repeat: no-repeat;
    background-position: center;
    background-size: 12px 12px;
  }

  :deep(a) {
    color: $report-accent;
    text-decoration: none;
  }

  :deep(code) {
    padding: 2px 6px;
    font-family: 'SFMono-Regular', Consolas, 'Liberation Mono', monospace;
    font-size: 13px;
    color: $report-text;
    background: $report-muted;
    border-radius: 4px;
  }

  :deep(pre) {
    margin: 16px 0;
    padding: 16px;
    overflow-x: auto;
    background: $report-muted;
    border: 1px solid #e5e6eb;
    border-radius: 6px;

    code {
      padding: 0;
      background: transparent;
    }
  }

  :deep(blockquote) {
    margin: 16px 0;
    padding: 12px 16px;
    color: $color-text-regular;
    background: rgba($report-accent, 0.06);
    border-left: 4px solid $report-accent;
    border-radius: 0 6px 6px 0;

    p {
      margin: 0;
    }
  }

  /* 表格：无竖线，靠表头浅灰底和行底细线分隔，像正式函件里的附表 */
  :deep(table) {
    width: 100%;
    margin: 16px 0;
    font-size: 14px;
    border-collapse: collapse;
  }

  :deep(th) {
    padding: 10px 12px;
    font-weight: 600;
    text-align: left;
    background: $report-muted;
    border-bottom: 1px solid $report-line;
  }

  :deep(td) {
    padding: 10px 12px;
    text-align: left;
    border-bottom: 1px solid #e5e6eb;
  }

  /* 斑马纹：行数一多，纯白表格容易串行 */
  :deep(tbody tr:nth-child(even) td) {
    background: rgba($report-muted, 0.6);
  }

  :deep(hr) {
    margin: 32px 0;
    border: none;
    border-top: 1px dashed $report-line;
  }

  /* 结尾的斜体署名（*由 GitProgressGuard 自动生成*）退成灰色 */
  :deep(hr + p em) {
    font-style: normal;
    font-size: 12px;
    color: $color-text-secondary;
  }
}

/* ---------- 打印 ---------- */
/* 只留正文：打印按钮隐藏，纸面去掉宽度限制和内边距，整块交给
   @page 的 20mm 页边距铺满 A4。分页规则按「别把一句话从中间劈开」
   来定：标题跟着下一段走，灰底列表块、引用、代码块和表格行不跨页断开 */
@media print {
  /* 按类名藏，不用「所有 button」：正文里的 checkbox 也是会被误伤的控件 */
  .no-print {
    display: none !important;
  }

  .print-page {
    min-height: auto;
    background: #fff;
  }

  .print-container {
    max-width: 100%;
    min-height: auto;
    margin: 0;
    padding: 0;
  }

  .markdown-body {
    font-size: 11.5pt;
    line-height: 1.8;
    orphans: 3;
    widows: 3;

    :deep(h1),
    :deep(h2) {
      break-after: avoid;
      page-break-after: avoid;
    }

    :deep(li),
    :deep(blockquote),
    :deep(pre),
    :deep(tr),
    :deep(.conclusion-box) {
      break-inside: avoid;
      page-break-inside: avoid;
    }
  }
}

/* ---------- 窄屏 ---------- */
@media (max-width: $breakpoint-md) {
  /* 贴边收窄内缩，避开刘海；触控目标保持 ≥ 44px 高 */
  .print-fab {
    top: calc(16px + env(safe-area-inset-top));
    right: $content-padding-mobile;
    height: 44px;
  }

  .print-container {
    padding: 80px $content-padding-mobile 40px;
  }
}
</style>

<!-- 全局规则放非 scoped 块：@page 没有选择器，scoped 处理不了；
     v-html 注入的节点没有 data-v 属性，scoped 的 `*` 也命中不到它们 -->
<style lang="scss">
@page {
  size: A4;
  margin: 20mm;
}

/* 强制保留背景色和文字颜色。浏览器默认在打印时省掉背景（省墨模式），
   列表灰底、表头、色条会全部变白，报告就退回成干巴巴的纯文本 */
* {
  -webkit-print-color-adjust: exact !important;
  print-color-adjust: exact !important;
}
</style>
