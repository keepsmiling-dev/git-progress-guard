<template>
  <!-- 「任务与里程碑」Tab 的完整内容：
       统计方块 → 里程碑卡片 → 任务卡片 → 底部说明 → 任务弹窗。

       两张卡片的表格都接了后端：里程碑走 GET /api/projects/:id/milestones，
       任务走 GET /api/projects/:id/tasks，任务的弹窗和行内按钮另外接
       POST /api/projects/:id/tasks、PUT /api/tasks/:id、DELETE /api/tasks/:id。
       顶部四个统计方块走 GET /api/projects/:id/stats -->
  <div class="tab-content">
    <!-- ---------- 一、四个统计方块 ---------- -->
    <!-- 和项目详情页 / Git 审查页共用 StatsCard：外观、内部分割和移动端那一档
         都在那个组件里。这一页比那两页多的只有高度——这里按容器高度的百分比走，
         见下面 style 里的 .stats -->
    <StatsCard class="stats" :items="stats" />

    <!-- ---------- 二、里程碑卡片 ---------- -->
    <section class="card">
      <header class="card-header">
        <h2 class="card-title">里程碑</h2>
        <!-- 这张卡没有标题栏按钮：新建入口在页头（PlanView 的「新建里程碑」，
             经 defineExpose 调进来），卡片里再放一个就是同一个动作两处入口 -->
      </header>

      <!-- 表头和数据行同在一个滚动容器里：表头 sticky 钉在顶部，
           数据行从它下面滑过。列宽由 .milestone-table 上的 --cols 提供，
           两者都读它，所以六列一定对得齐 -->
      <div class="card-body milestone-table">
        <!-- 删除失败的那句话，同任务卡片：行还在，表格该原样留着让人重试 -->
        <p v-if="msDeleteError" class="card-error" role="alert">{{ msDeleteError }}</p>

        <div class="table-scroll">
          <!-- 表头是滚动容器的第一个子元素，靠 position: sticky 钉住。
               它必须有不透明底色（见 style），否则下面的行滚动时会从字缝里透出来 -->
          <div class="table-header">
            <div>里程碑</div>
            <div>验收标准</div>
            <div>目标日期</div>
            <div>任务完成</div>
            <div>状态</div>
            <div>操作</div>
          </div>

          <!-- 和任务表同一套：表头一直留着，下面三种状态说的是「有没有行」 -->
          <p v-if="msLoading" class="table-msg">加载中...</p>
          <p v-else-if="msError" class="table-msg table-msg--error">{{ msError }}</p>
          <p v-else-if="milestones.length === 0" class="table-msg">还没有里程碑</p>

          <template v-else>
            <div v-for="milestone in milestones" :key="milestone.id" class="table-row">
              <div class="cell-name">{{ milestone.title }}</div>
              <!-- 两个选填字段后端存 NULL，读出来就是 null；
                   空串不会出现在这里——后端把空白一律存成 NULL -->
              <div>{{ milestone.done_criteria ?? '—' }}</div>
              <div>{{ milestone.due_date ?? '—' }}</div>
              <!-- 已完成任务的条数 / 有效任务总条数（milestoneTaskText） -->
              <div>{{ milestoneTaskText(milestone.id) }}</div>
              <div>
                <!-- 圆点和文字同色：文字继承 .status--* 的 color，
                     圆点取 currentColor，不会出现只改了一边的情况 -->
                <span class="status" :class="`status--${milestone.status}`">
                  <span class="status-dot"></span>
                  {{ statusLabel(milestone.status) }}
                </span>
              </div>
              <!-- 操作列，和任务表同一套按钮外观 -->
              <div class="row-actions">
                <button type="button" class="row-action" @click="openEditMilestoneForm(milestone)">
                  编辑
                </button>
                <button
                  type="button"
                  class="row-action row-action--danger"
                  @click="handleDeleteMilestone(milestone)"
                >
                  删除
                </button>
              </div>
            </div>
          </template>
        </div>
      </div>
    </section>

    <!-- ---------- 三、任务卡片 ---------- -->
    <section class="card">
      <header class="card-header">
        <h2 class="card-title">任务</h2>
      </header>

      <!-- 同上：--cols 在 .task-table 上定义，表头和行共用，七列对得齐 -->
      <div class="card-body task-table">
        <!-- 删除失败的那句话。贴在滚动区之上、不跟着滚：滚动区那三种状态
             （加载中 / 出错 / 空）说的是「有没有行」，这一句说的是
             「刚才那一下操作失败了」——行还在，表格该原样留着让人重试 -->
        <p v-if="deleteError" class="card-error" role="alert">{{ deleteError }}</p>

        <div class="table-scroll">
          <!-- 表头是滚动容器的第一个子元素，靠 position: sticky 钉住，
               不透明底色由 style 给 -->
          <div class="table-header">
            <div>任务</div>
            <div>里程碑</div>
            <div>负责人</div>
            <div>截止</div>
            <div>状态</div>
            <div>验收</div>
            <div>操作</div>
          </div>

          <!-- 加载中 / 出错 / 空数据占的是数据区，表头一直留着。
               表头跟着一隐一现的话，数据回来的那一下整张卡会跳一格；
               而且这三句话说的是「有没有行」，跟「有哪几列」无关 -->
          <p v-if="loading" class="table-msg">加载中...</p>
          <p v-else-if="error" class="table-msg table-msg--error">{{ error }}</p>
          <p v-else-if="tasks.length === 0" class="table-msg">还没有任务</p>

          <template v-else>
            <div v-for="task in tasks" :key="task.id" class="table-row">
              <div class="cell-name">{{ task.title }}</div>
              <!-- 拿 milestone_id 去里程碑列表里翻名字（见 milestoneTitle）。
                   里程碑还没加载完、任务本来就不关联、以及里程碑被删
                   （外键 ON DELETE SET NULL 把这一列置成 NULL）三种情况
                   都是破折号 -->
              <div>{{ milestoneTitle(task.milestone_id) }}</div>
              <!-- 负责人选填，没填时后端存 NULL，显示破折号 -->
              <div>{{ task.assignee ?? '—' }}</div>
              <!-- due_date 是 string | null，null 表示没定截止日期。
                   空串不会出现在这里——后端把空白一律存成 NULL -->
              <div>{{ task.due_date ?? '—' }}</div>
              <div>
                <span class="status" :class="`status--${task.status}`">
                  <span class="status-dot"></span>
                  {{ statusLabel(task.status) }}
                </span>
              </div>
              <!-- 验收标准是自由文本，不是「已确认 / 待确认」那种状态：
                   完成与否由用户确认（铁律 3），这里显示的是当初定的标准 -->
              <div>{{ task.done_criteria ?? '—' }}</div>
              <!-- 操作列。编辑复用上面那个弹窗（editingTaskId 有值就是编辑态），
                   删除先问一句再发 DELETE。
                   两个按钮之间 8px 由 .row-actions 的 gap 给 -->
              <div class="row-actions">
                <button type="button" class="row-action" @click="openEditForm(task)">编辑</button>
                <button
                  type="button"
                  class="row-action row-action--danger"
                  @click="handleDelete(task)"
                >
                  删除
                </button>
              </div>
            </div>
          </template>
        </div>
      </div>
    </section>

    <!-- ---------- 四、底部说明 ---------- -->
    <!-- 整页的免责说明，和 OverviewView 底部共用 NoteTip。
         内容对应 CLAUDE.md 铁律 3（完成只能由用户确认，AI 只能建议）。
         固定高度、不参与伸缩：它是注释不是内容，不能被两张卡片挤掉 -->
    <NoteTip class="note-tip--prose note-tip--fixed">
      任务完成状态由用户确认，AI 可以建议更新任务，但不会自动改变进度。
    </NoteTip>

    <!-- ---------- 五、任务弹窗（新建 / 编辑共用） ---------- -->
    <!-- 新建由页头（PlanView）的「新建任务」按钮打开，见 script 里的 defineExpose；
         编辑由表格每行的「编辑」按钮打开。两者是同一个弹窗，
         靠 script 里的 editingTaskId 区分（null 是新建）。
         外壳（遮罩、标题栏、底部按钮区、移动端底部弹出）都在 BaseDialog 里 -->
    <BaseDialog v-model="showForm" :title="isEditing ? '编辑任务' : '新建任务'">
      <!-- label 的 for 和控件的 id 一一对应，点文字就能聚焦到那个框。
           星号跟在文字后面、中间不留空格，间距交给 .field-required -->
      <div class="field">
        <label class="field-label" for="task-title">
          任务标题<span class="field-required">*</span>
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
             错误出现和消失都不会把下面的字段推来推去 -->
        <p class="field-error" role="alert">{{ errors.title }}</p>
      </div>

      <div class="field">
        <label class="field-label" for="task-status">状态</label>
        <!-- 用原生 select 而不是自己搭下拉：键盘上下选、读屏念选项、
             手机上的滚轮选择器都是浏览器白送的。
             选项来自 STATUS_OPTIONS，和表格里的中文映射是同一份数据 -->
        <select id="task-status" v-model="form.status" class="field-control">
          <option v-for="option in STATUS_OPTIONS" :key="option.value" :value="option.value">
            {{ option.label }}
          </option>
        </select>
      </div>

      <div class="field">
        <label class="field-label" for="task-milestone">里程碑</label>
        <!-- 选项的值绑定写成 :value="null" 而不是 value=""：
             表单里这一格是 number | null（见 script 的 TaskForm），
             静态的 value="" 经 v-model 交回来的是空字符串，
             类型上就不是 null，提交时还得再判一次空串。
             第一项当「不关联」用，所以没有单独的中文枚举映射 -->
        <select id="task-milestone" v-model="form.milestoneId" class="field-control">
          <option :value="null">不关联里程碑</option>
          <option v-for="milestone in milestones" :key="milestone.id" :value="milestone.id">
            {{ milestone.title }}
          </option>
        </select>
      </div>

      <div class="field">
        <label class="field-label" for="task-weight">权重</label>
        <!-- v-model 不带 .number：值留在字符串形态，提交时再转
             （原因见 script 里 form 的注释）。min="0" 管的是上下箭头
             和浏览器自带的校验气泡，这里没走表单校验 API，
             负数仍要自己拦 -->
        <input id="task-weight" v-model="form.weight" class="field-control" type="number" min="0" />
        <p class="field-error" role="alert">{{ errors.weight }}</p>
      </div>

      <div class="field">
        <label class="field-label" for="task-assignee">负责人</label>
        <input
          id="task-assignee"
          v-model="form.assignee"
          class="field-control"
          type="text"
          placeholder="请输入任务负责人"
        />
      </div>

      <div class="field">
        <label class="field-label" for="task-due">截止日期</label>
        <!-- 原生日期控件，值就是 'YYYY-MM-DD'，后端原样存进 due_date。
             铁律 9 的时区换算是展示层的事，这里只传日期字符串 -->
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

      <!-- 修改记录只在编辑态出现：新建的任务还没有历史。
           默认收起，用户点开才请求（见 script 里对 isAuditExpanded 的 watch），
           打开弹窗本身不发这条请求 -->
      <div v-if="isEditing" class="audit-panel">
        <VanCollapse v-model="taskAudit.active">
          <VanCollapseItem title="修改记录" name="audit">
            <p v-if="taskAudit.loading" class="audit-state">加载中...</p>
            <p v-else-if="taskAudit.error" class="audit-state audit-state--error">
              {{ taskAudit.error }}
            </p>
            <p v-else-if="taskAudit.logs.length === 0" class="audit-state">暂无修改记录</p>
            <ul v-else class="audit-list">
              <li v-for="log in taskAudit.logs" :key="log.id" class="audit-item">
                <span class="audit-time">{{ auditTimeText(log.created_at) }}</span>
                <span class="audit-operator">{{ log.operator }}</span>
                <span class="audit-change">{{ auditChangeText(log, 'task') }}</span>
              </li>
            </ul>
          </VanCollapseItem>
        </VanCollapse>
      </div>

      <template #footer>
        <!-- 左边的整体错误不加 v-if 之外的处理：它只在提交失败时出现，
             而那时用户正盯着这一行，所以它不占固定高度（同 AddProjectView
             的 .panel-hint）。上面那两处字段提示反过来，占位固定。
             这一格 flex: 1 占住左边，按钮出现在它右边、位置不跟着跳 -->
        <p v-if="submitError" class="submit-error" role="alert">{{ submitError }}</p>
        <button type="button" class="btn btn--ghost" @click="closeForm">取消</button>
        <button type="button" class="btn btn--primary" :disabled="submitting" @click="handleSubmit">
          {{ submitting ? '保存中...' : '保存' }}
        </button>
      </template>
    </BaseDialog>

    <!-- ---------- 六、里程碑弹窗（新建 / 编辑共用） ---------- -->
    <!-- 和上面任务弹窗分开写、不合并成一个通用表单：两边字段不同
         （里程碑有目标日期、没有权重），合并的结果是每个字段都带一句
         「如果不适用就隐藏」，比两份各自直接的表单更难读。
         外壳和任务弹窗一样来自 BaseDialog，两边只是字段不同。

         入口两个：页头（PlanView）的「新建里程碑」和每行的「编辑」，
         靠 editingMilestoneId 区分（null 是新建） -->
    <BaseDialog
      v-model="showMilestoneForm"
      :title="isEditingMilestone ? '编辑里程碑' : '新建里程碑'"
    >
      <div class="field">
        <label class="field-label" for="milestone-title">
          里程碑名称<span class="field-required">*</span>
        </label>
        <input
          id="milestone-title"
          ref="milestoneTitleInput"
          v-model="milestoneForm.title"
          class="field-control"
          type="text"
          placeholder="请输入里程碑名称"
        />
        <!-- 固定 16px 的提示位，同任务弹窗：错误出现和消失都不会
             把下面的字段推来推去 -->
        <p class="field-error" role="alert">{{ milestoneErrors.title }}</p>
      </div>

      <div class="field">
        <label class="field-label" for="milestone-status">状态</label>
        <!-- 选项来自 MILESTONE_STATUS_OPTIONS——只有后端白名单
             放行的那三档，见 script 里的注释 -->
        <select id="milestone-status" v-model="milestoneForm.status" class="field-control">
          <option
            v-for="option in MILESTONE_STATUS_OPTIONS"
            :key="option.value"
            :value="option.value"
          >
            {{ option.label }}
          </option>
        </select>
      </div>

      <div class="field">
        <label class="field-label" for="milestone-due">目标日期</label>
        <input
          id="milestone-due"
          v-model="milestoneForm.dueDate"
          class="field-control"
          type="date"
        />
      </div>

      <div class="field">
        <label class="field-label" for="milestone-criteria">验收标准</label>
        <textarea
          id="milestone-criteria"
          v-model="milestoneForm.doneCriteria"
          class="field-control field-control--tall"
          placeholder="选填"
        ></textarea>
      </div>

      <!-- 同任务弹窗：编辑态才有历史，点开折叠区才请求 -->
      <div v-if="isEditingMilestone" class="audit-panel">
        <VanCollapse v-model="milestoneAudit.active">
          <VanCollapseItem title="修改记录" name="audit">
            <p v-if="milestoneAudit.loading" class="audit-state">加载中...</p>
            <p v-else-if="milestoneAudit.error" class="audit-state audit-state--error">
              {{ milestoneAudit.error }}
            </p>
            <p v-else-if="milestoneAudit.logs.length === 0" class="audit-state">
              暂无修改记录
            </p>
            <ul v-else class="audit-list">
              <li v-for="log in milestoneAudit.logs" :key="log.id" class="audit-item">
                <span class="audit-time">{{ auditTimeText(log.created_at) }}</span>
                <span class="audit-operator">{{ log.operator }}</span>
                <span class="audit-change">{{ auditChangeText(log, 'milestone') }}</span>
              </li>
            </ul>
          </VanCollapseItem>
        </VanCollapse>
      </div>

      <template #footer>
        <p v-if="msSubmitError" class="submit-error" role="alert">{{ msSubmitError }}</p>
        <button type="button" class="btn btn--ghost" @click="closeMilestoneForm">取消</button>
        <button
          type="button"
          class="btn btn--primary"
          :disabled="msSubmitting"
          @click="handleMilestoneSubmit"
        >
          {{ msSubmitting ? '保存中...' : '保存' }}
        </button>
      </template>
    </BaseDialog>

    <!-- ---------- 七、删除确认（替代 window.confirm） ---------- -->
    <!-- 任务和里程碑共用这一个：同时只会有一个删除待确认，
         靠 script 里的 askConfirm 把两个删除入口收进同一条路 -->
    <ConfirmDialog
      v-if="confirmMessage"
      title="删除确认"
      :message="confirmMessage"
      @confirm="settleConfirm(true)"
      @cancel="settleConfirm(false)"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, reactive, ref, watch } from 'vue'
import { Collapse as VanCollapse, CollapseItem as VanCollapseItem } from 'vant'
import 'vant/es/collapse/style/index'
import 'vant/es/collapse-item/style/index'

import { getAuditLogs, type AuditEntityType, type AuditLog } from '@/api/auditLogs'
import { ApiError } from '@/api/error'
import {
  createTask,
  deleteTask,
  getTasks,
  updateTask,
  type CreateTaskInput,
  type Task,
} from '@/api/tasks'
import {
  createMilestone,
  deleteMilestone,
  getMilestones,
  updateMilestone,
  type CreateMilestoneInput,
  type Milestone,
} from '@/api/milestones'
import { getProjectStats, type ProjectStats } from '@/api/stats'
import { formatDateTimeIn, parseUtc } from '@/utils/datetime'
/* 统计方块的形状也跟着组件走：这一页拼出来的四个方块直接喂给 StatsCard，
   字段名只在那一个地方定义 */
import BaseDialog from '@/components/common/BaseDialog.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import NoteTip from '@/components/common/NoteTip.vue'
import StatsCard, { type StatsItem } from '@/components/StatsCard.vue'

/* ---------- 状态映射 ---------- */
/* 状态值用英文枚举、界面映射中文（CLAUDE.md 铁律 10）。
   键和 CSS 后缀 .status-- 用的是同一批字符串，不另起一套命名 */

/* 任务和里程碑共用这一份五档映射，和 CLAUDE.md 铁律 10 一致，
   也和后端两份白名单一致（tasks.ts 的 TASK_STATUSES、
   milestones.ts 的 MILESTONE_STATUSES）。

   里程碑的后端白名单目前只有三档（not_started / in_progress / done），
   所以「受阻」「已取消」这两个分支眼下碰不到。仍然合成一份而不拆成两套：
   两边是同一套状态词，拆开之后每加一档都要记得改两处，漏一处不报错，
   只是界面上少一个字；颜色由 .status--* 给，那两档的样式本来就有。

   写成有序数组而不是一张「status → 中文」的表，是因为它要供两个地方用：
   表格里把 status 翻成中文、新建任务弹窗里当状态下拉的选项。
   两处读同一份，就不会出现「下拉里少了一档」这种不报错的错。

   元素类型写死成 string，不让 TS 把 value 收窄成五个字面量：
   api/tasks.ts 和 api/milestones.ts 都把 status 声明成了 string，
   这里再假装收窄只会得到一个假的保证——真来了个没见过的值，
   类型说不存在、运行时照样渲染出空白 */
const STATUS_OPTIONS: { value: string; label: string }[] = [
  { value: 'not_started', label: '未开始' },
  { value: 'in_progress', label: '进行中' },
  { value: 'blocked', label: '受阻' },
  { value: 'done', label: '已完成' },
  { value: 'cancelled', label: '已取消' },
]

/* 里程碑状态下拉的选项：从上面那份五档里筛出后端白名单放行的三档
   （server/src/routes/milestones.ts 的 MILESTONE_STATUSES）。

   不整份复用：下拉里出现「受阻」「已取消」，用户选中后保存就是
   400 field=status。选项是界面给用户的承诺，不能给一个存不进去的值。

   中间写死这三档而不是把白名单也搬一份过来，是因为它本来就只服务于
   这一处的筛选；标签仍然取自 STATUS_OPTIONS，中文只有这一份来源 */
const MILESTONE_STATUSES: string[] = ['not_started', 'in_progress', 'done']

const MILESTONE_STATUS_OPTIONS = STATUS_OPTIONS.filter((option) =>
  MILESTONE_STATUSES.includes(option.value),
)

/* 认不出的状态原样显示，不落到「未开始」：
   那是个具体判断，拿它兜底等于替后端编了一个值。
   原样显示至少能让人一眼看出接口回来了个没见过的东西 */
function statusLabel(status: string): string {
  return STATUS_OPTIONS.find((option) => option.value === status)?.label ?? status
}

/* ---------- 三个请求的加载 ---------- */
/* 里程碑、任务、统计都挂在一个项目下，id 由 PlanView 从地址的
   /projects/:id 取出来，以 prop 传进来。这里不再读全局 store：
   同一页显示哪个项目只由路由决定，store 的同步早晚不影响请求。

   它和后端是同一个前提：项目不存在时这三个接口都回 404，页面显示
   「项目不存在」而不是「还没有任务」。这正是后端不回空数组的原因 */
const props = defineProps<{
  projectId: number
  /* 修改记录的时间按项目时区展示（铁律 9）。和 ChangeLogTab 一样，
     项目列表还没回来时是 undefined，退回浏览器本地时区 */
  timezone?: string
}>()
const projectId = computed(() => props.projectId)

/* ---------- 统计方块：GET /api/projects/:id/stats ---------- */

/* null 表示还没有数——加载中和请求失败都落在这里，两种情况下四个方块
   显示的都是「—」。不另设一个 loading 布尔量：这个 ref 有没有值说的是
   同一件事，多一个变量就多一处「一个说加载完了、另一个还是空的」的可能 */
const statsData = ref<ProjectStats | null>(null)

/* 四个方块的内容由上面那份数据现算，不再写死。

   写成 computed 而不是在请求回来时拼一个数组存进 ref：拼一遍等于把
   「哪个字段进哪个方块」这层对应关系搬进请求回调，而回调离 template 很远，
   下次改展示就得去另一个地方改 */
const stats = computed<StatsItem[]>(() => {
  const data = statsData.value

  /* 四个方块是一组（见 template 上的注释），没拿到数就整组回「—」：
     只让某一个方块空着的话，「已完成 —」和「已完成 0」长得几乎一样，
     分不出是没拿到数还是真的是 0。

     数值方块在这里各自拼成字符串：完成率要补 %，三个计数直接 String()。
     不用 toLocaleString 之类——这几个数不会大到需要千分位 */
  return [
    {
      label: '计划完成率',
      value: data ? `${data.completion_rate}%` : '—',
      sub: '按任务权重计算',
    },
    /* 「用户已验收」这个口径来自铁律 3：完成只能由用户确认，
       系统不能自己把任务标成完成。下面任务表的「验收」列
       （已确认 / 待确认）是同一件事在单条任务上的样子 */
    {
      label: '已完成',
      value: data ? String(data.done_count) : '—',
      sub: '用户已验收',
    },
    /* 原来那句「其中1项本周到期」是假数据编的，接上真接口就没有出处了：
       这个接口只回一个计数，不带到期信息。所以换成口径说明，
       不编一个界面上算不出来的数 */
    {
      label: '进行中',
      value: data ? String(data.in_progress_count) : '—',
      sub: '状态为进行中',
    },
    /* 没有未完成的里程碑时 next_milestone 是 null，显示「—」。
       data 还没到时走的是同一条：undefined ?? '—' 也是「—」，
       所以这里不用再套一层判空 */
    {
      label: '下一里程碑',
      value: data?.next_milestone ?? '—',
      sub: '最近的未完成里程碑',
      compact: true,
    },
  ]
})

/* 拉统计。写法和下面 loadTasks / loadMilestones 一致（出错那句话原样透出、
   loading 类状态在 finally 收尾），只有失败那截不同：那两张表会把后端
   那句话显示在卡片里，这里四个数值位显示「—」就是全部的表达，
   没有放文字的地方。

   所以失败必须留个痕，不能就这么咽掉：「项目不存在」和「后端没起来」
   在界面上长得一模一样，只有日志里能分开。

   三个地方调它：挂载时一次，以及下面两个列表每次拉成功之后各一次。
   后两处是这个组件最容易漏的东西——四个方块里的数没有一个是自己存的，
   全部是从任务表和里程碑表现算的（完成率和两个计数看任务，
   next_milestone 看里程碑），两张表刷新了统计不跟着刷，
   同一个页面上两组数就会互相打架 */
async function loadStats(): Promise<void> {
  try {
    statsData.value = await getProjectStats(projectId.value)
  } catch (err) {
    console.error('GET /api/projects/:projectId/stats failed:', err)
  }
}

/* ---------- 任务：GET /api/projects/:id/tasks ---------- */

const tasks = ref<Task[]>([])
/* 初值 true，不是 false：onMounted 里马上发请求，
   中间那一帧不该先闪一下「还没有任务」 */
const loading = ref(true)
const error = ref('')

/* 删除失败的那句话。和上面的 error 分开存：error 说的是「整张表没拿到」，
   渲染出来会顶掉表格；这句说的是「某一行上的操作失败了」，
   那一行还在，只能贴在表格外面（见 template 里的 .card-error） */
const deleteError = ref('')

/* 有一条删除还在路上。只用来挡住重复点击，不改界面状态：
   成功走的是刷新，失败由上面那句话交代 */
const deleting = ref(false)

/* 拉列表。挂载时用它，任务的新建 / 编辑 / 删除成功后也用它刷新——
   写成函数而不是把这段留在 onMounted 里，是因为后面那三处调用要有
   同样的出错和收尾处理，复制一份的话下次改加载逻辑就得记着改三处 */
async function loadTasks(): Promise<void> {
  loading.value = true
  try {
    tasks.value = await getTasks(projectId.value)
    /* 成功后清掉上次留下的那两句话：这个函数会被调用不止一次，
       上一次的失败不会自己消失，而列表已经换成新的了 */
    error.value = ''
    deleteError.value = ''

    /* 列表换新之后顺带把统计也刷一遍：完成率和两个计数都是从这张表
       现算的，改完任务只刷表不刷统计，同一个页面上两组数就会打架。

       用 void 不 await：统计不是这张表的一部分，等它只会让刷新多花
       一次往返；loadStats 自己把异常都吞了，也不会漏到这里被当成
       「列表加载失败」 */
    void loadStats()
  } catch (err) {
    /* 把后端那句话原样透出去（「项目不存在」「请求失败：HTTP 500」），
       不自己编一句「加载失败」——后端那句里带着排查方向，
       换成笼统文案就只剩「出错了」三个字。
       failure 不是 ApiError 的 field 那类场景：这里没有输入框可钉，
       整块数据都没拿到，只能整体显示 */
    error.value = err instanceof Error ? err.message : '加载任务失败'
  } finally {
    /* 放 finally 而不是 try 的末尾：失败时也得把 loading 收掉，
       否则「加载中...」和错误信息会一起挂在界面上。
       新建成功后的刷新走到这里时 loading 已经是 false
       （只在挂载前置过 true），所以刷新不会闪一下「加载中...」 */
    loading.value = false
  }
}

/* ---------- 里程碑：GET /api/projects/:id/milestones ---------- */

const milestones = ref<Milestone[]>([])
/* 初值同样给 true，理由同上面任务的 loading：挂载后马上发请求，
   中间那一帧不该先闪一下「还没有里程碑」 */
const msLoading = ref(true)

/* 和任务的 loading / error 各存一份，不是重复：两张卡各自加载、
   各自失败，共用一句话的话，里程碑挂了会把任务那张卡也顶掉 */
const msError = ref('')

/* 删除失败 / 有一条删除在路上。和任务那两个同名的变量分开存是同一笔账：
   这两处说的是不同卡上的事，合并就会串到另一张卡上去 */
const msDeleteError = ref('')
const msDeleting = ref(false)

/* 写法和 loadTasks 一致：出错时把后端那句话原样透出去
   （「项目不存在」「请求失败：HTTP 500」），不自己编一句笼统的。
   新建 / 编辑 / 删除成功后也调它刷新 */
async function loadMilestones(): Promise<void> {
  msLoading.value = true
  try {
    milestones.value = await getMilestones(projectId.value)
    /* 同上：这次拉成功了，上一次留下的那两句话就该消失 */
    msError.value = ''
    msDeleteError.value = ''

    /* 统计跟着刷一次，理由同 loadTasks。
       这张表影响的是 next_milestone：增删里程碑、把某一条改成已完成，
       都可能换掉「最近的那个未完成里程碑」（完成率和两个计数只看任务
       权重，跟这里无关）。同样用 void 不等它 */
    void loadStats()
  } catch (err) {
    /* 这里没有输入框可钉（不是 ApiError 的 field 那种场景）：
       整块数据都没拿到，只能整体显示 */
    msError.value = err instanceof Error ? err.message : '加载里程碑失败'
  } finally {
    msLoading.value = false
  }
}

/* 三个请求各发各的，不串成一条 await 链：互不依赖，
   串起来只会让后面那块多等前一块一次往返。
   各自在 finally 里收掉自己的 loading，所以谁先回来谁先出数据。

   这里仍然单独发一次统计，没有只靠两个列表成功后顺带刷：那两处的前提是
   它们自己成功，任务接口单独挂掉时，统计还是该有自己那份数可拿。
   代价是挂载时统计会多发一两次（两张表各自成功后也各调一次），
   换来的是四个请求互不依赖——本机 SQLite 上一次统计查询可以忽略，
   真要去掉重复，删掉这一行就行（但上面那个缺口会跟着回来） */
/* 当前项目变了就三个一起重取。immediate 同时顶替首屏加载 */
watch(
  projectId,
  () => {
    void loadStats()
    void loadTasks()
    void loadMilestones()
  },
  { immediate: true },
)

/* ---------- 任务表格的「里程碑」列 ---------- */
/* 任务只存 milestone_id，名字要从上面那份里程碑列表里翻。
   两种查不到的情况都回破折号：本来就没关联（NULL），
   以及里程碑已经被删了——外键 ON DELETE SET NULL 会把这一列置成 NULL，
   所以第二种其实也是 NULL，不用单独判。

   放在这里而不是离任务表格更近的地方：它要读的 milestones 在上面刚声明完，
   再往上就成一个「用了还没声明的变量」的写法了（虽然函数调用发生在渲染时，
   不会真的报错，读起来是另一回事） */
function milestoneTitle(id: number | null): string {
  if (id === null) return '—'
  const milestone = milestones.value.find((item) => item.id === id)
  return milestone ? milestone.title : '—'
}

/* ---------- 里程碑表格的「任务完成」列 ---------- */
/* 已完成任务的条数 / 有效任务总条数，按 milestone_id 归到各自里程碑下。
   一次遍历建好 Map，而不是每渲染一行就把任务数组筛一遍：行数 × 任务数
   的重复劳动没必要，而且这样「哪条任务算哪个里程碑」只定义了一次。

   取消的任务不进分母（铁律 4）：它不算工作量，留在分母里进度永远补不满。
   没关联里程碑的任务不属于任何一行，直接跳过。

   任务还在加载、或加载失败时整体返回 null，这一列显示破折号。失败时不在
   这里再报一次错——任务那张卡已经把原因写在页面上了 */
const milestoneTaskCounts = computed<Map<number, { done: number; total: number }> | null>(() => {
  if (loading.value || error.value) return null

  const counts = new Map<number, { done: number; total: number }>()
  for (const task of tasks.value) {
    if (task.milestone_id === null || task.status === 'cancelled') continue

    const entry = counts.get(task.milestone_id) ?? { done: 0, total: 0 }
    entry.total += 1
    if (task.status === 'done') entry.done += 1
    counts.set(task.milestone_id, entry)
  }
  return counts
})

/* 某一行的文字。「一条任务都没挂」是已知的事实，显示 0 / 0；
   Map 里查不到这个 id 就是这种情况（任务没加载完的那一种已经由 null 挡掉） */
function milestoneTaskText(milestoneId: number): string {
  const counts = milestoneTaskCounts.value
  if (counts === null) return '—'

  const entry = counts.get(milestoneId)
  return entry === undefined ? '0 / 0' : `${entry.done} / ${entry.total}`
}

/* ---------- 修改记录（编辑弹窗底部的折叠区） ---------- */
/* 后端全量记录（audit_logs），前端只在编辑弹窗里按需读取。
   两个弹窗各一份状态，理由和两张表各一份 loading 相同：
   互不干扰，任务弹窗的请求不会写到里程碑那一侧 */

interface AuditPanelState {
  /* Vant Collapse 的 v-model：只放一个 name="audit"，单个值或数组都可能，
     用 isAuditExpanded 统一判断 */
  active: string | number | Array<string | number>
  logs: AuditLog[]
  loading: boolean
  error: string
  /* 已经成功拿到过数据。收起再展开不重复请求；
     失败时为 false，重新展开可以重试 */
  loaded: boolean
  entityId: number | null
}

function createAuditPanel(): AuditPanelState {
  return { active: [], logs: [], loading: false, error: '', loaded: false, entityId: null }
}

const taskAudit = reactive<AuditPanelState>(createAuditPanel())
const milestoneAudit = reactive<AuditPanelState>(createAuditPanel())

function isAuditExpanded(state: AuditPanelState): boolean {
  const active = state.active
  return Array.isArray(active) ? active.includes('audit') : active === 'audit'
}

/* 打开弹窗时清空：换了一条任务 / 这次是新建，不能沿用上一条的记录。
   active 一起清成收起态，用户每次打开都要重新点开 */
function resetAuditPanel(state: AuditPanelState, entityId: number | null): void {
  state.active = []
  state.logs = []
  state.loading = false
  state.error = ''
  state.loaded = false
  state.entityId = entityId
}

async function loadAuditPanel(
  state: AuditPanelState,
  entityType: AuditEntityType,
): Promise<void> {
  const entityId = state.entityId
  if (entityId === null || state.loaded || state.loading) return

  state.loading = true
  state.error = ''
  try {
    const logs = await getAuditLogs(projectId.value, entityType, entityId)
    /* 请求途中弹窗可能已经关掉、又打开了另一条记录：
       entityId 变了就丢弃这次结果，不把上一条的历史写进新弹窗 */
    if (state.entityId !== entityId) return
    state.logs = logs
    state.loaded = true
  } catch (err) {
    if (state.entityId !== entityId) return
    state.error = err instanceof Error ? err.message : '加载修改记录失败'
  } finally {
    if (state.entityId === entityId) state.loading = false
  }
}

/* 只在「收起 → 展开」时请求。watch 观察的是解析后的布尔量，
   不直接观察 active：Vant 可能给字符串、数字或数组，比较形状容易漏 */
watch(
  () => isAuditExpanded(taskAudit),
  (expanded) => {
    if (expanded) void loadAuditPanel(taskAudit, 'task')
  },
)

watch(
  () => isAuditExpanded(milestoneAudit),
  (expanded) => {
    if (expanded) void loadAuditPanel(milestoneAudit, 'milestone')
  },
)

/* 字段名翻中文。title / due_date 在任务和里程碑上叫法不同：
   任务叫「标题」「截止日期」，里程碑叫「名称」「目标日期」 */
const AUDIT_FIELD_LABELS: Record<string, string> = {
  status: '状态',
  weight: '权重',
  done_criteria: '验收标准',
  assignee: '负责人',
  milestone_id: '里程碑',
}

function auditFieldLabel(field: string, entityType: AuditEntityType): string {
  if (field === 'title') return entityType === 'milestone' ? '名称' : '标题'
  if (field === 'due_date') return entityType === 'milestone' ? '目标日期' : '截止日期'
  return AUDIT_FIELD_LABELS[field] ?? field
}

/* 旧值 / 新值都是 TEXT，null 表示空。
   status 翻中文（和表格用同一份 statusLabel）；
   milestone_id 用当前里程碑列表翻名字，翻不到就显示 #id——
   里程碑可能已经被删了，不替它编一个名字 */
function auditValueText(log: AuditLog, value: string | null): string {
  if (value === null || value === '') return '空'
  if (log.field_changed === 'status') return statusLabel(value)
  if (log.field_changed === 'milestone_id') {
    const id = Number(value)
    const title = milestones.value.find((item) => item.id === id)?.title
    return title ?? `#${value}`
  }
  return value
}

function auditChangeText(log: AuditLog, entityType: AuditEntityType): string {
  const field = auditFieldLabel(log.field_changed, entityType)
  const before = auditValueText(log, log.old_value)
  const after = auditValueText(log, log.new_value)
  return `将【${field}】从“${before}”改为“${after}”`
}

/* 后端存 UTC，按项目时区显示到分钟（铁律 9）。
   格式不对时退回原字符串，不显示 Invalid Date */
function auditTimeText(createdAt: string): string {
  const date = parseUtc(createdAt)
  return date ? formatDateTimeIn(date, props.timezone) : createdAt
}

/* ---------- 任务弹窗（新建 / 编辑共用） ---------- */
/* 入口有两个：PlanView 页头的「新建任务」按钮（经下面的 defineExpose 调进来），
   和任务表格每行的「编辑」。两种用法共用这一个弹窗、一份表单、一次提交，
   靠 editingTaskId 区分——null 是新建，有值就是改那一条。
   弹窗留在这一侧，是因为它提交完要刷新的是旁边这张表：
   表单状态、提交、刷新都在同一个组件里，页头只拿一个 openForm */

const showForm = ref(false)

/* 正在编辑的任务 id，null 表示新建。
   它只在弹窗开着的那段时间有意义，所以由两个入口各自赋值，
   不在关闭时清——和下面的 form 一个道理：重置写在「打开」那一侧，
   无论上次怎么关的（取消、保存成功），下次打开都是干净的 */
const editingTaskId = ref<number | null>(null)

/* 弹窗标题和提交时走哪条分支都读它，不各自去比 editingTaskId !== null */
const isEditing = computed(() => editingTaskId.value !== null)

interface TaskForm {
  title: string
  status: string
  /* 关联的里程碑 id，null 表示不关联。选填字段用 null 而不是空串，
     和另外三个 string | null 的列（dueDate / doneCriteria / assignee）
     用空串不一样：那一列在库里本来就是字符串（空串存成 NULL 由后端转），
     这一列是 number | null，中间态只能落在 null 上 */
  milestoneId: number | null
  weight: string | number
  dueDate: string
  doneCriteria: string
  assignee: string
}

/* 表单初值。单独提出来是因为要在两个地方用：ref 的初始值和
   每次打开弹窗时的重置。写两份的话，改默认值一定会漏掉一处 */
const INITIAL_FORM: TaskForm = {
  title: '',
  status: 'not_started',
  milestoneId: null,
  weight: '1',
  dueDate: '',
  doneCriteria: '',
  assignee: '',
}

/* 展开一份再交给 ref（下面 openModal 里也要展开）：不展开的话，
   form 会和这个常量共用同一个对象，看着像换了一份，其实还是同一个引用。

   weight 为什么是 string | number：<input type="number"> 上的 v-model
   会自动往数字转（Vue 里是 castToNumber = 带 number 修饰符 || el.type === 'number'），
   所以填了数字交回来的是 number；清空时那个转换对空串原样放行（parseFloat
   返回 NaN），交回来的是 ''。两种都得写进类型里——只写 string 的话，
   下面两个函数里那次 String() 看着就像多余的，谁删掉谁踩坑 */
const form = ref<TaskForm>({ ...INITIAL_FORM })

/* 字段级提示，空串表示通过。
   只给可能出错的两个字段留位置：状态是选出来的、日期有原生控件管格式、
   验收标准选填，都不会因为用户输入而空着 */
interface FormErrors {
  title: string
  weight: string
}

const errors = ref<FormErrors>({ title: '', weight: '' })

/* 提交中 / 提交失败。和上面的 errors 分开存，因为来源不同：
   errors 是前端自己判的，submitError 是后端告诉我们的。
   混在一起的话，重算校验时会把后端那句话一起清掉 */
const submitting = ref(false)
const submitError = ref('')

/* 弹窗打开后焦点落在标题上。它是唯一必填的字段，
   让人再点一下输入框没有道理 */
const titleInput = ref<HTMLInputElement | null>(null)

/* 权重那一格交回来的可能是字符串也可能是数字（见 form 的注释），
   先统一成字符串再判。数字直接用它，空串或填不成数字时给 undefined——
   把 weight 这个字段整个省掉，后端会补默认值 1。

   绝不能拿 0 兜底：0 在后端是合法权重，会被原样存下来，
   那条任务从此不贡献完成率（铁律 4 按权重算），而界面上看不出异常 */
function parseWeight(input: string | number): number | undefined {
  const raw = String(input).trim()
  if (raw === '') {
    return undefined
  }
  const value = Number(raw)
  return Number.isFinite(value) ? value : undefined
}

/* 权重那一格的具体判断。和 parseWeight 分开写不是重复：
   这个回答「能不能提交」，那个回答「提交什么值」。
   合成一个的话，负数会走 parseWeight 的 undefined 那条路，
   变成静默按默认权重 1 存进去，用户以为自己填了 -5 */
function weightError(input: string | number): string {
  const raw = String(input).trim()
  if (raw === '') {
    return ''
  }
  const value = Number(raw)
  return Number.isFinite(value) && value >= 0 ? '' : '权重必须是不小于 0 的数字'
}

function validate(): FormErrors {
  return {
    /* 带 trim：只有空格的标题不算填了。不 trim 的话 '   ' 能过校验，
       存进去就是个没有名字的任务（后端也会把 title trim 一次） */
    title: form.value.title.trim() ? '' : '任务标题必填',
    /* 负数拦在前端，是因为后端只校验 weight 是不是数字，-5 能存进去，
       而完成率按权重算（铁律 4），负权重会让分子莫名其妙地变小。
       这里只是把最常见的那条路堵上，正经的防线该在后端 */
    weight: weightError(form.value.weight),
  }
}

/* 把这份初值装进表单、把弹窗打开。
   新建和编辑的差别只有「装哪一份值」，其余（清错误、显示、聚焦）一模一样，
   所以收成这一个函数——复制两份的话，下次再加一个字段级提示就会漏掉一处 */
function openModal(values: TaskForm): void {
  /* 打开时重置，不是关闭时重置：无论上次怎么关的（取消、保存成功），
     下次打开都是干净的初值。写在关闭那一侧的话，「保存成功」那条路
     很容易漏掉一次重置 */
  form.value = values
  errors.value = { title: '', weight: '' }
  submitError.value = ''
  showForm.value = true
  /* 这一刻输入框还没进 DOM（v-if 要等这次更新渲染完），
     所以用 nextTick 等一等再聚焦 */
  void nextTick(() => titleInput.value?.focus())
}

/* 新建。入口是 PlanView 页头那个按钮 */
function openForm(): void {
  editingTaskId.value = null
  resetAuditPanel(taskAudit, null)
  openModal({ ...INITIAL_FORM })
}

/* 编辑。把任务行交回来的那条任务摊成表单初值。
   两种名字在这里一次转完（Task 是响应体的 snake_case，TaskForm 是表单的），
   别处不用再记两套：weight 是 number，v-model 认得；
   两个 string | null 的列在表单里用空串表示「没填」 */
function openEditForm(task: Task): void {
  editingTaskId.value = task.id
  resetAuditPanel(taskAudit, task.id)
  openModal({
    title: task.title,
    status: task.status,
    /* 这一列读回来就是 number | null，和表单里的类型一致，
       不像另外两个 string | null 的列那样要 ?? '' 转一次 */
    milestoneId: task.milestone_id,
    weight: task.weight,
    dueDate: task.due_date ?? '',
    doneCriteria: task.done_criteria ?? '',
    assignee: task.assignee ?? '',
  })
}

function closeForm(): void {
  showForm.value = false
}

async function handleSubmit(): Promise<void> {
  /* 每次点击整体重算一次校验：用户把标题补上时，上一次那几条提示
     会一起更新；上一次的提交错误也一并清掉——它对应的那次提交
     已经被这次取代了 */
  errors.value = validate()
  submitError.value = ''

  if (errors.value.title || errors.value.weight) {
    return
  }

  /* 留空表示「用默认权重」（铁律 4：无权重默认 1）。
     新建时整个省略 weight、由后端补 1；编辑时不能省——PUT 只改传进来的
     字段，省掉 weight 就是保持原值，用户清空这一格再保存会什么都没发生。
     所以编辑时留空显式传 1，两条路最终存下来的都是 1 */
  const weight = parseWeight(form.value.weight)

  const payload: CreateTaskInput = {
    title: form.value.title.trim(),
    status: form.value.status,
    /* 选中的里程碑 id，null 就是「不关联」。
       这里必须显式传 null，不能像 weight 那样省略：
       新建时省略和传 null 结果一样（后端都存 NULL），
       编辑时不一样——PUT 只改传进来的字段，省掉就是保持原值，
       用户把下拉拨回「不关联」再保存会什么都没发生。
       null 能过 JSON.stringify（undefined 会被丢掉），后端
       resolveMilestone 收到 null 存成 NULL */
    milestoneId: form.value.milestoneId,
    weight: isEditing.value && weight === undefined ? 1 : weight,
    /* 空日期、空验收标准传空串，不传 undefined。
       新建时两种写法结果一样（后端把空串和缺字段都存成 NULL），
       编辑时不一样：PUT 只改传进来的字段，省掉的字段保持原值——
       传 undefined 的话，用户把日期清空再保存会什么都没发生。
       空串走的是后端的 toNullableText，存成 NULL，清空才是真的清空 */
    dueDate: form.value.dueDate,
    doneCriteria: form.value.doneCriteria.trim(),
    /* 空串显式传出去，后端存 NULL；编辑时省略这个字段会保留原值，
       用户清空负责人再保存就什么都没发生（同 dueDate / doneCriteria） */
    assignee: form.value.assignee.trim(),
  }

  /* 先取出来存着：下面出错时要靠它决定兜底文案，
     而它之后会被下一次打开弹窗改写。null 是新建，有值是改那一条 */
  const editingId = editingTaskId.value
  const failureText = editingId === null ? '创建任务失败' : '更新任务失败'

  submitting.value = true
  try {
    if (editingId === null) {
      await createTask(projectId.value, payload)
    } else {
      await updateTask(editingId, payload)
    }
  } catch (err) {
    submitting.value = false
    /* 后端 400 带 field，指名是哪个字段的问题（server/src/routes/tasks.ts
       和 client/src/api/error.ts）。title 那条钉到输入框下面，
       和必填校验的提示落在同一个位置；其余（服务没起、500）
       改哪个框都没用，留在弹窗底部那一行。

       认字段名而不是认中文文案：字段名是接口约定，
       文案改一个字，认文案的写法就静默失效了 */
    if (err instanceof ApiError && err.field === 'title') {
      errors.value.title = err.message
    } else {
      /* 兜底那句是给「抛出来的不是 Error」准备的（比如 fetch 抛了个
         普通对象）：直接取 .message 会渲染出 undefined 给用户看 */
      submitError.value = err instanceof Error ? err.message : failureText
    }
    return
  }

  /* 成功：先解锁、关窗，再去刷新列表。
     解锁放在刷新前面——刷新要等一次接口往返，这期间按钮不该还停在
     「保存中...」的禁用态（用户可能已经把弹窗又打开了想再建一条） */
  submitting.value = false
  closeForm()
  await loadTasks()
}

/* ---------- 删除确认框 ---------- */
/* 原来两处删除都用 window.confirm。换成 ConfirmDialog 是为了和其余弹窗
   一套外观——原生框在手机上长得像系统弹窗，和页面不是一回事。

   两个删除入口共用一个框：同时只会有一条删除在等答案，所以这里只用
   一份状态。存的是要问的那句话，空串表示没有待确认的删除；
   resolve 留着，等用户点完按钮把答案交回给还在 await 的调用方 */
const confirmMessage = ref('')
let confirmResolve: ((ok: boolean) => void) | null = null

function askConfirm(message: string): Promise<boolean> {
  confirmMessage.value = message
  return new Promise((resolve) => {
    confirmResolve = resolve
  })
}

function settleConfirm(ok: boolean): void {
  /* 先收框再交答案：调用方拿到 true 之后马上发请求，
     框不该还挂在屏幕上 */
  confirmMessage.value = ''
  const resolve = confirmResolve
  confirmResolve = null
  resolve?.(ok)
}

/* ---------- 删除任务 ---------- */
/* 表格里每行一个「删除」。发请求前先问一句：删掉就是删掉了，没有回收站 */

async function handleDelete(task: Task): Promise<void> {
  /* 挡住重复点击，放在确认之前：不然第二次点击还会弹一个确认框，
     点了「确定」却没反应。确认框开着时也不受理另一个删除——
     一次只有一个 resolve 位，第二个请求会把第一个顶掉，
     前一个 promise 就永远等不到了 */
  if (deleting.value || confirmMessage.value) {
    return
  }

  if (!(await askConfirm(`确定删除任务「${task.title}」吗？`))) {
    return
  }

  deleting.value = true
  /* 上一次删除留下的那句话，这次点了确定就该消失 */
  deleteError.value = ''
  try {
    await deleteTask(task.id)
  } catch (err) {
    /* 和加载失败那句分开显示：这里只是某一行没删掉，表格还在，
       不能把整张表换成一句话。后端那句原样透出去（如 404「任务不存在」） */
    deleteError.value = err instanceof Error ? err.message : '删除任务失败'
    return
  } finally {
    deleting.value = false
  }

  /* 成功才刷新：失败时列表本来就没变，不必再拉一次 */
  await loadTasks()
}

/* ---------- 里程碑弹窗（新建 / 编辑共用） ---------- */
/* 和上面任务那套同构：一个弹窗、一份表单、一次提交，
   靠 editingMilestoneId 区分新建还是编辑。
   里程碑的新建入口在卡片自己的标题栏里，不像任务是页面顶栏，
   所以不需要 defineExpose 往外透 */

const showMilestoneForm = ref(false)

/* 正在编辑的里程碑 id，null 表示新建。理由同 editingTaskId：
   只在弹窗开着的那段时间有意义，重置写在「打开」那一侧 */
const editingMilestoneId = ref<number | null>(null)

const isEditingMilestone = computed(() => editingMilestoneId.value !== null)

interface MilestoneForm {
  title: string
  status: string
  /* 日期和验收标准在表单里用空串表示「没填」，提交时原样传，
     后端把空串存成 NULL（同任务表单的 dueDate / doneCriteria）。
     从接口读回来的是 null，进表单时用 ?? '' 转一次 */
  dueDate: string
  doneCriteria: string
}

const INITIAL_MILESTONE_FORM: MilestoneForm = {
  title: '',
  status: 'not_started',
  dueDate: '',
  doneCriteria: '',
}

/* 展开一份再交给 ref，理由同任务表单：不展开就会和这个常量共用同一个对象 */
const milestoneForm = ref<MilestoneForm>({ ...INITIAL_MILESTONE_FORM })

/* 字段级提示，只有名称可能空。状态是选出来的（选项就是后端白名单那三档）、
   日期有原生控件管格式、验收标准选填，都不会因为用户输入而空着 */
const milestoneErrors = ref({ title: '' })

/* 提交中 / 提交失败，分开存，理由同任务弹窗 */
const msSubmitting = ref(false)
const msSubmitError = ref('')

const milestoneTitleInput = ref<HTMLInputElement | null>(null)

function openMilestoneModal(values: MilestoneForm): void {
  /* 打开时重置，不是关闭时重置，理由同 openModal */
  milestoneForm.value = values
  milestoneErrors.value = { title: '' }
  msSubmitError.value = ''
  showMilestoneForm.value = true
  void nextTick(() => milestoneTitleInput.value?.focus())
}

/* 新建。入口是页头 PlanView 那个「新建里程碑」按钮，
   经下面的 defineExpose 调进来——和任务那边 openForm 走的是同一条线 */
function openMilestoneForm(): void {
  editingMilestoneId.value = null
  resetAuditPanel(milestoneAudit, null)
  openMilestoneModal({ ...INITIAL_MILESTONE_FORM })
}

/* 编辑。两个 string | null 的列在表单里用空串表示「没填」 */
function openEditMilestoneForm(milestone: Milestone): void {
  editingMilestoneId.value = milestone.id
  resetAuditPanel(milestoneAudit, milestone.id)
  openMilestoneModal({
    title: milestone.title,
    status: milestone.status,
    dueDate: milestone.due_date ?? '',
    doneCriteria: milestone.done_criteria ?? '',
  })
}

function closeMilestoneForm(): void {
  showMilestoneForm.value = false
}

async function handleMilestoneSubmit(): Promise<void> {
  /* 名称必填；带 trim，只有空格不算填了（后端也会再 trim 一次） */
  milestoneErrors.value = {
    title: milestoneForm.value.title.trim() ? '' : '里程碑名称必填',
  }
  msSubmitError.value = ''

  if (milestoneErrors.value.title) {
    return
  }

  /* 四个字段全部显式传，不留 undefined：PUT 只改传进来的字段，
     省掉的字段保持原值——用户把目标日期清空再保存就会什么都没发生。
     空串走的是后端的 toNullableText，存成 NULL，清空才是真的清空。
     新建时两种写法结果一样，所以这个 payload 两边通用 */
  const payload: CreateMilestoneInput = {
    title: milestoneForm.value.title.trim(),
    status: milestoneForm.value.status,
    dueDate: milestoneForm.value.dueDate,
    doneCriteria: milestoneForm.value.doneCriteria.trim(),
  }

  const editingId = editingMilestoneId.value
  const failureText = editingId === null ? '创建里程碑失败' : '更新里程碑失败'

  msSubmitting.value = true
  try {
    if (editingId === null) {
      await createMilestone(projectId.value, payload)
    } else {
      await updateMilestone(editingId, payload)
    }
  } catch (err) {
    msSubmitting.value = false
    /* 后端 400 带 field，指名是哪个字段的问题。title 那条钉到输入框下面，
       其余（服务没起、500）留在弹窗底部那一行。
       状态那条理论上到不了这里——下拉的选项就是白名单那三档 */
    if (err instanceof ApiError && err.field === 'title') {
      milestoneErrors.value.title = err.message
    } else {
      msSubmitError.value = err instanceof Error ? err.message : failureText
    }
    return
  }

  /* 成功：先解锁、关窗，再刷新列表。顺序理由同任务弹窗 */
  msSubmitting.value = false
  closeMilestoneForm()
  await loadMilestones()
}

/* ---------- 删除里程碑 ---------- */
/* 和删除任务同一套：先挡重复点击，再问一句，最后按 changes 判断成败。
   删除会把它下面任务的 milestone_id 置 NULL（后端外键 ON DELETE SET NULL），
   任务本身留下——所以这里只刷新里程碑列表，不用动任务那张表。
   统计不用另外调：删掉的可能正是 next_milestone 那一条，
   由 loadMilestones 成功后顺带刷掉 */

async function handleDeleteMilestone(milestone: Milestone): Promise<void> {
  /* 两个条件同 handleDelete：一份确认状态，两处删除不能同时排队 */
  if (msDeleting.value || confirmMessage.value) {
    return
  }

  if (!(await askConfirm(`确定删除里程碑「${milestone.title}」吗？`))) {
    return
  }

  msDeleting.value = true
  msDeleteError.value = ''
  try {
    await deleteMilestone(milestone.id)
  } catch (err) {
    /* 和加载失败那句分开显示：这里只是某一行没删掉，表格还在 */
    msDeleteError.value = err instanceof Error ? err.message : '删除里程碑失败'
    return
  } finally {
    msDeleting.value = false
  }

  /* 成功才刷新：失败时列表本来就没变 */
  await loadMilestones()
}

/* 只暴露这两个方法：表单状态、提交、刷新列表都是这一侧的事，
   外面需要的只是两个「打开」的入口（页头的「新建任务」「新建里程碑」） */
defineExpose({ openForm, openMilestoneForm })
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

.tab-content {
  display: flex;
  flex-direction: column;
  gap: 16px;
  height: 100%;
  /* 不能省：不加的话自动最小高度等于内容高度，内容一多就把外层顶高，
     固定高度当场失效 */
  min-height: 0;
}

/* ---------- 二、三、卡片 ---------- */
.card {
  display: flex;
  flex-direction: column;
  height: 35%;
  min-height: 160px;
  max-height: 260px;
  overflow: hidden;
  font-size: 13px;
  color: $color-text-secondary;
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;
}

/* 48px 含底部那条 1px 分割线（全局 box-sizing: border-box）。
   flex: 0 0 auto 就是 flex-shrink: 0：卡片被压矮时标题栏不许跟着缩，
   缩下去的只能是下面的表格区——标题和「编辑」按钮被压扁会很难看 */
.card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex: 0 0 auto;
  height: 48px;
  padding: 0 16px;
  border-bottom: 1px solid $color-border;
}

.card-title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: $color-text-primary;
}

/* 标题栏右侧的动作（现在只有任务卡片的「权重设置」）：只有文字和指针，
   没有按钮外观。不复用 .btn——那是页面级按钮，带高度、边框和圆角 */
.card-action {
  padding: 0;
  font-size: 13px;
  font-weight: 600;
  /* button 默认用系统 UI 字体，中文会跟页面其他文字不一致 */
  font-family: inherit;
  color: $color-primary;
  background: transparent;
  border: none;
  cursor: pointer;
}

/* ---------- 卡片内容区：sticky 表头 + 可滚数据 ---------- */
/* 表头和数据行在同一个滚动容器里（见 template）：表头 sticky 钉住，
   行从它下面滑过去。
   不把表头放在滚动容器外面，是因为那样两者宽度不同——有滚动条时
   容器的内容宽度要减掉滚动条那十几像素，外面的表头却是整卡宽度，
   灰色底和列头会比数据行多出那一条，看着就是没对齐 */
.card-body {
  display: flex;
  flex-direction: column;
  flex: 1;
  /* 同 .card：不加的话自动最小高度等于内容高度，滚动区撑不出来 */
  min-height: 0;
  /* 兜住下面 .table-scroll 可能溢出的边缘（圆角由最外层 .card 负责） */
  overflow: hidden;

  /* 表头高度，两张表一样高，所以挂在这一层而不像 --cols 那样挂在各自的
     表根上。有两处读它：.table-header 定自己的高、
     .table-msg 算自己该占多高（滚动区高度减掉表头）——
     写死成两个 27px 的话，改一个忘一个，提示语就会多出或少掉一行 */
  --th-height: 27px;
}

/* 表格上方那条错误（现在只有「删除失败」用它）。
   flex: 0 0 auto：它不参与伸缩，高度就是自己那一行——
   空间紧张时该被压的是下面的数据区，不是这句话 */
.card-error {
  flex: 0 0 auto;
  /* p 默认有上下 margin，会把这一条撑得比一行高 */
  margin: 0;
  padding: 6px 16px;
  font-size: 12px;
  color: $color-danger;
}

/* 列宽用 CSS 自定义属性挂在表根（.card-body）上，表头和数据行都读同一个
   --cols。自定义属性会被继承，所以 .table-scroll 里的行也读得到——
   「表头和数据行共用一套列宽」这件事因此只有这一个来源。
   换成 SCSS 变量也行，用自定义属性是为了将来列宽能由 JS 按配置改 */
.milestone-table {
  /* 最后一列和 .task-table 一样是 auto 不是 fr：那两枚文字按钮
     有自己的最小宽度，交给 fr 去分的话窄桌面下会被分得更窄，
     而上面 > * 里的 overflow: hidden 会裁掉半个字 */
  --cols: 1.2fr 2fr 1fr 1fr 0.9fr 1fr;
}

.task-table {
  /* 最后一列是 auto 不是 fr：那两枚文字按钮有自己的最小宽度（约 76px，
     含右内边距），交给 fr 去分的话，窄桌面下会被分得比这更窄，
     而上面 > * 里的 overflow: hidden 会直接裁掉它们——按钮是文字，
     裁了不会显示省略号，只会少半个字。auto 让这一列按内容走
     （按钮写了 flex: 0 0 auto，不收缩），被压的是别的列，它们有省略号兜底 */
  --cols: 1.2fr 1.2fr 0.8fr 1fr 0.9fr 0.9fr 1fr;
}

/* 表头和数据行的排布规则完全一致，只有列宽来源不同，所以共用这一组 */
.table-header,
.table-row {
  display: grid;
  grid-template-columns: var(--cols);
  align-items: center;
  column-gap: 12px;

  /* 每个单元格单行 + 省略号。行高写死 64px，一旦某个格子折行，
     内容就会溢出到下一行去。验收标准那列将来可能很长 */
  > * {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* 表格左右各内缩 16px，和标题栏里的标题左边缘对齐。
     内边距挂在首尾单元格上、不挂 .table-scroll：挂外层会把表头灰底和
     行分割线一起内缩，而这两条要横贯滚动区的整个宽度 */
  > :first-child {
    padding-left: 16px;
  }

  > :last-child {
    padding-right: 16px;
  }
}

/* 表头行：浅灰底、底部一条分割线，sticky 钉在滚动区顶部。
   灰底必须是不透明的：行从它下面滑过，半透明的话会从字缝里透出来。
   z-index 只跟数据行比高低，1 就够——行都在默认层 */
.table-header {
  position: sticky;
  top: 0;
  z-index: 1;
  height: var(--th-height);
  font-size: 12px;
  font-weight: 600;
  color: $color-text-secondary;
  background: $color-bg-th;
  border-bottom: 1px solid $color-border;
  padding: 4px 0;
}

/* 滚动区：吃掉 .card-body 里错误提示之外的高度，装表头和数据行两部分，
   行放不下时自己滚。
   卡片高度是算出来的定值（.card 不随内容撑高），所以这里分到的是
   确定高度，overflow-y: auto 才有东西可滚。

   用普通块容器而不是 flex 列，是为了让行高是硬的：
   flex 项默认 flex-shrink: 1，空间不够时会被压矮到文字高度，
   那两行就变形了——要的是「行不变形，改由这一层出现滚动条」。
   表头是唯一不受这条约束的子元素，它由自己的 sticky 定位 */
.table-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}

/* 数据区的三种非数据状态：加载中 / 出错 / 空。
   撑满「表头以下」那块地方并居中，让「这里本该有内容但没有」这件事
   落在本该有内容的位置，而不是紧贴着表头下方。
   100% 有参照：.table-scroll 的高度由上面那条 flex: 1 定下来。
   减掉 --th-height 是因为表头现在也在滚动区里，不减的话这一块会连
   表头那 27px 一起占满，把滚动区顶出一条多余的滚动条 */
.table-msg {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: calc(100% - var(--th-height));
  /* p 默认有上下 margin，会把这一块顶出容器外，多出一截可滚的空白 */
  margin: 0;
  padding: 16px;
  font-size: 13px;
  color: $color-text-secondary;
}

/* 出错单独上色：另外两种是「正常，但确实没有数据」，
   这个是「没拿到数据」。不加颜色的话，服务没起和多建了几个空项目
   在界面上长得一模一样 */
.table-msg--error {
  color: $color-danger;
}

/* 数据行：中间几列（验收标准、目标日期、任务完成 / 里程碑、负责人、
   截止、验收）共用行上的次色，只有「名称」列（.cell-name）
   和「状态」列自带颜色 */
.table-row {
  // height: 35px;
  font-size: 13px;
  color: $color-text-secondary;
  border-bottom: 1px solid $color-border;
  padding: 11px 0;

  /* 最后一行不画底边线：它下面紧挨着卡片下边框，再画一条会叠成双线 */
  &:last-child {
    border-bottom: none;
  }
}

/* 里程碑名 / 任务名：主色加粗 */
.cell-name {
  font-weight: 600;
  color: $color-text-primary;
}

/* 圆点 + 文字标签，几何和 OverviewView 的 .status 一致 */
.status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.status-dot {
  flex: 0 0 auto;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  /* 跟随 .status--* 设的文字色 */
  background: currentColor;
}

.status--done {
  color: $color-success;
}

.status--in_progress {
  color: $color-primary;
}

/* 未开始用次色，不用主色：它和另外两档不是「好 / 坏」的关系，
   只是还没轮到 */
.status--not_started {
  color: $color-text-secondary;
}

/* 受阻：唯一一个「出问题了」的状态，唯一用警示色的一个 */
.status--blocked {
  color: $color-danger;
}

/* 已取消和未开始同为灰：都不是「好 / 坏」，只是这件事不做了 / 还没轮到。
   两条分开写、不合成一个选择器——将来要给取消加个删除线之类的区分，
   改一条不会牵动另一条 */
.status--cancelled {
  color: $color-text-secondary;
}

/* ---------- 表格行里的操作按钮（里程碑和任务共用） ---------- */
/* 和标题栏那个 .card-action 是一套外观（无边框、无底色、只有文字颜色），
   但没有合成一个类：那个是每张卡一个动作、字重 600，这个是每行一组；
   合起来就得给两边起一个都不贴切的名字，还得回头改两处已有的按钮 */
.row-actions {
  display: flex;
  /* 需求给的两个按钮之间的间距 */
  gap: 8px;
}

.row-action {
  /* 不许被压：flex 项默认可收缩，挤到一定程度会变成两个半截的词。
     不收缩之后这一列就有了最小宽度，见上面 .task-table 的 --cols */
  flex: 0 0 auto;
  padding: 0;
  font-size: 13px;
  /* button 默认用系统 UI 字体，中文会跟页面其他文字不一致 */
  font-family: inherit;
  color: $color-primary;
  background: transparent;
  border: none;
  cursor: pointer;

  /* 删除用警示色：这一列里唯一一个不可逆的操作 */
  &--danger {
    color: $color-danger;
  }
}

/* ---------- 四、底部说明 ---------- */
/* 外观由 NoteTip 接管（见 components/common/NoteTip.vue）。
   模板上用 --prose（长段落字号 / 行距）和 --fixed（这一行是注释，
   处在定高 flex 列里不该被压扁）两个修饰类挑出和总览页一致的那一档 */

/* ---------- 五、弹窗里的表单控件 ---------- */
/* 字段从上往下排：标签 → 控件 → 提示。间距 4px 和 6px 的取值沿用
   AddProjectView 的 .field / .panel-body，两处表单看着是一套东西。
   scoped 样式不能跨文件复用，这是第二份，PlanView 里已经记过同一笔账 */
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

/* 必填星号 */
.field-required {
  margin-left: 2px;
  color: $color-danger;
}

/* 输入框、下拉、多行文本共用一套外观，只靠 type 区分行为。
   font-family: inherit 不能省：这几个元素默认用系统 UI 字体，
   中文会和页面其他文字对不上。width: 100% 是给 textarea 兜底的——
   它默认按 cols 属性定宽，不跟着容器走 */
.field-control {
  width: 100%;
  height: 36px;
  padding: 0 10px;
  font-size: 13px;
  font-family: inherit;
  color: $color-text-primary;
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;
  outline: none;

  /* 聚焦时换主色边框，这是全站唯一一处焦点样式（M1 之前没有可聚焦的表单） */
  &:focus {
    border-color: $color-primary;
  }

  /* 多行文本：高度自己定，上下留出内边距 */
  &--tall {
    height: 72px;
    padding: 8px 10px;
    line-height: 1.5;
    resize: vertical;
  }
}

/* 字段提示。固定 16px 高，没内容时是空的但位置一直留着——
   提示出现和消失都不会推动下面的字段（和 AddProjectView 同一个做法） */
.field-error {
  height: 16px;
  margin: 0;
  font-size: 12px;
  line-height: 16px;
  color: $color-danger;
}

/* ---------- 修改记录折叠区 ---------- */
/* Vant Collapse 自带 cell 的外观（灰底、上下 hairline、右侧箭头）。
   这里只保留标题和箭头，把内边距和字号收成和弹窗其他字段一致；
   这些 class 在 Vant 组件内部，scoped 选择器够不到，必须 :deep */
.audit-panel {
  margin-top: 4px;
  border-top: 1px solid $color-border;
}

.audit-panel :deep(.van-collapse::after),
.audit-panel :deep(.van-cell::after) {
  display: none;
}

.audit-panel :deep(.van-collapse-item__title) {
  padding: 12px 0;
  font-size: 13px;
  color: $color-text-primary;
}

.audit-panel :deep(.van-collapse-item__content) {
  padding: 0 0 4px;
}

.audit-state {
  margin: 0;
  padding: 8px 0;
  font-size: 12px;
  color: $color-text-secondary;
}

.audit-state--error {
  color: $color-danger;
}

.audit-list {
  margin: 0;
  padding: 0;
  list-style: none;
}

/* 时间 | 操作人 | 变更内容。三列从窄到宽：前两列不换行，
   变更内容占剩下的宽度并允许折行——中文句子比时间 / 名字长得多 */
.audit-item {
  display: grid;
  grid-template-columns: auto auto minmax(0, 1fr);
  gap: 8px;
  align-items: baseline;
  padding: 8px 0;
  border-bottom: 1px solid $color-border;

  &:last-child {
    border-bottom: none;
  }
}

.audit-time,
.audit-operator {
  font-size: 12px;
  color: $color-text-secondary;
  white-space: nowrap;
}

.audit-change {
  min-width: 0;
  font-size: 13px;
  color: $color-text-primary;
  word-break: break-word;
}

/* ---------- 六、弹窗底栏里的整体错误 ---------- */
/* 外壳（遮罩、标题栏、底栏）都由 BaseDialog 提供，这一页只管插槽里
   这一句：flex: 1 占住底栏左边剩下的位置，它出现时按钮原地不动，
   不会跟着往左跳 */
.submit-error {
  flex: 1;
  /* 不加的话长文案会把按钮挤出容器外，加了两行就折行 */
  min-width: 0;
  /* p 默认有上下 margin */
  margin: 0;
  font-size: 12px;
  color: $color-danger;
}

/* ---------- 七、弹窗里的按钮 ---------- */
/* 和 OverviewView / AddProjectView / PlanView 里的 .btn 是同一套外观，
   这是第四份。scoped 样式不能跨文件复用，抽公共组件要动四个页面，
   现在先各写一份，改样式时四处一起改（PlanView 里记的是同一笔账） */
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  /* 不许被 flex 压缩：文字长的按钮才不会被挤变形 */
  flex: 0 0 auto;
  height: 32px;
  padding: 0 16px;
  font-size: 13px;
  font-weight: 600;
  /* button 默认用系统 UI 字体，中文会跟页面其他文字不一致 */
  font-family: inherit;
  border-radius: 6px;
  cursor: pointer;

  /* 白底、灰边、深色字 */
  &--ghost {
    color: $color-text-primary;
    background: $color-bg-page;
    border: 1px solid $color-border;
  }

  /* 蓝底白字 */
  &--primary {
    color: $color-bg-page;
    background: $color-primary;
    border: 1px solid $color-primary;
  }

  /* 保存中禁用。只降透明度和指示不可点，不改颜色和文案宽度——
     文字从「保存」变「保存中...」本来就会让按钮变宽一点，
     再换个底色会显得是另一个按钮 */
  &:disabled {
    cursor: not-allowed;
    opacity: 0.6;
  }
}

/* ---------- 窄屏 ---------- */
/* 上面这套「百分比高度 + 卡片内滚动」只在 ≥1201px 成立。
   MainLayout 在 max-width: 1200px 时把 .content 改成 height: auto，
   于是 .plan 的 100%、.tab-content 的 100% 一路失去参照、退回内容高度，
   三块的百分比高度也跟着失效——正是 CLAUDE.md 第六点五节
   给窄屏定的「两栏堆叠、整页滚动」。

   但 min-height / max-height 是绝对值，不依赖参照物，不会跟着失效：
   高度退回 auto 之后 max-height 照样生效，会把三块硬夹在上下限之间，
   卡片里的行被直接切掉。所以这一档要专门把它们解除掉 */
@media (max-width: $breakpoint-lg) {
  /* 选择器那一层 .tab-content > 的理由同上：要压过 StatsCard 的默认值。
     ≤768px 那一档（2×2 网格）还要再压过这里的高度，见 StatsCard 里的注释 */
  .tab-content > .stats,
  .card {
    /* height: auto 在这里其实是多余的一层保险（百分比本来就已失效），
       写出来是为了让「这一档回到内容高度」这件事在代码里看得见 */
    height: auto;
    min-height: 0;
    max-height: none;
  }

  /* ---------- 两张表改成横向滚动 ---------- */
  /* 卡片铺满整行、高度交给内容之后，纵向是没有东西可滚的：滚动区的高度
     由内容撑出来，两者一样高。要说的是横向——列数没变（里程碑 6 列、
     任务 7 列），375px 的屏硬塞进去只能把字压小或者把列删掉。
     删列等于丢信息，一列都去不掉，所以横向滚：一次多滚一下，比看不清强。

     纵向那一档在这里写明关掉，不是因为眼下有东西可滚——是没有，
     而是因为 overflow-x 一旦不是 visible，overflow-y 按规范会自动变成
     auto，表格会被误判成能纵向滚的容器，横向滚动条那十几像素的高度
     就能给它凑出一条多余的纵向滚动条（同 GitView 两张表的同一笔账） */
  .table-scroll {
    max-height: none;
    overflow-x: auto;
    overflow-y: hidden;
  }

  /* overflow-x 挂在滚动容器上、min-width 挂在表头行和数据行上——
     这两处分工不能对调。容器留着 width: 100% 当滚动窗口，行比它宽
     才有东西可滚；把 min-width 写在容器上，容器自己会被撑到那么宽、
     等于没滚（同 GitView） */
  /* 列的宽度按「最挤的那一列够不够」估，不是取整数：
     里程碑表 6 列，扣掉首尾各 16px 内边距和 5 个 12px 列间距（共 92px），
     700px 下「验收标准」按 2fr 分到约 171px，末列那两枚按钮要的约 64px
     也放得下；
     任务表 7 列，扣掉 32 + 6×12 = 104px，800px 下「任务」按 2fr 分到约 178px，
     中等的标题不用省略号 */
  .milestone-table .table-header,
  .milestone-table .table-row {
    min-width: 700px;
  }

  .task-table .table-header,
  .task-table .table-row {
    min-width: 800px;
  }

  /* 第一列钉在左边：横向滚动时它不动，滚到右边仍知道这一行说的是谁。
     行本身是网格，sticky 加在首格上即可，剩下的列照常跟着滚——
     操作列在最后一格，跟其他列一样随表格滚，不另做固定 */
  .table-header,
  .table-row {
    > :first-child {
      position: sticky;
      left: 0;
      /* 别的内容要从它底下滑过去，底色必须不透明，否则两行文字会叠在一起。
         它的层级要压过同行的其他格子，而不是同行之间比大小 */
      z-index: 1;
    }
  }

  /* 底色跟着所在的行走，不能用 background: inherit 一句带过：
     inherit 取的是父级的计算值，数据行的背景是透明的，
     继承过来等于没底色。表头那条浅灰和数据行的白得分开写 */
  .table-header > :first-child {
    background: $color-bg-th;
  }

  .table-row > :first-child {
    background: $color-bg-page;
  }
}

@media (max-width: $breakpoint-md) {
  /* 统计方块的 2×2 网格、去掉分割线和 gap 都在 StatsCard 里，
     这一页不用再写 */

  /* 触控目标 ≥ 44px（CLAUDE.md 第六点五节）。默认那条约 18px 高，
     是给鼠标的尺寸 */
  .card-action {
    display: inline-flex;
    align-items: center;
    min-height: 44px;
  }

  /* 弹窗里的输入框、下拉同理：默认的 36px 是鼠标尺寸。
     min-height 优先于 height，所以这里不用改上面那条具体高度，
     多行文本的 72px 也不受影响。按钮的 44px 由 BaseDialog 统一给 */
  .field-control {
    min-height: 44px;
  }

  /* 两张表的横向滚动在上面 ≤1200px 那一档已经做完了（表头保留、
     首列钉住、其余列跟着滚），这一档不用重复。
     还没做的是「几列网格转卡片布局」——那个要动模板，不是一层媒体查询
     能盖住的，M1 不做。

     行里的「编辑 / 删除」也够不到 44px 的触控目标，但这一档救不了它们：
     行高由上下各 11px 的 padding 撑开（约 42px），按钮再高就会溢出被裁。
     分开解决——表格转卡片时按钮自然跟着变大，这里硬加 min-height
     只是个假的合规 */
}
</style>
