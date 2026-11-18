<template>
  <!-- 第 2 步：左栏填当前这个里程碑（含它的任务），右栏回显已经攒下来的，
       三个按钮跟在左栏表单下面。

       这一层做四件事：进来自库里读回已存的计划、把点过「完成」的收进去、
       在右栏点「编辑」把自己载入左栏、点「下一步」时把差异同步回库。
       填表的细节在三个子组件里 -->
  <div class="plan">
    <div class="plan-columns">
      <!-- 左栏：表单在上，三个按钮贴在它底下。
           按钮和表单同宽，不再横跨整页——它们操作的就是这一栏正在填的东西 -->
      <div class="plan-left">
        <Step2MilestoneForm
          v-model:form="currentForm"
          v-model:tasks="currentTasks"
          :index="formIndex"
          :editing="editingTempId !== null"
          @add-task="openTaskDialog"
          @edit-task="startEditTask"
          @finish="handleFinishMilestone"
          @cancel="cancelEdit"
        />

        <!-- 三个按钮。上一步单独在左，跳过和下一步成组在右：
             一路「往前走」的两个是一组，「退回去」和它们不是一类，
             摆在一起容易点错 -->
        <div class="plan-actions">
          <!-- 固定高度的一行：加载失败和提交失败共用这一格。
               有重试入口时（加载失败）跟着一起出现 -->
          <p
            :style="{ visibility: actionError ? 'visible' : 'hidden' }"
            class="plan-error"
            role="alert"
          >
            <span>{{ actionError }}</span>
            <button v-if="loadError" type="button" class="plan-retry" @click="loadSavedPlan">
              重新加载
            </button>
          </p>

          <div class="plan-actions-row">
            <div class="plan-actions-left">
              <button type="button" class="btn btn--ghost" @click="emit('back')">上一步</button>
              <button
                type="button"
                class="btn btn--ghost"
                :disabled="submitting"
                @click="emit('next')"
              >
                跳过
              </button>
            </div>

            <!-- 请求期间禁用并换文案，防连点发出两批 POST（同 Step1Connect）。
                 变灰只是个颜色，换文案才说明这次点击确实生效了。
                 计划没读完之前也禁用：这时候提交会把「还没读回来的那些」
                 当成不存在，重建成重复的几份 -->
            <button
              type="button"
              class="btn btn--primary"
              :disabled="submitting || loadingPlan || loadError !== ''"
              @click="handleNext"
            >
              {{ submitting ? '提交中...' : '下一步' }}
            </button>
          </div>
        </div>
      </div>

      <Step2Preview
        :milestones="localMilestones"
        :editing-temp-id="editingTempId"
        @edit="startEditMilestone"
        @remove="removeMilestone"
      />
    </div>

    <!-- 弹窗挂在这一层：遮罩要盖整页，塞进左栏那张卡片里会被
         .panel 的 overflow: hidden 裁掉。
         initial 只在「编辑已有任务」时传，新增时是 undefined -->
    <Step2TaskDialog
      v-if="taskDialogVisible"
      :initial="editingTaskInitial"
      :title="editingTaskTempId !== null ? '编辑任务' : '添加任务'"
      @save="handleTaskSaved"
      @cancel="taskDialogVisible = false"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import {
  createMilestone,
  deleteMilestone,
  getMilestones,
  updateMilestone,
  type UpdateMilestoneInput,
} from '@/api/milestones'
import { createTask, deleteTask, getTasks, updateTask, type UpdateTaskInput } from '@/api/tasks'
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
/* 库里原有的 + 本次新加的，混在同一个列表里。id === null 是新的，
   有值的是库里那条——提交时前者 POST、后者按差异 PUT。 */
const localMilestones = ref<DraftMilestone[]>([])

/* 左侧当前正在填的那一个。分开存而不是也放进 localMilestones：
   后者是「已经完成的」，界面上显示的序号、预览、清空动作
   都按这个界限走，混在一起就得靠一个字段去区分哪些算数 */
const currentForm = ref<MilestoneForm>(createMilestoneForm())
const currentTasks = ref<DraftTask[]>([])

/* 正在编辑哪一条：localMilestones 里的 tempId；null 表示新建。
   「完成」按钮在编辑时要改成「保存修改」并把结果写回这一条，
   而不是再 append 一份 */
const editingTempId = ref<number | null>(null)

/* 左栏标题里的序号。新建时是「列表长度 + 1」，编辑时是它在列表里的位置。
   不再单独存一个自增的计数器：加载已存计划之后那个数会和实际条数对不上 */
const formIndex = computed(() => {
  if (editingTempId.value === null) return localMilestones.value.length + 1

  const index = localMilestones.value.findIndex(
    (milestone) => milestone.tempId === editingTempId.value,
  )
  return index === -1 ? localMilestones.value.length + 1 : index + 1
})

/* 任务弹窗开着没有。关掉就整体卸掉，下次打开是干净的一份表单 */
const taskDialogVisible = ref(false)

/* 弹窗正在编辑哪个任务（currentTasks 里的 tempId）；null 表示新增 */
const editingTaskTempId = ref<number | null>(null)

/* 前端自己编的 id。里程碑和任务共用一个计数器，不是各编各的：
   这样所有 tempId 全局唯一，提交失败重试时那一个 createdIds
   就能同时装下两种记录，不用分两张表去查重 */
let tempIdSeq = 0

function nextTempId(): number {
  return ++tempIdSeq
}

/* ---------- 读回已存的计划 ---------- */
/* 进这一步时库里可能已经有里程碑和任务（第 3 步点「上一步」回来，
   或者用同一个项目重新走流程）。读回来显示在右栏，用户接着改 */
const loadingPlan = ref(true)
const loadError = ref('')

/* 库里长什么样，按 id 记一份。提交时拿它和当前值比，只把真的改过的字段发出去：
   PUT /milestones 不做无改动判断，发什么都会刷新 updated_at，
   而停滞提醒看的正是 updated_at——用户打开编辑框什么都没改就保存，
   不该把一条停滞了 10 天的里程碑变回「今天更新过」
   （任务的 PUT 后端自己会跳过没变的列，但这里一起比，少发几个请求） */
interface PlanSnapshot {
  title: string
  dueDate: string
  doneCriteria: string
}
interface TaskSnapshot extends PlanSnapshot {
  weight: number
}

const milestoneSnapshots = new Map<number, PlanSnapshot>()
const taskSnapshots = new Map<number, TaskSnapshot>()

/* 库里原来有哪些（按 id）。提交时「这个 id 不在列表里了」= 要删的那条。
   不能拿当前列表反推：被删掉的东西已经不在列表里了，没有第二个地方记得它 */
const savedMilestoneIds = new Set<number>()
const savedTaskIds = new Set<number>()

/* 这次提交已经删掉的 id。失败重试时跳过——再发一次 DELETE 会拿到 404，
   用户看到的「任务不存在」和真正失败的那一步对不上 */
const deletedMilestoneIds = new Set<number>()
const deletedTaskIds = new Set<number>()

async function loadSavedPlan(): Promise<void> {
  const projectId = props.projectId
  if (projectId === null) {
    loadingPlan.value = false
    loadError.value = '项目还没有创建成功，请回到上一步'
    return
  }

  loadingPlan.value = true
  loadError.value = ''

  try {
    const [milestoneList, taskList] = await Promise.all([
      getMilestones(projectId),
      getTasks(projectId),
    ])

    savedMilestoneIds.clear()
    savedTaskIds.clear()
    milestoneSnapshots.clear()
    taskSnapshots.clear()

    const loaded = milestoneList.map((milestone) => {
      savedMilestoneIds.add(milestone.id)
      const snapshot: PlanSnapshot = {
        title: milestone.title,
        dueDate: milestone.due_date ?? '',
        doneCriteria: milestone.done_criteria ?? '',
      }
      milestoneSnapshots.set(milestone.id, snapshot)

      const tasks = taskList
        .filter((task) => task.milestone_id === milestone.id)
        .map((task) => {
          savedTaskIds.add(task.id)
          const taskSnapshot: TaskSnapshot = {
            title: task.title,
            weight: task.weight,
            dueDate: task.due_date ?? '',
            doneCriteria: task.done_criteria ?? '',
          }
          taskSnapshots.set(task.id, taskSnapshot)

          return {
            tempId: nextTempId(),
            id: task.id,
            ...taskSnapshot,
          }
        })

      return {
        tempId: nextTempId(),
        id: milestone.id,
        ...snapshot,
        tasks,
      }
    })

    /* 接口回来之前用户可能已经在左栏点过「完成」了（读接口慢的时候）。
       那些 id 为 null 的还没落库，不能跟着这次赋值一起丢掉，
       接在已存记录后面 */
    const staged = localMilestones.value.filter((milestone) => milestone.id === null)
    localMilestones.value = [...loaded, ...staged]

    /* 游离任务（milestone_id 为 NULL）不在这里展示，也不进 savedTaskIds：
       这一页是按里程碑编计划的，没有入口能把它们挂到某一条下面；
       不记进来，提交时的「删掉了哪些任务」就不会误伤它们 */
  } catch (err) {
    loadError.value = err instanceof Error && err.message ? err.message : '加载已保存的计划失败'
  } finally {
    loadingPlan.value = false
  }
}

onMounted(() => {
  void loadSavedPlan()
})

/* ---------- 收一条里程碑（新建 / 保存修改） ---------- */
function handleFinishMilestone(): void {
  const title = currentForm.value.title.trim()

  /* 按钮本来是禁用的，这里是兜底：真有人从别处调进来，
     宁可什么都不做，也不要往库里塞一条没名字的里程碑 */
  if (!title) return

  const value = {
    title,
    dueDate: currentForm.value.dueDate,
    doneCriteria: currentForm.value.doneCriteria.trim(),
    /* 复制一份数组。任务对象本身可以直接引用：下面就把 currentTasks
       换成新数组了，老的这几个不会再被改到 */
    tasks: [...currentTasks.value],
  }

  if (editingTempId.value !== null) {
    /* 改的是已存或刚加的那一条，原地更新字段；id / tempId 不动 */
    const target = localMilestones.value.find(
      (milestone) => milestone.tempId === editingTempId.value,
    )
    if (target) Object.assign(target, value)
  } else {
    localMilestones.value.push({ tempId: nextTempId(), id: null, ...value })
  }

  editingTempId.value = null
  resetForm()
}

/* 左栏回到「新建下一条」。序号不再自己加：它由 formIndex 按列表长度算 */
function resetForm(): void {
  currentForm.value = createMilestoneForm()
  currentTasks.value = []
}

/* ---------- 编辑已存里程碑 ---------- */
function startEditMilestone(milestone: DraftMilestone): void {
  editingTempId.value = milestone.tempId
  currentForm.value = {
    title: milestone.title,
    dueDate: milestone.dueDate,
    doneCriteria: milestone.doneCriteria,
  }
  /* 浅拷贝数组，数组里是同一批任务对象；改字段和删任务都换新数组 / 新对象，
     不会碰回 milestone.tasks，取消编辑时原样还在 */
  currentTasks.value = [...milestone.tasks]
}

function cancelEdit(): void {
  editingTempId.value = null
  resetForm()
}

/* 从右栏删掉一条。已存的要确认一次：点「下一步」之后，
   它和它下面的任务会真的从库里删掉 */
function removeMilestone(milestone: DraftMilestone): void {
  if (milestone.id !== null && !window.confirm('删除后保存会同时删掉它下面的任务，确定删除？')) {
    return
  }

  localMilestones.value = localMilestones.value.filter((item) => item.tempId !== milestone.tempId)

  /* 正在编辑的就是被删掉的那条：左栏跟着退回新建状态，
     否则再点「保存修改」会找不到目标 */
  if (editingTempId.value === milestone.tempId) {
    cancelEdit()
  }
}

/* ---------- 弹窗存一条任务 ---------- */
function openTaskDialog(): void {
  editingTaskTempId.value = null
  taskDialogVisible.value = true
}

function startEditTask(tempId: number): void {
  editingTaskTempId.value = tempId
  taskDialogVisible.value = true
}

/* 弹窗的初始值。只在编辑已有任务时给，新增时是 undefined */
const editingTaskInitial = computed<NewTask | undefined>(() => {
  if (editingTaskTempId.value === null) return undefined

  const task = currentTasks.value.find((item) => item.tempId === editingTaskTempId.value)
  if (!task) return undefined

  return {
    title: task.title,
    weight: task.weight,
    dueDate: task.dueDate,
    doneCriteria: task.doneCriteria,
  }
})

function handleTaskSaved(task: NewTask): void {
  if (editingTaskTempId.value !== null) {
    /* 只换内容字段，id / tempId 保留：这个任务在库里还是同一条 */
    const targetId = editingTaskTempId.value
    currentTasks.value = currentTasks.value.map((item) =>
      item.tempId === targetId ? { ...item, ...task } : item,
    )
    editingTaskTempId.value = null
  } else {
    /* tempId 在这里补，新记录还没有库里 id。弹窗不认识这两个号，
       也就编不出两个一样的 */
    currentTasks.value.push({ tempId: nextTempId(), id: null, ...task })
  }

  taskDialogVisible.value = false
}

/* ---------- 提交 ---------- */
const submitting = ref(false)
const submitError = ref('')

/* 错误行显示哪一句：加载失败是挡住下一步的那个，优先显示 */
const actionError = computed(() => loadError.value || submitError.value)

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
  /* 计划还没读回来就提交，会把「库里已有的那些」当成不存在，重建成重复的一份。
     按钮那时也是禁用的，这里是兜底 */
  if (loadingPlan.value || loadError.value) {
    submitError.value = '计划还没有加载成功，请先重新加载'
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
    await syncPlan(projectId)
    emit('next')
  } catch (err) {
    /* 走到这里说明某一步没成功，很可能前面几步已经写进去了。
       不区分是哪一步：用户改不了后端的错，他能做的只有重试，
       而重试靠 createdIds / deleted*Ids 兜住不重复建、不重复删。
       非 Error 的兜底同样给一句人话，免得渲染出 "undefined" */
    submitError.value = err instanceof Error && err.message ? err.message : '提交失败，请重试'
  } finally {
    /* 放 finally 而不是成功分支里：失败路径必须把按钮解禁，
       否则用户连重试都点不动 */
    submitting.value = false
  }
}

/* 把「列表现在的样子」同步回库：先删、再改、再建。
   顺序有讲究：
   1. 先删任务再删里程碑。后端删里程碑只把任务的 milestone_id 置 NULL、
      不删任务（ON DELETE SET NULL），想让「删里程碑连任务一起删」
      必须自己逐条删任务——反过来先删里程碑，这些任务就丢了挂靠点，
      下一轮也认不出它们该不该删
   2. 串行发。任务要挂在里程碑的真实 id 上，得等上面那次回来；
      批量写记录并发省下的那点时间，不值得多一层 Promise.all 的错误处理 */
async function syncPlan(projectId: number): Promise<void> {
  const liveTaskIds = new Set<number>()
  for (const milestone of localMilestones.value) {
    for (const task of milestone.tasks) {
      if (task.id !== null) liveTaskIds.add(task.id)
    }
  }

  for (const taskId of savedTaskIds) {
    if (liveTaskIds.has(taskId) || deletedTaskIds.has(taskId)) continue
    await deleteTask(taskId)
    deletedTaskIds.add(taskId)
  }

  const liveMilestoneIds = new Set<number>()
  for (const milestone of localMilestones.value) {
    if (milestone.id !== null) liveMilestoneIds.add(milestone.id)
  }

  for (const milestoneId of savedMilestoneIds) {
    if (liveMilestoneIds.has(milestoneId) || deletedMilestoneIds.has(milestoneId)) continue
    await deleteMilestone(milestoneId)
    deletedMilestoneIds.add(milestoneId)
  }

  for (const milestone of localMilestones.value) {
    const milestoneId = await ensureMilestone(projectId, milestone)

    for (const task of milestone.tasks) {
      await ensureTask(projectId, milestoneId, task)
    }
  }
}

/* 返回这条里程碑在库里的 id：已存的直接用，新的 POST 之后补上 */
async function ensureMilestone(projectId: number, milestone: DraftMilestone): Promise<number> {
  if (milestone.id !== null) {
    const snapshot = milestoneSnapshots.get(milestone.id)
    const patch: UpdateMilestoneInput = buildMilestonePatch(snapshot, milestone)

    if (Object.keys(patch).length > 0) {
      await updateMilestone(milestone.id, patch)
      milestoneSnapshots.set(milestone.id, {
        title: milestone.title,
        dueDate: milestone.dueDate,
        doneCriteria: milestone.doneCriteria,
      })
    }

    return milestone.id
  }

  /* 上次已经建好的（失败重试）：不再发 POST，直接用那个 id */
  const known = createdIds.get(milestone.tempId)
  if (known !== undefined) return known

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

  /* 记下真实 id，两处都要：createdIds 管重试时不重复 POST；
     milestone.id 让这条从此走「已存」分支（快照没有，下次会全量发一次，
     多刷一次 updated_at，但不会重复建） */
  createdIds.set(milestone.tempId, created.id)
  milestone.id = created.id
  return created.id
}

/* 只挑真的改过的字段。快照丢了（理论上不会发生）就全量发：
   宁可多刷一次 updated_at，也不能漏掉用户改的内容 */
function buildMilestonePatch(
  snapshot: PlanSnapshot | undefined,
  milestone: DraftMilestone,
): UpdateMilestoneInput {
  if (!snapshot) {
    return {
      title: milestone.title,
      dueDate: milestone.dueDate,
      doneCriteria: milestone.doneCriteria,
    }
  }

  const patch: UpdateMilestoneInput = {}
  if (snapshot.title !== milestone.title) patch.title = milestone.title
  if (snapshot.dueDate !== milestone.dueDate) patch.dueDate = milestone.dueDate
  if (snapshot.doneCriteria !== milestone.doneCriteria) {
    patch.doneCriteria = milestone.doneCriteria
  }
  return patch
}

async function ensureTask(projectId: number, milestoneId: number, task: DraftTask): Promise<void> {
  if (task.id !== null) {
    const snapshot = taskSnapshots.get(task.id)
    const patch: UpdateTaskInput = buildTaskPatch(snapshot, task)

    if (Object.keys(patch).length > 0) {
      await updateTask(task.id, patch)
      taskSnapshots.set(task.id, {
        title: task.title,
        weight: task.weight,
        dueDate: task.dueDate,
        doneCriteria: task.doneCriteria,
      })
    }

    return
  }

  /* 同上：上次已经建好的跳过 */
  if (createdIds.has(task.tempId)) return

  const created = await createTask(projectId, {
    title: task.title,
    status: 'not_started',
    weight: task.weight,
    milestoneId,
    dueDate: task.dueDate || undefined,
    doneCriteria: task.doneCriteria || undefined,
  })

  createdIds.set(task.tempId, created.id)
  task.id = created.id
}

function buildTaskPatch(snapshot: TaskSnapshot | undefined, task: DraftTask): UpdateTaskInput {
  if (!snapshot) {
    return {
      title: task.title,
      weight: task.weight,
      dueDate: task.dueDate,
      doneCriteria: task.doneCriteria,
    }
  }

  const patch: UpdateTaskInput = {}
  if (snapshot.title !== task.title) patch.title = task.title
  if (snapshot.weight !== task.weight) patch.weight = task.weight
  if (snapshot.dueDate !== task.dueDate) patch.dueDate = task.dueDate
  if (snapshot.doneCriteria !== task.doneCriteria) patch.doneCriteria = task.doneCriteria
  return patch
}
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

/* 整页的竖排。按钮已经收进左栏（见 .plan-left），这里只剩两栏区 */
.plan {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

/* 左栏：表单在上，三个按钮紧贴在它下面。
   间距 8px 沿用按钮原先在整页底部时和两栏区之间的距离 */
.plan-left {
  display: flex;
  flex-direction: column;
  gap: 8px;
  /* 同两个子组件：长文本要能压，不能把这一行撑破 */
  min-width: 0;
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
.plan-actions-left {
  display: flex;
  gap: 6px;
}

/* 加载失败 / 提交失败的原因。和 .field-error 用同一个 $color-danger：
   在用户看来都是「这里有问题」，不该有两种红。
   固定高度且始终占位（模板里用 visibility 控制），出现和消失都不会把按钮推来推去 */
.plan-error {
  display: flex;
  align-items: center;
  gap: 8px;
  /* p 默认有 margin */
  height: 20px;
  margin: 0;
  font-size: 12px;
  color: $color-danger;
}

/* 加载失败时的重试入口。长得像链接：这一格的主操作仍然是下面的按钮 */
.plan-retry {
  flex: 0 0 auto;
  padding: 0;
  font-family: inherit;
  font-size: 12px;
  color: $color-primary;
  text-decoration: underline;
  background: none;
  border: none;
  cursor: pointer;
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
    justify-content: center;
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
