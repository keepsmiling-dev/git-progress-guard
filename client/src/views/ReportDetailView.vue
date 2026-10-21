<template>
  <!-- 单次审查报告详情页（/report/:id，id 即快照主键，由审查历史列表页传入）。
       标题里的编号来自路由参数；结论、证据、建议四块内容仍是写死的假数据，
       等 reviews 表接上后，把 script 里的常量换成接口返回值，模板不用动 -->

  <div class="report">
    <!-- ---------- 标题区 ---------- -->
    <header class="page-header">
      <div class="page-header-row">
        <div class="page-header-title">
          <h1 class="page-title">审查报告 #{{ reportId }}</h1>
          <p class="page-subtitle">Atlas 工作台 · 定时审查 · 2026-09-28 09:00</p>
        </div>

        <div class="page-header-actions">
          <!-- 反馈结论：打开纠错弹窗，提交后写进 corrections 表（FR-09）。
               导出仍是占位，还没有对应的接口 -->
          <button
            type="button"
            class="btn btn--ghost"
            @click="correctionVisible = true"
          >
            反馈结论
          </button>
          <button type="button" class="btn btn--ghost">导出</button>
        </div>
      </div>
    </header>

    <!-- ---------- 两栏区（7 : 4.5） ---------- -->
    <div class="two-columns">
      <!-- ========== 左栏 ========== -->
      <div class="left-column">
        <!-- ---------- 结论 ---------- -->
        <section class="block conclusion-card">
          <div class="card-body">
            <!-- 第一行：状态 + 置信度 + 计划版本 -->
            <div class="conclusion-meta">
              <span class="status status--on_track">
                <span class="status-dot"></span>
                按计划推进
              </span>
              <span class="meta-item">置信度：中</span>
              <span class="meta-item">计划版本 v8</span>
            </div>

            <p class="conclusion-headline">本周期完成 1 项任务验收</p>

            <p class="conclusion-text">
              过去 24 小时内有 3 个提交进入主分支，其中 2 个对应「报告详情页」任务；
              里程碑 M2 在本周期通过验收。整体节奏与计划一致，剩余任务集中在移动端适配。
            </p>

            <!-- 建议块：浅黄底 + 橙色左边框，和状态色同源（variables.scss 的 $color-warning） -->
            <div class="conclusion-tip">
              <strong>建议今天确认</strong>：任务 #14 的验收记录还没有补上，补齐后本周期完成率会从 83% 升到 92%。
            </div>
          </div>
        </section>

        <!-- ---------- 证据 ---------- -->
        <section class="block evidence-card">
          <header class="card-header">
            <h2 class="card-title">证据</h2>
            <button type="button" class="card-action">原始快照</button>
          </header>

          <div class="card-body">
            <div class="evidence-list">
              <div
                v-for="row in evidenceRows"
                :key="row.ref"
                class="evidence-row"
              >
                <span class="evidence-label">{{ row.label }}</span>
                <span class="evidence-title">{{ row.title }}</span>
                <span class="evidence-detail">{{ row.detail }}</span>
                <span class="evidence-ref">{{ row.ref }}</span>
              </div>
            </div>
          </div>
        </section>

        <!-- 底部说明：口径固定，不随数据变化 -->
        <NoteTip class="note-tip--loose">
          提交与任务相关 属于模型推断；任务完成状态以人工验收记录为准。
        </NoteTip>
      </div>

      <!-- ========== 右栏 ========== -->
      <aside class="right-column">
        <!-- ---------- 待处理 ---------- -->
        <section class="block todo-card">
          <header class="card-header">
            <h2 class="card-title">待处理</h2>
            <button type="button" class="card-action">打开任务</button>
          </header>

          <div class="card-body">
            <div class="todo-item">
              <div class="todo-head">
                <span class="todo-title">完成报告详情页布局</span>
                <span class="todo-tag">今天到期</span>
              </div>
              <p class="todo-desc">
                该任务仍处于「进行中」，没有验收记录。提交里有相关改动，
                但任务状态需要人工确认。
              </p>
            </div>

            <div class="todo-divider"></div>

            <div class="todo-actions">
              <h3 class="todo-subtitle">建议操作</h3>
              <ul>
                <li>
                  <span class="todo-action-dot"></span>
                  <div class="todo-action-body">
                    <p class="todo-action-title">确认任务 #14 是否已满足验收标准</p>
                    <p class="todo-action-meta">负责人 李四 · 今天</p>
                  </div>
                </li>
                <li>
                  <span class="todo-action-dot"></span>
                  <div class="todo-action-body">
                    <p class="todo-action-title">补一条任务进展备注，减少下次评估的推断</p>
                    <p class="todo-action-meta">负责人 李四 · 本周内</p>
                  </div>
                </li>
              </ul>
            </div>
          </div>
        </section>

        <!-- ---------- 本次使用的数据 ---------- -->
        <section class="block sources-card">
          <header class="card-header">
            <h2 class="card-title">本次使用的数据</h2>
            <button type="button" class="card-action">数据设置</button>
          </header>

          <div class="card-body">
            <div class="source-list">
              <div
                v-for="source in sourceRows"
                :key="source.label"
                class="source-row"
              >
                <span>{{ source.label }}</span>
                <span
                  class="source-status"
                  :class="source.read ? 'source-status--read' : 'source-status--not-sent'"
                >
                  <span class="source-dot"></span>
                  {{ source.read ? '已读取' : '未发送' }}
                </span>
              </div>
            </div>
          </div>
        </section>
      </aside>
    </div>

    <!-- ---------- 反馈结论弹窗 ---------- -->
    <!-- v-if 挂载：每次打开都是全新表单，不用管「关闭时清空」 -->
    <CorrectionDialog
      v-if="correctionVisible"
      :project-id="PROJECT_ID"
      @cancel="correctionVisible = false"
      @submitted="handleCorrectionSubmitted"
    />

    <!-- ---------- 提交成功提示 ---------- -->
    <Transition name="toast">
      <div v-if="toastVisible" class="toast" role="status" aria-live="polite">
        反馈已提交，将在后续 AI 评估中参考
      </div>
    </Transition>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { useRoute } from 'vue-router'
import NoteTip from '@/components/common/NoteTip.vue'
import CorrectionDialog from '@/components/report/CorrectionDialog.vue'

/* ---------- 当前项目 ---------- */
/* M1 只跑单项目：这里写死项目 1，和 Git 审查页（GitView）、审查历史页
   （ReportView）保持一致。纠错接口挂在项目下，页面拿不到项目 id 时
   就用它。等路由带上项目 id 再统一改成按路由取 */
const PROJECT_ID = 1

const route = useRoute()

/* 标题里的编号直接取路由参数（/report/28 → #28），和列表页显示的 id 一致。
   路由参数按定义是数字串，这里仍然判一次 NaN：不判会把非数字原样拼出来，
   显示成「#abc」比显示占位符更难查 */
const reportId = computed(() => {
  const id = Number(route.params.id)
  return Number.isFinite(id) ? String(id) : '—'
})

/* ---------- 反馈结论 ---------- */
const correctionVisible = ref(false)
const toastVisible = ref(false)

/* 提示自己两秒半后收掉。存着定时器 id：连着提交两次时，
   第一次的定时器会把第二次刚弹出来的提示提前关掉 */
let toastTimer: ReturnType<typeof setTimeout> | undefined

function handleCorrectionSubmitted(): void {
  /* 先关弹窗再提示：弹窗遮罩 z-index 1000 盖在整页上，
     提示层虽然更高，但关掉之后的下一次交互更干净 */
  correctionVisible.value = false
  toastVisible.value = true

  if (toastTimer !== undefined) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => {
    toastVisible.value = false
    toastTimer = undefined
  }, 2500)
}

/* 离开页面时收掉定时器：否则组件卸载后回调仍然会跑，
   对一个已经不在的 ref 赋值（不报错，但没必要留着） */
onBeforeUnmount(() => {
  if (toastTimer !== undefined) clearTimeout(toastTimer)
})

/* ---------- 假数据 ---------- */
/* 这一版只搭布局，下面三组都写死。等 reviews 表接上后，
   下面对应接口字段，模板不用动 */

/* 证据列表。四列：灰底标签 / 加粗主文字 / 灰色辅文字 / 右侧 id。
   ref 是铁律 6 要求的那条线索：每条结论都能指回任务、里程碑或快照 */
interface EvidenceRow {
  label: string
  title: string
  detail: string
  ref: string
}

const evidenceRows: EvidenceRow[] = [
  {
    label: '计划记录',
    title: '里程碑 M2 验收通过',
    detail: '计划版本 v8 · 09-28 08:58',
    ref: 'plan#8',
  },
  {
    label: 'Git 提交',
    title: '新增 3 个提交',
    detail: 'feature/report-detail → main · 09-28 08:41',
    ref: 'a3f9c21',
  },
  {
    label: '计划快照',
    title: '2 项任务状态变化',
    detail: '任务 #14、#15 转为「已完成」',
    ref: 'snap#28',
  },
]

/* 本次使用的数据。read = false 的一行是「未发送」：
   仓库代码内容不外发（铁律 8），界面上必须能看出这一条没被读过 */
interface SourceRow {
  label: string
  read: boolean
}

const sourceRows: SourceRow[] = [
  { label: '计划与任务', read: true },
  { label: 'Git 提交记录', read: true },
  { label: '工作区文件', read: true },
  { label: '仓库代码内容', read: false },
]
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

.report {
  display: flex;
  flex-direction: column;
  gap: 24px;
  width: 100%;
}

/* ---------- 标题区 ---------- */
.page-header-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
}

/* 全局 .page-title（index.scss）里的颜色写死成 #1f2329，值恰好等于
   $color-text-primary，这里改成引用变量（同 OverviewView / GitView） */
.page-title {
  color: $color-text-primary;
}

.page-subtitle {
  margin: 8px 0 0;
  font-size: 13px;
  color: $color-text-secondary;
}

.page-header-actions {
  display: flex;
  flex: 0 0 auto;
  gap: 8px;
}

/* ---------- 按钮 ---------- */
/* 和 OverviewView / GitView 里的 .btn 是同一套外观：白底、灰边 */
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  height: 32px;
  padding: 0 16px;
  font-size: 13px;
  font-weight: 600;
  /* button 默认用系统 UI 字体，中文会跟页面其他文字不一致 */
  font-family: inherit;
  border-radius: 6px;
  cursor: pointer;

  &--ghost {
    color: $color-text-primary;
    background: $color-bg-page;
    border: 1px solid $color-border;
  }
}

/* ---------- 两栏区 ---------- */
.two-columns {
  display: flex;
  align-items: flex-start;
  gap: 16px;

  .left-column {
    display: flex;
    flex: 7;
    flex-direction: column;
    gap: 16px;
    min-width: 0;
  }

  .right-column {
    display: flex;
    flex: 4.5;
    flex-direction: column;
    gap: 16px;
    min-width: 0;
  }
}

/* ---------- 卡片 ---------- */
/* 所有卡片同一套外观：白底、圆角、边框 */
.block {
  font-size: 13px;
  color: $color-text-secondary;
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;
}

.card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 44px;
  padding: 0 16px;
  border-bottom: 1px solid $color-border;
}

.card-title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: $color-text-primary;
}

/* 标题栏右侧的蓝色文字按钮 */
.card-action {
  padding: 0;
  font-size: 13px;
  font-weight: 600;
  font-family: inherit;
  color: $color-primary;
  background: transparent;
  border: none;
  cursor: pointer;
}

.card-body {
  padding: 16px;
}

/* ---------- 结论卡片 ---------- */
.conclusion-card .card-body {
  padding: 20px;
}

.conclusion-meta {
  display: flex;
  align-items: center;
  gap: 16px;
  font-size: 13px;
}

/* 置信度 / 计划版本：中性的两个数，和上面的状态分开放 */
.meta-item {
  padding-left: 16px;
  color: $color-text-secondary;
  border-left: 1px solid $color-border;
}

/* 状态圆点 + 文字。和 OverviewView 里那套几何一致 */
.status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 14px;
  font-weight: 600;

  &--on_track {
    color: $color-success;
  }
}

.status-dot {
  flex: 0 0 auto;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: currentColor;
}

.conclusion-headline {
  margin: 16px 0 0;
  font-size: 20px;
  font-weight: 700;
  line-height: 1.4;
  color: $color-text-primary;
}

.conclusion-text {
  margin: 10px 0 0;
  font-size: 13px;
  line-height: 1.75;
  color: $color-text-regular;
}

/* 建议块：浅黄底、橙色左边框。底色由 $color-warning 调淡派生，
   和状态色同源，不另加色值变量 */
.conclusion-tip {
  margin-top: 16px;
  padding: 12px 14px;
  font-size: 13px;
  line-height: 1.7;
  color: $color-text-regular;
  background: rgba($color-warning, 0.08);
  border-left: 3px solid $color-warning;
  border-radius: 2px;

  strong {
    font-weight: 600;
    color: $color-warning;
  }
}

/* ---------- 证据 ---------- */
.evidence-card .card-body {
  padding: 4px 16px;
}

/* 每行四列：标签 / 主文字 / 辅文字 / id。
   四列都允许收缩，长提交信息在桌面端省略，不把 id 挤出卡片 */
.evidence-row {
  display: grid;
  grid-template-columns: 84px minmax(0, 1.15fr) minmax(0, 1.35fr) auto;
  align-items: center;
  gap: 12px;
  padding: 12px 0;

  & + & {
    border-top: 1px solid $color-border;
  }
}

/* 灰底标签。和 `.file-status` 那类色块同一套观感，但不是状态，
   所以用侧栏灰底 + 常规文字色，不带语义颜色 */
.evidence-label {
  justify-self: start;
  padding: 2px 8px;
  font-size: 12px;
  line-height: 16px;
  color: $color-text-regular;
  white-space: nowrap;
  background: $color-bg-sidebar;
  border-radius: 4px;
}

.evidence-title {
  overflow: hidden;
  font-weight: 600;
  color: $color-text-primary;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.evidence-detail {
  overflow: hidden;
  color: $color-text-secondary;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.evidence-ref {
  font-size: 12px;
  color: $color-text-secondary;
  white-space: nowrap;
}

/* ---------- 待处理 ---------- */
.todo-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.todo-title {
  font-size: 14px;
  font-weight: 600;
  color: $color-text-primary;
}

/* 日期标签：浅黄底、红字。在同一个橙色系里，字色取危险色是因为
   这一条是「今天到期」的提醒 */
.todo-tag {
  flex: 0 0 auto;
  padding: 2px 8px;
  font-size: 12px;
  line-height: 16px;
  color: $color-danger;
  white-space: nowrap;
  background: rgba($color-warning, 0.12);
  border-radius: 4px;
}

.todo-desc {
  margin: 8px 0 0;
  font-size: 13px;
  line-height: 1.7;
  color: $color-text-secondary;
}

.todo-divider {
  margin: 14px 0;
  border-top: 1px solid $color-border;
}

.todo-subtitle {
  /* 下间距交给每条建议自己的 padding-top，避免和首条之间叠出 20px */
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  color: $color-text-primary;
}

.todo-actions {
  ul {
    display: flex;
    flex-direction: column;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  li {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 12px 0;
    font-size: 13px;
    line-height: 1.6;
    color: $color-text-regular;
  }

  /* 建议项之间的分隔线。两端内缩 16px 由 .card-body 的内边距提供，
     所以这里只画一条通线，不再自己加左右 margin */
  li + li {
    border-top: 1px solid $color-border;
  }
}

/* 建议标题：加粗、正常文字色，和下一行的灰色副标题拉开层级 */
.todo-action-title {
  margin: 0;
  font-weight: 600;
  color: $color-text-primary;
}

/* 副标题：负责人和时间这类次要信息，比标题小一号、退到灰色 */
.todo-action-meta {
  margin: 2px 0 0;
  font-size: 12px;
  line-height: 1.6;
  color: $color-text-secondary;
}

/* 操作项前的小圆点。取时间线圆点色：语义一样（列表里的一个标记点），
   不是状态色 */
.todo-action-dot {
  flex: 0 0 auto;
  width: 5px;
  height: 5px;
  /* 和标题首行（13px × 1.6 ≈ 21px）垂直居中对齐；
     不跟到副标题那一行去 */
  margin-top: 8px;
  background: $color-timeline-dot;
  border-radius: 50%;
}

/* ---------- 本次使用的数据 ---------- */
.sources-card .card-body {
  padding: 4px 16px;
}

.source-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 0;
  font-size: 13px;
  color: $color-text-regular;

  & + & {
    border-top: 1px solid $color-border;
  }
}

.source-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  white-space: nowrap;

  &--read {
    color: $color-success;
  }

  &--not-sent {
    color: $color-text-secondary;
  }
}

.source-dot {
  flex: 0 0 auto;
  width: 6px;
  height: 6px;
  background: currentColor;
  border-radius: 50%;
}

/* ---------- 提交成功提示 ---------- */
/* 自己写而不走 Vant 的 showSuccessToast：那个是深色底 + 白色对勾，
   需求要的是绿色，这里用 $color-success —— 和结论区的「按计划推进」同源。
   固定在视口顶部居中，不占文档流，也不随页面滚动 */
.toast {
  position: fixed;
  top: 24px;
  left: 50%;
  /* 比弹窗的 1000 高一层：提交后弹窗正在卸载，提示不能被它盖住 */
  z-index: 1100;
  max-width: calc(100% - 32px);
  padding: 10px 18px;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.5;
  color: #fff;
  text-align: center;
  background: $color-success;
  border-radius: 6px;
  /* 绿色底和白色页面之间加一点投影，避免看着像贴在内容上 */
  box-shadow: 0 4px 12px rgba($color-text-primary, 0.18);
  transform: translateX(-50%);
}

/* 进出各 0.2s：出现时从上方落 8px。位移要连同水平居中的 -50% 一起写，
   只写 translateY 会把提示从「居中」变回「左边缘对齐」 */
.toast-enter-active,
.toast-leave-active {
  transition: opacity 0.2s ease, transform 0.2s ease;
}

.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translate(-50%, -8px);
}

/* ---------- 窄屏（≤ $breakpoint-lg）：两栏堆叠 ---------- */
@media (max-width: $breakpoint-lg) {
  .two-columns {
    flex-direction: column;

    .left-column,
    .right-column {
      /* 去掉 7 : 4.5 的宽度比例，各自占满整行 */
      flex: none;
      width: 100%;
    }
  }
}

/* ---------- 移动端（≤ $breakpoint-md） ---------- */
@media (max-width: $breakpoint-md) {
  /* 标题和两个按钮挤在一行时可能放不下，允许换行 */
  .page-header-row {
    flex-wrap: wrap;
  }

  .page-header-actions {
    /* 换行后按钮贴左，不再被挤到标题右边 */
    width: 100%;
  }

  /* 两栏堆叠后间距收到 12px，和移动端其余页面的密度一致 */
  .two-columns,
  .left-column,
  .right-column {
    gap: 12px;
  }

  /* 证据行从四列改成「标签在左、三行文字在右」。
     标签跨三行，右侧每行各自对齐，信息一条不丢 */
  .evidence-row {
    grid-template-columns: 72px minmax(0, 1fr);
    gap: 4px 12px;
  }

  .evidence-label {
    grid-row: 1 / 4;
    grid-column: 1;
    align-self: start;
  }

  .evidence-title,
  .evidence-detail,
  .evidence-ref {
    grid-column: 2;
    /* 移动端不再单行省略：这里一行只放得下十几个字，
       省略号会吃掉后半句，改成允许折行 */
    overflow: visible;
    white-space: normal;
  }

  .evidence-ref {
    justify-self: start;
  }

  /* 提示贴着顶部，避开刘海 / 状态栏 */
  .toast {
    top: calc(16px + env(safe-area-inset-top));
    /* 窄屏上按钮上方就是标题区，提示占满整行更醒目 */
    width: calc(100% - 32px);
  }
}
</style>
