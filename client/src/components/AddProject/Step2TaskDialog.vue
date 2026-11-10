<template>
  <!-- 任务弹窗：添加和编辑共用。外壳（遮罩、标题栏、底部按钮区、
       移动端底部弹出）都在 BaseDialog 里，这里只留表单本身。
       由容器用 v-if 挂上卸下，所以每次打开都是全新的一份表单，
       不用写「关闭时重置」；编辑时容器通过 initial 把原值带进来 -->
  <BaseDialog v-model="show" :title="props.title ?? '添加任务'">
    <div class="field">
      <label class="field-label" for="task-title">
        标题<span class="field-required">*</span>
      </label>
      <input
        id="task-title"
        ref="titleInput"
        v-model="form.title"
        class="field-control"
        type="text"
        placeholder="请输入任务标题"
      />
      <!-- 固定 16px 的提示位：没错误时是空的但一直占着，
           提示出现和消失都不会把下面的字段推来推去 -->
      <p class="field-error" role="alert">{{ errors.title }}</p>
    </div>

    <div class="field">
      <label class="field-label" for="task-weight">权重</label>
      <!-- v-model 不带 .number：值留在字符串形态，保存时统一交给
           parseWeight 解析（原因见 plan.ts 的 TaskForm）。
           min="0" 管的是上下箭头和浏览器自带的校验气泡，
           这里没走表单校验 API，负数仍要自己拦 -->
      <input id="task-weight" v-model="form.weight" class="field-control" type="number" min="0" />
      <p class="field-error" role="alert">{{ errors.weight }}</p>
    </div>

    <div class="field">
      <label class="field-label" for="task-due">截止日期</label>
      <input id="task-due" v-model="form.dueDate" class="field-control" type="date" />
    </div>

    <div class="field">
      <label class="field-label" for="task-criteria">验收标准</label>
      <textarea
        id="task-criteria"
        v-model="form.doneCriteria"
        class="field-control field-control--tall"
        placeholder="选填"
      ></textarea>
    </div>

    <template #footer>
      <button type="button" class="btn btn--ghost" @click="show = false">取消</button>
      <button type="button" class="btn btn--primary" @click="handleSave">保存</button>
    </template>
  </BaseDialog>
</template>

<script setup lang="ts">
import { nextTick, onMounted, ref, watch } from 'vue'
import BaseDialog from '@/components/common/BaseDialog.vue'
import { createTaskForm, parseWeight, type NewTask, type TaskForm } from './plan'

const props = defineProps<{
  /* 编辑已有任务时带进来的原值；新增时不传。
     只在挂载那一刻读一次（容器用 v-if 每次重挂），
     所以它变了也不该覆盖用户正在写的内容 */
  initial?: NewTask
  /* 标题栏文案。新增 / 编辑两种，由容器按状态给 */
  title?: string
}>()

const emit = defineEmits<{
  /* 保存这一条。带出去的是已经解析好的数字权重——
     解析只做一次，做在「离开这个弹窗」这个唯一的口子上 */
  save: [task: NewTask]
  /* 关弹窗。父组件收到后卸载本组件（见 Step2Plan） */
  cancel: []
}>()

/* BaseDialog 的开关。组件挂载即打开，关掉就通知父组件卸载——
   这里不自己留着隐藏状态，否则下一次打开拿到的还是上次填了一半的表单 */
const show = ref(true)

watch(show, (value) => {
  if (!value) emit('cancel')
})

/* 编辑时用原值铺满表单；新增时是一份空表单（权重默认 1）。
   weight 从 number 转回字符串：表单里这一格始终是字符串，
   解析统一在 handleSave 那一下做（见 plan.ts 的 TaskForm） */
const form = ref<TaskForm>(
  props.initial
    ? {
        title: props.initial.title,
        weight: String(props.initial.weight),
        dueDate: props.initial.dueDate,
        doneCriteria: props.initial.doneCriteria,
      }
    : createTaskForm(),
)

/* 两个字段各一条提示，空串表示通过。按字段存而不是存一个字符串数组：
   错误要显示在各自的输入框下面，数组只有一个顺序、对不回字段上去 */
const errors = ref({ title: '', weight: '' })

/* 打开就把光标放进标题框：这一趟进来十次有九次是先打标题，
   省一次点击（同 TasksMilestonesTab 的弹窗） */
const titleInput = ref<HTMLInputElement | null>(null)

onMounted(() => {
  /* nextTick 等一帧再聚焦：挂载那一刻元素虽然在，但还没进文档，
     直接 focus 在部分浏览器上不生效 */
  void nextTick(() => titleInput.value?.focus())
})

function handleSave(): void {
  const weight = parseWeight(form.value.weight)

  /* 每次点击整体重算一次：用户把标题补上、权重还错着时，
     上次那两条会一起更新，不会留下已经作废的提示。
     用 trim 后的结果判空——只有空格的标题不算填了 */
  const title = form.value.title.trim()
  errors.value = {
    title: title ? '' : '任务标题必填',
    weight: weight === null ? '权重请填 0 或正数' : '',
  }

  if (!title || weight === null) {
    return
  }

  emit('save', {
    title,
    weight,
    dueDate: form.value.dueDate,
    doneCriteria: form.value.doneCriteria.trim(),
  })
}
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

/* ---------- 表单字段 ---------- */
/* 和 Step2MilestoneForm 里那份是同一套尺寸（左栏的表单和弹窗里的表单
   看着要是一套东西），scoped 不能跨文件复用，这是第二份 */
.field {
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: 4px;
}

.field-label {
  font-size: 13px;
  color: $color-text-primary;
}

.field-required {
  margin-left: 4px;
  color: $color-danger;
}

.field-control {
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
}

.field-control--tall {
  height: 72px;
  padding: 8px 12px;
  line-height: 1.5;
  resize: vertical;
}

/* 字段下方的校验提示位。高度固定 16px 而不是「有内容才撑开」：
   出错和不出错占的位置一模一样，所以提示出现时下方内容一像素都不动。
   和 .field-error 同一个 $color-danger：星号说「这个必填」，
   这里说「为什么没通过」，同色才连得起来 */
.field-error {
  /* p 默认有 margin；不清掉的话固定高度 16px 之外还会多出上下 1em */
  margin: 0;
  height: 16px;
  /* 12px 的字放在 16px 的格子里，行高跟着格子走，文字才不会顶着上沿 */
  line-height: 16px;
  font-size: 12px;
  color: $color-danger;
  /* 文案变长时宁可靠固定高度裁掉，也不要折成两行顶破这 16px */
  white-space: nowrap;
  overflow: hidden;
}

/* ---------- 按钮 ---------- */
/* 和其余几份 .btn 同一套外观（scoped 样式不能跨文件复用）。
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

/* ---------- 窄屏 ---------- */
@media (max-width: $breakpoint-md) {
  /* 触控目标 ≥ 44px（CLAUDE.md 第六点五节）。
     min-height 优先于 height，多行文本的 72px 不受影响 */
  .field-control {
    min-height: 44px;
  }
}
</style>
