<template>
  <!-- 状态示例页：把首次使用、采集失败、审查中、证据不足、AI 不可用、
       用户纠错六种界面状态放在一起，方便对照设计稿点验交互。
       六张卡片是演示用的静态文案，按钮里能真跳转 / 真采集的都接上了。 -->

  <div class="status-example">
    <!-- ---------- 标题区 ---------- -->
    <header class="page-header">
      <h1 class="page-title">
        状态示例
        <span class="demo-badge">演示页面</span>
      </h1>
      <p class="page-subtitle">演示页面：首次使用、证据不足与服务异常的界面行为。</p>
    </header>

    <!-- ---------- 左右两栏 ---------- -->
    <!-- 两栏各自纵向排列，不用 grid：左右两列的卡片高度互不相关，
         排成 grid 会被同一行的最高卡片撑出空白 -->
    <div class="columns">
      <!-- ========== 左栏 ========== -->
      <div class="column">
        <!-- 1. 未添加项目 -->
        <section class="block">
          <header class="card-header">
            <h2 class="card-title">未添加项目</h2>
          </header>

          <div class="card-body">
            <p class="state-title">这里还没有项目</p>
            <p class="state-desc">连接本地 Git 仓库，并为项目建立计划。</p>

            <div class="actions">
              <button type="button" class="btn btn--primary" @click="goAddProject">添加项目</button>
            </div>
          </div>
        </section>

        <!-- 2. 仓库采集失败 -->
        <section class="block">
          <header class="card-header">
            <h2 class="card-title">仓库采集失败</h2>
          </header>

          <div class="card-body">
            <div class="alert alert--danger">
              C:\Projects\moonlight-api 不可访问。上次成功快照为 9月27日 09:00； 当前数据已过期。
            </div>

            <div class="actions">
              <button
                type="button"
                class="btn btn--ghost"
                :disabled="retrying"
                @click="handleRetryCollect"
              >
                {{ retrying ? '重试中…' : '重试采集' }}
              </button>
              <button type="button" class="btn btn--ghost" @click="goSettings">检查设置</button>
            </div>
          </div>
        </section>

        <!-- 3. 正在审查 -->
        <section class="block">
          <header class="card-header">
            <h2 class="card-title">正在审查</h2>
          </header>

          <div class="card-body">
            <div class="progress-head">
              <span class="progress-label">正在采集 Git 状态</span>
              <span class="progress-status">
                <span class="progress-dot"></span>
                进行中
              </span>
            </div>

            <!-- 进度条只是状态演示，不跟着真实采集进度走 -->
            <div class="progress-track">
              <div class="progress-fill"></div>
            </div>

            <p class="state-hint">可以继续浏览；完成后将在审查历史中显示。</p>
          </div>
        </section>
      </div>

      <!-- ========== 右栏 ========== -->
      <div class="column">
        <!-- 4. 证据不足 -->
        <section class="block">
          <header class="card-header">
            <h2 class="card-title">证据不足</h2>
          </header>

          <div class="card-body">
            <p class="state-title">本次无法判断完成度</p>
            <p class="state-desc">已读取 Git 活动，但没有可对照的任务验收或里程碑。</p>

            <div class="actions">
              <button type="button" class="btn btn--ghost" @click="goPlan">建立计划</button>
            </div>
          </div>
        </section>

        <!-- 5. AI 评估不可用 -->
        <section class="block">
          <header class="card-header">
            <h2 class="card-title">AI 评估不可用</h2>
          </header>

          <div class="card-body">
            <div class="alert alert--neutral">AI 请求超时。Git 快照已保存，规则提醒仍可查看。</div>

            <div class="actions">
              <button
                type="button"
                class="btn btn--ghost"
                :disabled="evaluateRetrying"
                @click="handleRetryEvaluate"
              >
                {{ evaluateRetrying ? '重试中…' : '重试评估' }}
              </button>
            </div>
          </div>
        </section>

        <!-- 6. 用户纠错 -->
        <section class="block">
          <header class="card-header">
            <h2 class="card-title">用户纠错</h2>
          </header>

          <div class="card-body">
            <form class="correction-form" @submit.prevent="handleSubmitFeedback">
              <div class="field">
                <label class="field-label" for="feedback-type">问题类型</label>
                <select id="feedback-type" v-model="feedbackType" class="field-control">
                  <option v-for="type in FEEDBACK_TYPES" :key="type" :value="type">
                    {{ type }}
                  </option>
                </select>
              </div>

              <div class="field">
                <label class="field-label" for="feedback-content">补充说明</label>
                <textarea
                  id="feedback-content"
                  ref="feedbackInput"
                  v-model="feedbackContent"
                  class="field-control field-control--textarea"
                  :class="{ 'field-control--error': feedbackError }"
                  placeholder="例如：提交 a3f9d1 与任务 #24 无关"
                  @input="feedbackError = ''"
                ></textarea>
                <p v-if="feedbackError" class="field-error">{{ feedbackError }}</p>
              </div>

              <div class="actions">
                <button type="submit" class="btn btn--primary" :disabled="submitting">
                  {{ submitting ? '提交中…' : '提交反馈' }}
                </button>
              </div>
            </form>
          </div>
        </section>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { showLoadingToast, showToast } from 'vant'
/* Toast 的样式按需引入；外观覆盖在文件末尾那段非 scoped 的 style 里 */
import 'vant/es/toast/style/index'
import { runReview } from '@/api/snapshots'
import { reevaluateProject } from '@/api/reviews'
import { useProjectStore } from '@/stores/project'

const route = useRoute()
const router = useRouter()

/* 这一页不随项目变内容，但地址仍在 /projects/:id/status 下：
   重试采集和跳转都落在地址里的那个项目，和侧栏保持同一份上下文 */
const projectStore = useProjectStore()
const projectId = computed(() => Number(route.params.id) || projectStore.currentProjectId)

/* ---------- 跳转 ---------- */
function goAddProject(): void {
  router.push({ name: 'add-project' })
}

function goSettings(): void {
  router.push({ name: 'settings', params: { id: projectId.value } })
}

function goPlan(): void {
  router.push({ name: 'plan', params: { id: projectId.value } })
}

/* ---------- 仓库采集失败：真的重试一次 ---------- */
/* 和提醒页的「重试」是同一个调用：采一遍仓库、落一条快照、触发 AI 评估。
   整条链路要几秒，在途时禁用按钮，避免连点产生多条快照 */
const retrying = ref(false)

async function handleRetryCollect(): Promise<void> {
  if (retrying.value) return
  retrying.value = true

  const toast = showLoadingToast({
    message: '正在重试采集…',
    duration: 0,
    forbidClick: true,
    className: 'status-toast',
  })

  let message = ''
  try {
    const snapshot = await runReview(projectId.value)
    /* 采集失败也会 resolve，只有 status 说了算（见 api/snapshots.ts） */
    message = snapshot.status === 'success' ? '重试成功' : '重试完成，仓库仍未采集成功'
  } catch (err) {
    message = err instanceof Error ? err.message : String(err)
  } finally {
    /* duration 是 0，任何一条路径漏掉 close，带 forbidClick 的遮罩
       就会一直盖在页面上 */
    toast.close()
    retrying.value = false
  }

  /* 放在 close 之后：Vant 的 Toast 默认单实例，先弹会被 close 一起收掉 */
  showToast({ message, className: 'status-toast' })
}

/* ---------- AI 评估不可用：接正式重评接口（P0-07） ---------- */
/* 不采新快照，只在最新快照上追加一条 review；失败原因按接口返回展示 */
const evaluateRetrying = ref(false)

async function handleRetryEvaluate(): Promise<void> {
  if (evaluateRetrying.value) return
  evaluateRetrying.value = true

  let message = ''
  try {
    const result = await reevaluateProject(projectId.value)
    message =
      result.ai_status === '评估不可用'
        ? `重试完成，评估仍不可用：${result.error_message ?? '原因未记录'}`
        : `重试成功：${result.ai_status}`
  } catch (err) {
    message = err instanceof Error ? err.message : String(err)
  } finally {
    evaluateRetrying.value = false
  }

  showToast({ message, className: 'status-toast' })
}

/* ---------- 用户纠错 ---------- */
const FEEDBACK_TYPES = ['提交与任务关联不准确', '任务状态误判', '其他'] as const

const feedbackType = ref<string>(FEEDBACK_TYPES[0])
const feedbackContent = ref('')
const feedbackError = ref('')
const feedbackInput = ref<HTMLTextAreaElement | null>(null)
const submitting = ref(false)

async function handleSubmitFeedback(): Promise<void> {
  if (submitting.value) return

  /* 先按后端 POST /corrections 的规则拦一次：content trim 后不能为空 */
  if (feedbackContent.value.trim() === '') {
    feedbackError.value = '请填写补充说明'
    feedbackInput.value?.focus()
    return
  }

  submitting.value = true
  try {
    /* 状态示例页不往 corrections 表里写：这里没有真实报告可挂，
       写进去会污染当前项目的纠错记录，还会触发一次真实 AI 重评。
       真入口在报告页，这里只演示提交态与成功反馈 */
    await new Promise<void>((resolve) => setTimeout(resolve, 400))
    feedbackContent.value = ''
    feedbackType.value = FEEDBACK_TYPES[0]
    showToast({ message: '反馈已提交', className: 'status-toast' })
  } finally {
    submitting.value = false
  }
}
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

/* 注意：这里不写 padding。外层的 .content（MainLayout）已经有
   $content-padding 的 24px 内边距 */
.status-example {
  display: flex;
  flex-direction: column;
  /* 标题区与两栏区之间 24px（同提醒页 / 计划页） */
  gap: 24px;
  width: 100%;
}

/* ---------- 标题区 ---------- */
.page-header {
  display: flex;
  flex-direction: column;
  gap: 8px;

  /* 全局 .page-title 的颜色写死成 #1f2329，这里改成引用变量 */
  .page-title {
    color: $color-text-primary;
  }

  .demo-badge {
    display: inline-block;
    margin-left: 8px;
    padding: 2px 8px;
    font-size: 12px;
    font-weight: 400;
    line-height: 18px;
    color: $color-warning;
    background: rgba($color-warning, 0.1);
    border-radius: 4px;
    vertical-align: middle;
  }

  .page-subtitle {
    margin: 0;
    font-size: 13px;
    color: $color-text-secondary;
  }
}

/* ---------- 两栏 ---------- */
.columns {
  display: flex;
  align-items: flex-start;
  gap: 16px;
}

.column {
  display: flex;
  /* 两栏等宽：basis 0、grow 1，宽度与内容无关 */
  flex: 1 1 0;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}

/* ---------- 卡片 ---------- */
.block {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  font-size: 13px;
  color: $color-text-secondary;
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;
}

.card-header {
  display: flex;
  align-items: center;
  flex: 0 0 auto;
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

.card-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px;
}

/* ---------- 卡片内的文字 ---------- */
.state-title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: $color-text-primary;
}

.state-desc {
  margin: 0;
  font-size: 13px;
  line-height: 1.6;
  color: $color-text-secondary;
}

.state-hint {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: $color-text-secondary;
}

/* ---------- 提示框 ---------- */
/* 左侧 2px 色条标严重程度，底色只做浅色铺底。
   路径很长，word-break 让它折行而不是把卡片撑宽 */
.alert {
  padding: 10px 12px;
  font-size: 12px;
  line-height: 1.6;
  color: $color-text-regular;
  border-left: 2px solid transparent;
  border-radius: 4px;
  word-break: break-all;

  &--danger {
    background: $color-danger-light;
    border-left-color: $color-danger;
  }

  &--neutral {
    background: $color-bg-sidebar;
    border-left-color: $color-text-disabled;
  }
}

/* ---------- 按钮组 ---------- */
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

/* 和 OverviewView / PlanView / SettingsView 里的 .btn 是同一套外观。
   多份重复是已知的账：抽公共组件要动多个页面，先按页面各写一份 */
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

  &--primary {
    color: $color-bg-page;
    background: $color-primary;
    border: 1px solid $color-primary;
  }

  &--ghost {
    color: $color-text-primary;
    background: $color-bg-page;
    border: 1px solid $color-border;
  }

  &:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
}

/* ---------- 正在审查 ---------- */
.progress-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.progress-label {
  font-size: 13px;
  font-weight: 600;
  color: $color-text-primary;
}

.progress-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex: 0 0 auto;
  font-size: 12px;
  color: $color-primary;
}

.progress-dot {
  width: 6px;
  height: 6px;
  background: $color-primary;
  border-radius: 50%;
}

.progress-track {
  height: 4px;
  overflow: hidden;
  background: $color-hover-bg;
  border-radius: 2px;
}

/* 演示用，固定 60%；真实进度由审查任务自己报告（目前没有这条通道） */
.progress-fill {
  width: 60%;
  height: 100%;
  background: $color-primary;
  border-radius: 2px;
}

/* ---------- 用户纠错表单 ---------- */
.correction-form {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.field-label {
  display: block;
  font-size: 13px;
  font-weight: 600;
  color: $color-text-primary;
}

/* 下拉和输入框共用一套外观；textarea 只多一条高度和上下内边距 */
.field-control {
  display: block;
  width: 100%;
  height: 36px;
  padding: 0 12px;
  font-family: inherit;
  font-size: 13px;
  color: $color-text-primary;
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;
  outline: none;

  &:focus {
    border-color: $color-primary;
  }

  &--error {
    border-color: $color-danger;
  }

  &--textarea {
    height: 36px;
    padding: 8px 12px;
    line-height: 18px;
    /* 演示页允许往下拉长，内容多时不至于只能看到一行 */
    resize: vertical;
  }
}

/* 下拉箭头自己画：关掉系统那套后跨浏览器外观一致。
   颜色是 $color-text-secondary 的 #86909c，写成 %23 转义 */
select.field-control {
  padding-right: 32px;
  appearance: none;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 12' fill='none'%3E%3Cpath d='M3 5l3 3 3-3' stroke='%2386909c' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");
  background-repeat: no-repeat;
  background-position: right 12px center;
  background-size: 12px 12px;
  cursor: pointer;
}

.field-error {
  margin: 0;
  font-size: 12px;
  color: $color-danger;
}

/* ---------- 窄屏（≤ $breakpoint-lg）：两栏堆叠，整页滚动 ---------- */
@media (max-width: $breakpoint-lg) {
  .columns {
    flex-direction: column;
  }

  /* 堆叠后两栏各占整宽，不再参与等宽分配 */
  .column {
    flex: none;
    width: 100%;
  }
}

/* ---------- 移动端（≤ $breakpoint-md） ---------- */
@media (max-width: $breakpoint-md) {
  /* 触控目标 ≥ 44px（CLAUDE.md 第六点五节） */
  .btn {
    height: 44px;
    padding: 0 20px;
  }

  .field-control {
    height: 44px;

    &--textarea {
      /* 手机上多留两行的高度，键盘弹起时不至于只能看到半行 */
      height: 88px;
      padding: 12px;
    }
  }
}
</style>

<!-- Toast 是 teleport 到 body 上的，scoped 选择器够不着它，所以这一段不写 scoped。
     外观和提醒页 / Git 审查页的 Toast 一致：白底、细边框、主文字色 -->
<style lang="scss">
@use '@/styles/variables' as *;

.van-toast.status-toast {
  --van-toast-background: #{$color-bg-page};
  --van-toast-text-color: #{$color-text-primary};
  --van-toast-loading-icon-color: #{$color-primary};

  width: max-content;
  max-width: min(300px, calc(100vw - 48px));
  min-height: 0;
  padding: 16px 20px;
  font-size: 13px;
  line-height: 1.5;
  color: $color-text-primary;
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.08);
}
</style>
