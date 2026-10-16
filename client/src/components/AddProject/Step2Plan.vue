<template>
  <!-- 第 2 步：左栏填当前这个里程碑（含它的任务），右栏回显已经攒下来的，
       底部三个按钮走出去。

       这一层只做三件事：存 localMilestones、把点过「完成」的收进去、
       点「下一步」时一次性提交。填表的细节在三个子组件里 -->
  <div class="plan">
    <div class="plan-columns">
      <Step2MilestoneForm
        v-model:form="currentForm"
        v-model:tasks="currentTasks"
        :index="milestoneIndex"
        @add-task="taskDialogVisible = true"
        @finish="handleFinishMilestone"
      />

      <Step2Preview :milestones="localMilestones" />
    </div>

    <!-- 底部三个按钮。上一步单独在左，跳过和下一步成组在右：
         一路「往前走」的两个是一组，「退回去」和它们不是一类，
         摆在一起容易点错 -->
    <div class="plan-actions">
      <!-- <p v-show="submitError" class="plan-error" role="alert">{{ submitError }}</p> -->
      <p :style="{visibility: submitError ? 'visible' : 'hidden'}" class="plan-error" role="alert">
        {{ submitError }}
      </p>

      <div class="plan-actions-row">
        <div class="plan-actions-left">
          <button type="button" class="btn btn--ghost" @click="emit('back')">上一步</button>
          <button type="button" class="btn btn--ghost" :disabled="submitting" @click="emit('next')">
            跳过
          </button>
        </div>

        <!-- 请求期间禁用并换文案，防连点发出两批 POST（同 Step1Connect）。
             变灰只是个颜色，换文案才说明这次点击确实生效了 -->
        <button
          type="button"
          class="btn btn--primary"
          :disabled="submitting"
          @click="handleNext"
        >
          {{ submitting ? '提交中...' : '下一步' }}
        </button>
      </div>
    </div>

    <!-- 弹窗挂在这一层：遮罩要盖整页，塞进左栏那张卡片里会被
         .panel 的 overflow: hidden 裁掉 -->
    <Step2TaskDialog
      v-if="taskDialogVisible"
      @save="handleTaskSaved"
      @cancel="taskDialogVisible = false"
    />
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { createMilestone } from '@/api/milestones'
import { createTask } from '@/api/tasks'
import Step2MilestoneForm from './Step2MilestoneForm.vue'
import Step2Preview from './Step2Preview.vue'
import Step2TaskDialog from './Step2TaskDialog.vue'
import {
  createMilestoneForm,
  type DraftMilestone,
  type DraftTask,
  type MilestoneForm,
  type NewTask,
} from './plan'

const props = defineProps<{
  /* 第 1 步建出来的项目 id，里程碑和任务要挂到它上面 */
  projectId: number | null
}>()

const emit = defineEmits<{
  /* 回第 1 步。那边会认出项目已经建好了，表单转成只读 */
  back: []
  /* 计划提交完了（或者点了跳过），进第 3 步 */
  next: []
}>()

/* ---------- 待提交的数据 ---------- */
/* 已经点过「完成」的里程碑，加上每个里程碑下面的任务。
   它是「点下一步之前」的暂存区：库里还没有这些记录，
   用户点「上一步」或者关掉页面，它们就没了 */
const localMilestones = ref<DraftMilestone[]>([])

/* 左侧当前正在填的那一个。分开存而不是也放进 localMilestones：
   后者是「已经完成的」，界面上显示的序号、预览、清空动作
   都按这个界限走，混在一起就得靠一个字段去区分哪些算数 */
const currentForm = ref<MilestoneForm>(createMilestoneForm())
const currentTasks = ref<DraftTask[]>([])

/* 当前的里程碑序号，从 1 数起，点一次「完成」加一 */
const milestoneIndex = ref(1)

/* 任务弹窗开着没有。关掉就整体卸掉，下次打开是干净的一份表单 */
const taskDialogVisible = ref(false)

/* 前端自己编的 id。里程碑和任务共用一个计数器，不是各编各的：
   这样所有 tempId 全局唯一，提交失败重试时那一个 createdIds
   就能同时装下两种记录，不用分两张表去查重 */
let tempIdSeq = 0

function nextTempId(): number {
  return ++tempIdSeq
}

/* ---------- 收一条里程碑 ---------- */
function handleFinishMilestone(): void {
  const title = currentForm.value.title.trim()

  /* 按钮本来是禁用的，这里是兜底：真有人从别处调进来，
     宁可什么都不做，也不要往库里塞一条没名字的里程碑 */
  if (!title) return

  localMilestones.value.push({
    tempId: nextTempId(),
    title,
    dueDate: currentForm.value.dueDate,
    doneCriteria: currentForm.value.doneCriteria.trim(),
    /* 复制一份数组。任务对象本身可以直接引用：下面就把 currentTasks
       换成新数组了，老的这几个不会再被改到 */
    tasks: [...currentTasks.value],
  })

  /* 三样一起重置：表单、任务、序号。漏掉序号就会连着出现两个「里程碑 1」 */
  currentForm.value = createMilestoneForm()
  currentTasks.value = []
  milestoneIndex.value += 1
}

/* ---------- 弹窗存一条任务 ---------- */
function handleTaskSaved(task: NewTask): void {
  /* tempId 在这里补。弹窗不认识这个号，也就编不出两个一样的 */
  currentTasks.value.push({ tempId: nextTempId(), ...task })
  taskDialogVisible.value = false
}

/* ---------- 提交 ---------- */
const submitting = ref(false)
const submitError = ref('')

/* tempId → 库里那条记录的 id。失败重试时照着它跳过已经建好的那些。

   建到一半断了（服务挂了、网络断了），用户再点一次「下一步」，
   已经落库的里程碑和任务不该再建一遍——后端对标题没有唯一约束，
   重试就是两份。需求要的是「失败停在当前步」，
   而能安全重试的前提就是别重复建 */
const createdIds = new Map<number, number>()

async function handleNext(): Promise<void> {
  /* projectId 是 null 说明第 1 步没走完。正常进不来（进第 2 步的前提是
     项目已经建好），真到了这里就停住——没有 id，里程碑挂不到任何地方 */
  if (props.projectId === null) {
    submitError.value = '项目还没有创建成功，请回到上一步'
    return
  }
  /* 存成局部常量：下面 await 之后再用 props.projectId，
     类型上它还是 number | null（await 之间这个判断不作数） */
  const projectId = props.projectId

  /* 左侧那份没点「完成」的，先收进来：填完最后一个直接点「下一步」
     是很常见的动作，这时把人家填的东西丢掉说不过去。
     只在名称非空时收——名称空着的那份本来就是没填完的 */
  if (currentForm.value.title.trim()) {
    handleFinishMilestone()
  }

  submitting.value = true
  submitError.value = ''

  try {
    for (const milestone of localMilestones.value) {
      let milestoneId = createdIds.get(milestone.tempId)

      if (milestoneId === undefined) {
        /* status 固定传 not_started：新建的东西本来就是没开始的，
           界面上也没有让用户挑状态的入口（铁律 10 的枚举值之一） */
        const created = await createMilestone(projectId, {
          title: milestone.title,
          status: 'not_started',
          /* 空串传 undefined 而不是空串：少传一个字段更贴近「用户没填」，
             后端两种情况都存 NULL，但这里不替它做转换
             （同 Step1Connect 的 description） */
          dueDate: milestone.dueDate || undefined,
          doneCriteria: milestone.doneCriteria || undefined,
        })
        milestoneId = created.id
        createdIds.set(milestone.tempId, milestoneId)
      }

      /* 串行发。任务要挂在里程碑的真实 id 上，得等上面那次回来；
         同一个里程碑里的几个任务理论上能并发，但批量建记录这种事
         并发省下的那点时间不值得多一层 Promise.all 的错误处理 */
      for (const task of milestone.tasks) {
        if (createdIds.has(task.tempId)) continue

        const created = await createTask(projectId, {
          title: task.title,
          status: 'not_started',
          weight: task.weight,
          milestoneId,
          dueDate: task.dueDate || undefined,
          doneCriteria: task.doneCriteria || undefined,
        })
        /* 任务的 realId 也记下来。值本身没人用，存进去是为了 has() 能查到
           ——上面那句 continue 靠的就是「这个 tempId 已经在表里」 */
        createdIds.set(task.tempId, created.id)
      }
    }

    emit('next')
  } catch (err) {
    /* 走到这里说明某一条没建成功，很可能前面几条已经建好了。
       不区分是哪一条：用户改不了后端的错，他能做的只有重试，
       而重试靠 createdIds 兜住不重复。非 Error 的兜底同样给一句人话，
       免得渲染出 "undefined" */
    submitError.value = err instanceof Error && err.message ? err.message : '提交失败，请重试'
  } finally {
    /* 放 finally 而不是成功分支里：失败路径必须把按钮解禁，
       否则用户连重试都点不动 */
    submitting.value = false
  }
}
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

/* 整页的竖排：两栏区在上，三个按钮在下 */
.plan {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

/* ---------- 两栏 ---------- */
/* 比例 7 : 4.5。写成 flex 的份数而不是百分比：份数不用凑够 100，
   改动比例时只动这两个数。
   align-items 用 flex-start 而不是默认的 stretch——左栏通常比右栏高得多，
   拉齐会让预览那张卡片空出一大截白底 */
.plan-columns {
  display: flex;
  align-items: flex-start;
  gap: 16px;

  /* 子组件的根元素会带上本组件的 data-v 属性（同 AddProjectView 里
     那个 fade 的说明），所以这两条选得中它们的根节点 */
  > :first-child {
    /* 7 : 4.5 ≈ 61% : 39%。flex-basis 0 让两边都从零开始分，
       内容多少不影响比例；两个子组件各自都有 min-width: 0，
       长文本才会被压缩而不是把这一行撑破 */
    flex: 7;
  }

  > :last-child {
    flex: 4.5;
  }
}

/* ---------- 底部按钮 ---------- */
.plan-actions {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.plan-actions-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}
.plan-actions-left{
  display: flex;
  gap: 6px;
}

/* 提交失败的原因。和 .field-error 用同一个 $color-danger：
   在用户看来都是「这里有问题」，不该有两种红 */
.plan-error {
  /* p 默认有 margin */
  height: 15px;
  margin: 0;
  font-size: 12px;
  color: $color-danger;
}

/* ---------- 按钮 ---------- */
/* 按钮基类。和 Step1Connect / Step2MilestoneForm 里那份是同一种形状
   （scoped 不能跨文件复用），这里用到 --ghost 和 --primary 两档 */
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

  &:disabled {
    cursor: not-allowed;
    opacity: 0.6;
  }
}

/* ---------- 窄屏（≤1200px） ---------- */
/* 这一段原先挂在 $breakpoint-md（768px）上。两栏堆叠提前到 1200px 之后，
   768 那一档被它整个盖住，两块合成一块：留两份的话改一处忘一处，
   窄屏到底以哪份为准就说不清了 */
@media (max-width: $breakpoint-lg) {
  /* 两栏堆叠，预览区落在下面（DOM 顺序就是左栏在前，这里只改方向）。
     堆叠之后主轴变成竖直方向，那两个 flex 份数会跑去分「高度」，
     所以归零按内容高度排——顺便把「靠子项 min-height: auto 兜着」
     这层依赖也去掉 */
  .plan-columns {
    flex-direction: column;
    align-items: stretch;

    > :first-child,
    > :last-child {
      flex: 0 0 auto;
    }
  }

  /* 三个按钮竖排、每个独占一行。
     横排走到 1200px 以下时，三个按钮加上中间的间距已经把这个宽度
     分完了，「上一步」三个字加左右 16px 内边距就贴到边，触控目标
     也压不到 44px。

     这里不需要动模板：外层转成列之后，里面 .plan-actions-right
     这一层跟着竖过来，它装的三个元素（错误文案、跳过、下一步）
     就自然排到了「上一步」下面，DOM 顺序正好是想要的顺序 */
  .plan-actions {
    flex-direction: column;
    align-items: stretch;
  }

  .plan-actions-row,
  .plan-actions-left {
    flex-direction: column;
    align-items: stretch;
  }

  /* 提交失败的原因：竖排下它独占一行，居中之后读起来是「整组按钮的说明」；
     左对齐会被当成「跳过」这一个按钮的提示 */
  .plan-error {
    display: block;
    text-align: center;
  }

  /* 触控目标 ≥ 44px（CLAUDE.md 第六点五节）。min-height 会盖过基类的
     height: 32px，不去改 height 是为了留住「32 是桌面值」这件事。
     宽度撑满整行，三个按钮左右边缘对齐 */
  .btn {
    width: 100%;
    min-height: 44px;
  }
}
</style>
