<template>
  <!-- 第 2 步的左栏：当前这一个里程碑的名称 / 目标日期 / 验收标准，
      下面挂它已添加的任务，底部一个「完成」把这一条收进 localMilestones。

       编辑已存的里程碑时这一栏复用同一套表单：由容器把内容填进来、
       editing 置 true，标题改成「编辑里程碑」，按钮变成「取消 / 保存修改」。

       表单内容和任务列表都存在容器里（走 v-model 拿那边的一份）：
       点完「完成」容器会把它俩整体清空，重置的是同一份数据，
       两边各存一份的话就会有一边没清干净 -->
  <section class="panel">
    <div class="panel-header">
      <!-- 序号由容器给。不在这里自己 +1：新建时是列表长度 + 1、
           编辑时是那条在列表里的位置，两种口径都归容器算 -->
      <h2 class="panel-title">{{ editing ? '编辑里程碑' : '里程碑' }} {{ index }}</h2>
    </div>

    <div class="panel-body">
      <!-- label 的 for 和控件的 id 一一对应，点文字就能聚焦到那个框。
           星号跟在文字后面、中间不留空格，间距交给 .field-required，
           免得碰上模板空白被压掉的问题（同 Step1Connect） -->
      <div class="field">
        <label class="field-label" for="milestone-title">
          名称<span class="field-required">*</span>
        </label>
        <input
          id="milestone-title"
          v-model="form.title"
          class="field-control"
          type="text"
          placeholder="例如 第一阶段：核心流程可用"
        />
      </div>

      <div class="field">
        <label class="field-label" for="milestone-due">目标日期</label>
        <!-- 原生日期控件，值就是 'YYYY-MM-DD'，后端原样存进 due_date。
             铁律 9 的时区换算是展示层的事，这里只传日期字符串 -->
        <input id="milestone-due" v-model="form.dueDate" class="field-control" type="date" />
      </div>

      <div class="field">
        <label class="field-label" for="milestone-criteria">验收标准</label>
        <textarea
          id="milestone-criteria"
          v-model="form.doneCriteria"
          class="field-control field-control--tall"
          placeholder="选填"
        ></textarea>
      </div>

      <!-- ---------- 任务区 ---------- -->
      <!-- 用 fieldset/legend 的话浏览器默认边框要去三次，这里就是一个块 -->
      <div class="task-block">
        <div class="task-block-head">
          <span class="task-block-label">任务</span>
          <!-- 任务的字段比里程碑多（还有权重、截止日期），塞进这一栏会把
               左栏拉得很长，所以走弹窗。这一栏只摆已加好的那几个 -->
          <button type="button" class="btn btn--ghost btn--small" @click="emit('add-task')">
            + 添加任务
          </button>
        </div>

        <!-- 用 ul / li：任务之间是并列的，读屏会念出条数。
             空的时候不留一个空的 ul，换成一句提示——空 ul 没有任何东西
             能告诉用户「这里本该有任务」 -->
        <ul v-if="tasks.length > 0" class="task-list">
          <li v-for="task in tasks" :key="task.tempId" class="task-row">
            <span class="task-dot"></span>
            <span class="task-title">{{ task.title }}</span>
            <span class="task-weight">权重 {{ task.weight }}</span>
            <!-- 改标题 / 权重 / 日期 / 验收标准都走同一个弹窗，
                 这里只负责说一声改哪个（tempId） -->
            <button
              type="button"
              class="task-edit"
              :aria-label="`编辑任务 ${task.title}`"
              @click="emit('edit-task', task.tempId)"
            >
              编辑
            </button>
            <!-- × 用文本而不是 van-icon：省一次按需引入，
                 而这个符号的形状在两种字体下都一样。
                 aria-label 是给读屏的——「×」念出来是「乘号」，
                 听不出是删哪个任务 -->
            <button
              type="button"
              class="task-remove"
              :aria-label="`删除任务 ${task.title}`"
              @click="removeTask(task.tempId)"
            >
              ×
            </button>
          </li>
        </ul>
        <p v-else class="task-empty">还没有任务</p>
      </div>

      <!-- 卡片底部。按钮靠右，和 Step1Connect 的 .panel-actions 同一套。
           编辑时多一个「取消」：改到一半不想存了，得有条路退回新建状态 -->
      <div class="panel-actions">
        <button v-if="editing" type="button" class="btn btn--ghost" @click="emit('cancel')">
          取消
        </button>

        <!-- 名称空着就禁用。这里不显示错误提示：按钮灰着的时候
             用户一眼能看到上面那个框是空的，再补一行红字是废话。
             判的是 trim 之后空不空——只有空格的名字不算填了
             （同 Step1Connect 的 validate） -->
        <button
          type="button"
          class="btn btn--primary"
          :disabled="!form.title.trim()"
          @click="emit('finish')"
        >
          {{ editing ? '保存修改' : '完成' }}
        </button>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import type { DraftTask, MilestoneForm } from './plan'

defineProps<{
  /* 当前是第几个里程碑，从 1 数起 */
  index: number
  /* 这一栏是在改已存的那一条，还是在新建下一条。
     决定标题文案和底部按钮的文字，不决定数据往哪走——
     数据由容器决定（见 Step2Plan 的 handleFinishMilestone） */
  editing?: boolean
}>()

const emit = defineEmits<{
  /* 打开任务弹窗。弹窗挂在容器上（遮罩要盖整页，写在卡片里
     会被 .panel 的 overflow: hidden 裁掉），所以这里只负责说一声 */
  'add-task': []
  /* 打开任务弹窗，改 currentTasks 里的某一个（带 tempId）。
     和 add-task 分开：容器要据此决定保存时是改任务还是加任务 */
  'edit-task': [tempId: number]
  /* 把当前这条收进 localMilestones（编辑时写回那一条）。 */
  finish: []
  /* 放弃这次编辑，退回新建状态 */
  cancel: []
}>()

const form = defineModel<MilestoneForm>('form', { required: true })
const tasks = defineModel<DraftTask[]>('tasks', { required: true })

/* 删掉一个任务。用 filter 整体换一个新数组而不是 splice 原数组：
   defineModel 靠「赋值给 .value」把改动传回容器，原地改数组元素
   虽然值也变了，但不会触发这次 emit */
function removeTask(tempId: number): void {
  tasks.value = tasks.value.filter((task) => task.tempId !== tempId)
}
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

$task-dot-size: 5px;

/* ---------- 卡片 ---------- */
/* 白底 + 1px 边框 + 6px 圆角，和第 1 步的 .panel 同一套外观。
   宽度不在这里定：比例 7 : 4.5 由容器那一层给（见 Step2Plan） */
.panel {
  display: flex;
  flex-direction: column;
  /* 允许被内容挤压，否则长任务标题会把这一栏撑破、比例就不是 7 : 4.5 了 */
  min-width: 0;
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;
  /* 兜住圆角，同 Step1Connect */
  overflow: hidden;
}

/* 48px 含底部 1px 分割线（全局 box-sizing: border-box），和另外几步对齐 */
.panel-header {
  display: flex;
  align-items: center;
  /* 不参与高度分配 */
  flex: 0 0 auto;
  height: 48px;
  padding: 0 16px;
  border-bottom: 1px solid $color-border;
}

.panel-title {
  /* h2 默认有 margin */
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: $color-text-primary;
}

.panel-body {
  display: flex;
  flex-direction: column;
  /* 6px 沿用 Step1Connect：字段挨着字段，同一张卡片里的间距要一致 */
  gap: 6px;
  padding: 16px;
}

/* 卡片底部那一行，按钮靠右。和 Step1Connect 的 .panel-actions 不同，
   那边左边还有一行提示，这里只有按钮，所以不写 space-between */
.panel-actions {
  display: flex;
  justify-content: flex-end;
  /* 编辑时有两个按钮（取消 / 保存修改） */
  gap: 8px;
  /* 和上面任务区之间隔开一档：它是「整张卡片」的动作，
     不属于任务区 */
  margin-top: 10px;
}

/* ---------- 表单字段 ---------- */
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

/* 必填星号。label 里星号前不写空格，间距全靠这条 margin */
.field-required {
  margin-left: 4px;
  color: $color-danger;
}

/* 输入框和 textarea 共用一套外观。
   font-family: inherit 不能省：表单控件默认用系统 UI 字体，
   中文会和页面其余部分对不上 */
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

  /* 聚焦换主色边框（同 TasksMilestonesTab）：这一页要填好几处，
     光标在哪一格得看得出来 */
  &:focus {
    border-color: $color-primary;
  }
}

/* 验收标准：多行文本，高度翻倍。上下 padding 要另外给——
   单行 input 靠固定高度就能把字垂直居中，textarea 的第一行会顶在边框上 */
.field-control--tall {
  height: 72px;
  padding: 8px 12px;
  line-height: 1.5;
  resize: vertical;
}

/* ---------- 任务区 ---------- */
.task-block {
  display: flex;
  flex-direction: column;
  gap: 8px;
  /* 和上面的字段拉开一档：从这里开始换了一件事（不再填里程碑本身） */
  margin-top: 10px;
}

/* 「任务」在左、按钮在右 */
.task-block-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  /* 标签变长时按钮不会被顶掉 */
  gap: 8px;
}

.task-block-label {
  font-size: 13px;
  color: $color-text-primary;
}

.task-list {
  /* ul 的浏览器默认值 */
  margin: 0;
  padding: 0;
  list-style: none;
  /* 任务多时这一块自己滚，而不是把整张卡片拉长到看不见「完成」。
     高度上限按「五行多一点」取，第五行露出来的那一点就是「下面还有」的信号 */
  max-height: 216px;
  overflow-y: auto;
}

/* 一行 = 圆点 + 标题 + 权重 + 删除。标题吃掉中间剩余的宽度，
   权重靠右但排在删除左边 */
.task-row {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 36px;

  /* 分割线只画在「有上一项」的项上，最后一项下面不会有 */
  & + & {
    border-top: 1px solid $color-border;
  }
}

/* 任务状态的小圆点。等宽的一个圆，标题从同一个位置起头。
   颜色按 $color-text-disabled：这一列现在恒为 not_started（绿点/红点
   留给状态定下来之后），灰点正好对上「还没开始」的界面语义。 */
.task-dot {
  flex: 0 0 auto;
  width: $task-dot-size;
  height: $task-dot-size;
  background: $color-text-disabled;
  border-radius: 50%;
}

.task-title {
  /* 吃掉中间剩下的宽度。min-width: 0 是必需的——flex 项默认
     min-width: auto，不下这一刀的话长标题不肯被压缩，
     会把权重和删除按钮挤出这一行 */
  flex: 1;
  min-width: 0;
  font-size: 13px;
  color: $color-text-primary;
  /* 太长就省略号。这里不换行：换行会让行高跟着变，
     36px 的固定行高就撑破了 */
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.task-weight {
  flex: 0 0 auto;
  font-size: 12px;
  color: $color-text-secondary;
}

/* 编辑任务。文字按钮，和删除按钮并排但不抢注意力：
   改是常规动作，删是不可逆动作，后者悬停时才转红 */
.task-edit {
  flex: 0 0 auto;
  height: 24px;
  padding: 0 6px;
  font-family: inherit;
  font-size: 12px;
  color: $color-primary;
  background: none;
  border: none;
  border-radius: 4px;
  cursor: pointer;

  &:hover,
  &:focus-visible {
    background: $color-primary-light;
  }
}

/* 删除按钮。做成一个方块而不是给 × 加 padding：
   点击区域由宽高给出，看得见的东西只有那个符号 */
.task-remove {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  font-family: inherit;
  font-size: 16px;
  line-height: 1;
  color: $color-text-secondary;
  background: none;
  border: none;
  border-radius: 4px;
  cursor: pointer;

  /* 删除是这一行里唯一不可逆的操作，悬停和聚焦时转成警示色。
     只变色不加背景——加了背景会让整行看着像被选中 */
  &:hover,
  &:focus-visible {
    color: $color-danger;
  }
}

/* 一个任务都没有时占的位置。用同样的 36px 行高，
   从「空」到「加了一个」这一行的高度不跳 */
.task-empty {
  display: flex;
  align-items: center;
  margin: 0;
  height: 36px;
  font-size: 13px;
  color: $color-text-secondary;
}

/* ---------- 按钮 ---------- */
/* 和 Step1Connect / Step2Plan 里的那份是同一种形状（scoped 样式
   不能跨文件复用，这是第 N 份）。这里多用到 --small 那一档：
   「+ 添加任务」是任务区里的次级动作，不该和「完成 / 下一步」
   长得一样大 */
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  /* 不参与所在行的宽度分配：文字再长也不该把按钮压扁 */
  flex: 0 0 auto;
  height: 32px;
  padding: 0 16px;
  font-size: 13px;
  font-weight: 600;
  /* button 默认用系统 UI 字体，中文会跟页面其他文字不一致 */
  font-family: inherit;
  border-radius: 6px;
  cursor: pointer;

  // 白底、灰边、深色字
  &--ghost {
    color: $color-text-primary;
    background: $color-bg-page;
    border: 1px solid $color-border;
  }

  // 主色底、白字。边框不写 none 而写主色：--ghost 那档的 1px 边框还在，
  // 两档的外框尺寸就完全一样，换个档位按钮不会挪动一个像素
  &--primary {
    color: #fff;
    background: $color-primary;
    border: 1px solid $color-primary;
  }

  &--small {
    height: 28px;
    padding: 0 10px;
    font-size: 12px;
  }

  &:disabled {
    cursor: not-allowed;
    opacity: 0.6;
  }
}

/* ---------- 窄屏 ---------- */
@media (max-width: $breakpoint-md) {
  /* 触控目标 ≥ 44px（CLAUDE.md 第六点五节）。默认那几档
     28 / 32 / 36px 都是给鼠标的尺寸。
     min-height 优先于 height，所以不用改上面那几条具体高度，
     多行文本的 72px 也不受影响 */
  .field-control,
  .btn,
  .task-row,
  .task-empty {
    min-height: 44px;
  }

  /* 删除和编辑两个小按钮单独给：它们的基础尺寸是 24px，
     撑到 44px 会把 36px 的行撑高——行高这时也已经是 44px 了，正好放得下 */
  .task-remove {
    width: 44px;
    height: 44px;
  }

  .task-edit {
    height: 44px;
    padding: 0 10px;
  }

  /* 收起滚动上限：手机上本来就是一屏一屏往下翻，
     再嵌一个内部滚动区会出现「两层滚动」，手指容易划错那一个 */
  .task-list {
    max-height: none;
  }
}
</style>
