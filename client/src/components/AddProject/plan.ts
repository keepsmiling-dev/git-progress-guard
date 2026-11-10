/* 第 2 步表单的形状。和第 1 步的 form.ts 一个道理：容器存这份数据，
   三个子组件各自改它或读它。类型写在任何一个组件里，其余几个都得反过来
   import 组件——组件互相 import 之后，拆分的边界就没了。

   这里的分工：MilestoneForm / TaskForm 是「表单里正在填的那份」，
   DraftMilestone / DraftTask 是「已经点过保存、还没提交给后端的那份」。
   两者字段几乎一样但不合并：表单里的 weight 是字符串（输入框给什么就是什么），
   草稿里的 weight 是 number（已经解析过），用同一个类型就得让每一处
   都去判断手里这份到底是哪种 */

/* 无权重时的默认值。CLAUDE.md 铁律 4：无权重默认 1（等权）。
   后端也补这个值（见 server/src/routes/tasks.ts），两处是同一个约定，
   写成一个常量免得一边改成 2 一边还是 1 */
export const DEFAULT_TASK_WEIGHT = 1

/* 里程碑表单：左侧当前正在填的那个。三个字段都允许空串，
   只有 title 非空才能点「完成」（见 Step2MilestoneForm 的按钮） */
export interface MilestoneForm {
  title: string
  /* 'YYYY-MM-DD'，原生 date 输入框给的就是这个格式；没填是空串
     （不用 null：v-model 接 date 控件时，清空后拿到的是空串，
     再判一次 null 是多余的） */
  dueDate: string
  doneCriteria: string
}

/* 任务表单：弹窗里正在填的那个。
   weight 是字符串而不是 number——输入框给的本来就是字符串，
   写 v-model.number 的话「1」删空之后拿到的是空串而不是 0，
   类型上说是 number 实际拿到 string，等于把问题推到后面。
   解析统一放在 parseWeight 里，只在保存那一下做一次 */
export interface TaskForm {
  title: string
  weight: string
  dueDate: string
  doneCriteria: string
}

/* 已经点过「保存」、攒在里程碑下面的任务。
   和 DraftMilestone 绑在一起，提交时跟着它一起走 */
export interface DraftTask {
  /* 前端自己编的 id，只在提交前这一小段时间里当 key 用：
     列表 v-for、失败重试时认哪条已经建过（见 Step2Plan 的 createdIds）。
     真正落库的 id 由后端返回，是另一个数，两者不要混 */
  tempId: number
  /* 库里那条任务的真实 id。新加的（还没 POST）是 null；
     从库里读回来的有值，提交时走 PUT 而不是再建一份 */
  id: number | null
  title: string
  /* 已经解析过的权重，一定是数字 */
  weight: number
  dueDate: string
  doneCriteria: string
}

/* 第 2 步手里这一份计划：库里原有的 + 本次新加的。
   两者混在一张表里，用 id 区分——null 是新的（提交时 POST），
   有值是库里那条（提交时 PUT / 不动）。 */
export interface DraftMilestone {
  tempId: number
  /* 同 DraftTask.id：null 表示还没落库 */
  id: number | null
  title: string
  dueDate: string
  doneCriteria: string
  tasks: DraftTask[]
}

/* 弹窗交出去的那份任务数据：tempId 和新记录的 id 都由容器补
   （见 Step2Plan 的 handleTaskSaved），弹窗自己不认识这两个号 */
export type NewTask = Omit<DraftTask, 'tempId' | 'id'>

/* 空表单。写成函数而不是导出一个常量对象：常量对象被两个地方拿到手时
   是同一份引用，一处改了另一处跟着变；函数每次都新建一个 */
export function createMilestoneForm(): MilestoneForm {
  return { title: '', dueDate: '', doneCriteria: '' }
}

/* 权重给默认值 1 而不是空串：绝大多数任务是等权的，
   每次都手填一遍是白费事，想改的人也看得见当前是几 */
export function createTaskForm(): TaskForm {
  return { title: '', weight: String(DEFAULT_TASK_WEIGHT), dueDate: '', doneCriteria: '' }
}

/* 把权重转成一个能存进库的数字。
   入参两种都接：第 2 步的输入框给的是字符串，手里已经拿着数字的地方
   （表格、后端回来的值）不用先自己拼成字符串再传进来。

   空着算默认值 1；填了但不是 0 或正数（写了字、写了 NaN、写了负数）
   返回 null，由调用方去显示提示。返回 null 而不是「悄悄按 1 算」：
   用户填了 -3 却存成 1，完成率的算法会给出一个他解释不了的结果 */
export function parseWeight(input: string | number): number | null {
  /* 先归一成字符串，再走下面那一条路。
     两种入参各写一段判断的话，「负数算不算错」这种规则就会有两个说法
     （数字那段原来就漏了负数这一条）。归一之后规则只有一份 */
  const text = String(input).trim()

  /* 判空放在转数字之前：Number('') 是 0，不拦住的话「没填」会被当成「权重 0」 */
  if (!text) return DEFAULT_TASK_WEIGHT

  const value = Number(text)
  if (!Number.isFinite(value) || value < 0) return null
  return value
}
