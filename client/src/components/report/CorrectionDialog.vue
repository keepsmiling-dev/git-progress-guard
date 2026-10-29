<template>
  <!-- 反馈结论的弹窗。外壳（遮罩、标题栏、底部按钮区、移动端底部弹出）
       都在 BaseDialog 里，这里只留输入区和提交逻辑 -->
  <BaseDialog v-model="show" title="补充说明 / 纠错">
    <!-- 不额外放可见的 label：标题已经说明这段要填什么，
         用 aria-label 给读屏补上，视觉上维持一个输入区（同需求稿） -->
    <textarea
      ref="contentInput"
      v-model="content"
      class="field-control field-control--tall"
      aria-label="补充说明或纠错内容"
      placeholder="例如：任务#25 正在等待外部评审，并非停滞..."
      :disabled="submitting"
      @input="clearError"
    ></textarea>

    <!-- 校验失败和后端报错共用这一行。没错误时也占着位置，
         提示出现不会把底部按钮推下去 -->
    <p class="field-error" role="alert">{{ error }}</p>

    <template #footer>
      <button type="button" class="btn btn--ghost" :disabled="submitting" @click="show = false">
        取消
      </button>
      <button type="button" class="btn btn--primary" :disabled="submitting" @click="handleSubmit">
        {{ submitting ? '提交中...' : '提交' }}
      </button>
    </template>
  </BaseDialog>
</template>

<script setup lang="ts">
import { nextTick, onMounted, ref, watch } from 'vue'
import BaseDialog from '@/components/common/BaseDialog.vue'
import { createCorrection, type CorrectionResult } from '@/api/corrections'
import { ApiError } from '@/api/error'

const props = defineProps<{
  projectId: number
  /* 从某个具体任务点进来时由父组件带上；目前报告页是全局反馈，
     传的就是 undefined（后端存 NULL） */
  taskId?: number
  /* 用户正在看的那份报告的 id：后端用它写纠错行的 review_id 和新报告的
     parent_review_id。报告页一定能给，给不出（比如页面还没拿到结论）就省掉 */
  reviewId?: number
}>()

const emit = defineEmits<{
  /* 提交成功，带回后端重评的结果（新 reviewId / snapshotId）。
     父组件负责关掉弹窗、弹 Toast、跳转——
     弹窗自己不管「关掉之后那一秒」的事，它只回答「存下了没有」 */
  submitted: [result: CorrectionResult]
  /* 用户主动关掉（遮罩 / 关闭按钮 / 取消） */
  cancel: []
}>()

/* BaseDialog 的开关。组件挂载即打开，关掉就通知父组件卸载 */
const show = ref(true)

watch(show, (value) => {
  if (!value) emit('cancel')
})

const content = ref('')
/* 空串表示没有错误。校验提示和后端报错都是给用户看的同一件事，
   共用一份状态，不分成两个 ref 再在模板里挑 */
const error = ref('')
/* 提交中：按钮置灰、输入框禁用。不做这个的话连点两次会写两条一样的纠错 */
const submitting = ref(false)

const contentInput = ref<HTMLTextAreaElement | null>(null)

onMounted(() => {
  /* 打开就聚焦：这一趟进来必然是要打字。
     nextTick 等一帧再聚焦：挂载那一刻元素虽然在了，但还没进文档，
     直接 focus 在部分浏览器上不生效（同 Step2TaskDialog） */
  void nextTick(() => contentInput.value?.focus())
})

/* 用户一改内容就把旧提示收掉：校验失败后接着打字，
   那条「请填写...」不该继续挂在下面 */
function clearError(): void {
  if (error.value) error.value = ''
}

async function handleSubmit(): Promise<void> {
  /* 提交中忽略重复点击。按钮已经 disabled，这里再兜一次：
     回车 / 程序调用不会走按钮那层 */
  if (submitting.value) return

  const text = content.value.trim()
  if (!text) {
    error.value = '请填写补充说明或纠错内容'
    return
  }

  error.value = ''
  submitting.value = true
  try {
    const result = await createCorrection(props.projectId, {
      content: text,
      /* 没传 taskId 就整个省掉，不传 undefined：
         JSON.stringify 会把 undefined 的键丢掉，结果一样，
         但省掉之后请求体里就是「没有这个字段」，和后端「选填」的口径一致 */
      ...(props.taskId === undefined ? {} : { taskId: props.taskId }),
      ...(props.reviewId === undefined ? {} : { reviewId: props.reviewId }),
    })
    emit('submitted', result)
  } catch (err) {
    /* 后端回 { error } 时 request 抛 ApiError（中文原文），
       网络失败 / 后端没起抛 TypeError（消息是英文的 Failed to fetch），
       后者不能原样显示，换成一句人话 */
    error.value = err instanceof ApiError ? err.message : '提交失败，请检查后端是否在运行'
  } finally {
    submitting.value = false
  }
}
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

/* ---------- 输入区 ---------- */
/* 和 Step2TaskDialog 同一套控件外观（scoped 样式不能跨文件复用） */
.field-control {
  width: 100%;
  padding: 8px 12px;
  font-family: inherit;
  font-size: 13px;
  line-height: 1.6;
  color: $color-text-primary;
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;
  outline: none;

  &:focus {
    border-color: $color-primary;
  }

  &:disabled {
    color: $color-text-secondary;
    background: $color-bg-sidebar;
  }
}

/* 编辑框比表单里那些 72px 的高一截：这里是弹窗唯一的主要输入，
   写一整句话（甚至几行）时不该只看见两行 */
.field-control--tall {
  min-height: 140px;
  resize: vertical;
}

/* 校验 / 接口错误。最小高度而不是固定高度：后端文案可能折行，
   固定 16px 会把第二行裁掉；没错误时那一行仍是占位，不跳动 */
.field-error {
  margin: 0;
  min-height: 16px;
  font-size: 12px;
  line-height: 16px;
  color: $color-danger;
}

/* ---------- 按钮 ---------- */
/* 与各页面 .btn 同一套外观（scoped 样式不能跨文件复用）。
   移动端 44px 的触控高度由 BaseDialog 统一给底栏里的按钮加 */
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  height: 32px;
  padding: 0 16px;
  font-size: 13px;
  font-weight: 600;
  font-family: inherit;
  border-radius: 6px;
  cursor: pointer;

  &--ghost {
    color: $color-text-primary;
    background: $color-bg-page;
    border: 1px solid $color-border;
  }

  &--primary {
    color: #fff;
    background: $color-primary;
    border: 1px solid $color-primary;
  }

  &:disabled {
    cursor: not-allowed;
    opacity: 0.6;
  }
}

/* ---------- 移动端 ---------- */
@media (max-width: $breakpoint-md) {
  .field-control--tall {
    /* 手机上手动拉伸编辑框不好操作，关掉把手 */
    min-height: 120px;
    resize: none;
  }
}
</style>
