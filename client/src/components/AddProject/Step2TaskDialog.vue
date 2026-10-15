<template>
  <!-- 添加任务的弹窗。由容器用 v-if 挂上卸下，所以每次打开都是全新的
       一份表单，不用写「关闭时重置」。

       遮罩挂在容器的根节点下而不是任务区里：任务卡片有 overflow: hidden，
       写在里面遮罩连卡片都盖不满 -->
  <div class="modal-mask">
    <!-- role/aria-modal 交代这是个模态框：读屏会把底下的内容当背景隐去。
         aria-labelledby 指向标题，光标进去时念的是「添加任务」
         而不是一堆输入框 -->
    <div class="modal" role="dialog" aria-modal="true" aria-labelledby="task-dialog-title">
      <header class="modal-header">
        <h2 id="task-dialog-title" class="modal-title">添加任务</h2>
      </header>

      <div class="modal-body">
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
      </div>

      <footer class="modal-footer">
        <button type="button" class="btn btn--ghost" @click="emit('cancel')">取消</button>
        <button type="button" class="btn btn--primary" @click="handleSave">保存</button>
      </footer>
    </div>
  </div>
</template>

<script setup lang="ts">
import { nextTick, onMounted, ref } from 'vue'
import { createTaskForm, parseWeight, type NewTask, type TaskForm } from './plan'

const emit = defineEmits<{
  /* 保存这一条。带出去的是已经解析好的数字权重——
     解析只做一次，做在「离开这个弹窗」这个唯一的口子上 */
  save: [task: NewTask]
  cancel: []
}>()

const form = ref<TaskForm>(createTaskForm())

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

/* ---------- 弹窗 ---------- */
/* 遮罩铺满视口。position: fixed 的包含块是视口，所以它不受祖先
   定高 / overflow: hidden 的影响 */
.modal-mask {
  position: fixed;
  inset: 0;
  /* 项目里第二个用到层叠的地方（第一个是 TasksMilestonesTab 的弹窗，
     那边也是 1000）。两处不会同时出现：它们是两个页面 */
  z-index: 1000;
  display: flex;
  align-items: center;
  justify-content: center;
  /* 上下留白是给矮窗口的：对话框的 max-height 取这一层的 100%，
     永远比可视高度矮一截，居中时才不会把上沿顶出屏幕外 */
  padding: 32px 16px;
  /* 没有遮罩色变量，拿文字主色当半透明黑用：#1f2329 调淡之后
     和白底上的纯黑分不出来，不值得为它单开一个变量 */
  background: rgba($color-text-primary, 0.45);
}

.modal {
  display: flex;
  flex-direction: column;
  /* 和计划页的弹窗同宽。max-width 是窄屏的兜底：
     375px 的屏减掉左右各 16px 只剩 343px，靠它压下去而不是横向滚 */
  width: 480px;
  max-width: 100%;
  max-height: 100%;
  /* 圆角不被内容顶破，同 .panel */
  overflow: hidden;
  background: $color-bg-page;
  border-radius: 6px;
}

.modal-header {
  display: flex;
  align-items: center;
  flex: 0 0 auto;
  height: 48px;
  padding: 0 16px;
  border-bottom: 1px solid $color-border;
}

.modal-title {
  /* h2 默认有 margin */
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: $color-text-primary;
}

/* 四个字段在矮屏幕上可能超出可视高度，所以滚动放在这一层：
   头部和底部原地不动，只有表单区滚 */
.modal-body {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  gap: 6px;
  padding: 16px;
  overflow-y: auto;
}

.modal-footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex: 0 0 auto;
  gap: 8px;
  padding: 12px 16px;
  border-top: 1px solid $color-border;
}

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
/* 和其余几份 .btn 同一套外观（scoped 样式不能跨文件复用） */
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
  .field-control,
  .btn {
    min-height: 44px;
  }
}
</style>
