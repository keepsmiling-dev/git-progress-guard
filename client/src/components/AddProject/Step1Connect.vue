<template>
  <!-- 第 1 步：左栏填项目信息，右栏回显连接检查的结果。
       表单内容不在这里存（走 v-model 拿容器的那份）：从第 2 步退回来时
       这个组件是 v-if 卸掉重建的，存自己身上会被清空 -->
  <div class="form-columns">
    <!-- 两栏外观都是白底卡片，但不共用同一个卡片类——右边这几行是只读
         回显，将来不会跟着左边的字段布局走，硬套一个类反而要在里面加例外 -->
    <section class="panel">
      <div class="panel-header">
        <h2 class="panel-title">项目信息</h2>
      </div>

      <!-- 四个字段平铺写，不用 v-for 套配置数组：每个字段各挂各的 v-model
           和错误提示，数组到那时反而得回过来塞 key -->
      <div class="panel-body">
        <!-- label 的 for 和 input 的 id 一一对应，点文字就能聚焦到输入框。
             星号写在 label 文字后面、中间不留空格：那个间距交给
             .field-required 的 margin-left，免得又碰上模板空白被压缩的问题 -->
        <div class="field">
          <label class="field-label" for="project-name">项目名称<span class="field-required">*</span></label>
          <input
            id="project-name"
            v-model="form.name"
            class="field-control"
            type="text"
            placeholder="请输入项目名称"
            :disabled="locked"
          />
          <!-- 固定 16px 的提示位，没错误时是空的但一直占着位置，
               所以错误出现和消失都不会推动下面的内容 -->
          <p class="field-error" role="alert">{{ errors.name }}</p>
        </div>

        <div class="field">
          <label class="field-label" for="repo-path">本地仓库路径<span class="field-required">*</span></label>
          <!-- input 和「浏览」并排。包一层 .field-row 而不是改 .field 的
               flex-direction——另外三个字段仍然是上下排列的 -->
          <div class="field-row">
            <input
              id="repo-path"
              v-model="form.repoPath"
              class="field-control"
              type="text"
              placeholder="例如 C:/Users/xxx/repo"
              :disabled="locked"
            />
            <!-- M1 不绑事件：选目录要走原生文件对话框（或后端 Electron
                 桥），现在点了没有任何反应 -->
            <button type="button" class="field-button" :disabled="locked">浏览</button>
          </div>
          <!-- 提示位在 .field-row 外面、和它平级：这一行是「输入框 + 按钮」，
               错误属于整个字段，不该被算进那一行的 flex 里 -->
          <p class="field-error" role="alert">{{ errors.repoPath }}</p>
        </div>

        <div class="field">
          <label class="field-label" for="branch">观察分支</label>
          <!-- 用原生 select 而不是自己搭下拉：键盘、读屏、移动端的
               选择器都是浏览器白送的，自己搭要一件件补回来。
               样式直接复用 .field-control，和上面两个 input 完全同款。
               v-model 接上之后就不需要 :selected 了：选中项由
               form.branch 决定，那个值的初始值就是 DEFAULT_BRANCH -->
          <select id="branch" v-model="form.branch" class="field-control" :disabled="locked">
            <option v-for="branchName in branchOptions" :key="branchName" :value="branchName">
              {{ branchName }}
            </option>
          </select>
        </div>

        <div class="field">
          <label class="field-label" for="description">说明</label>
          <!-- textarea 只多一个 --tall（72px），其余样式和上面三个共用 -->
          <textarea
            id="description"
            v-model="form.description"
            class="field-control field-control--tall"
            placeholder="选填"
            :disabled="locked"
          ></textarea>
        </div>

        <!-- 卡片底部的操作行：左边提示、右边主按钮。
             放进 .panel-body 里是为了白拿 16px 的行间距，
             不用再给这一行单独写 margin-top -->
        <div class="panel-actions">
          <!-- 这一行兼「提交失败」的位置：提示和错误都是 12px 的单行，
               换文案不换高度，出错时卡片不会跳。
               role="alert" 让读屏在它从提示变成错误时念出来 -->
          <p class="panel-hint" :class="{ 'panel-hint--error': submitError }" role="alert">
            {{ hintText }}
          </p>
          <!-- 请求期间禁用，防连点发出多个 POST。
               唯一约束虽然挡得住重复，但会多出几条没必要的报错。
               按钮文字同时换成「提交中...」：光禁用不够，变灰只是个颜色，
               换文案才说明这次点击确实生效了。
               代价是它比「下一步」宽十几像素——按钮在 space-between 里
               靠右对齐，所以是左边缘往左撑开、右边缘不动。
               想让它一动不动，把文案改成同样三个字的「提交中」即可。
               建完之后那 1.5 秒（advancing）也走这条禁用：文案不跟着换，
               还是「下一步」——绿框已经说了「正在进入下一步」，
               按钮这里是系统在替你按 -->
          <button
            type="button"
            class="btn btn--primary"
            :disabled="submitting || advancing"
            @click="handleNext"
          >
            {{ submitting ? '提交中...' : '下一步' }}
          </button>
        </div>
      </div>
    </section>

    <section class="panel">
      <div class="panel-header">
        <h2 class="panel-title">连接检查</h2>
      </div>

      <!-- 用 ul / li：这四项是并列的检查结果，读屏会念出条数。
           点击「下一步」之前四项全是灰色的「未检测」，回来后每项各自
           变成绿或红——圆点、文字两处的颜色一起变（圆点走 currentColor） -->
      <ul class="check-list">
        <li v-for="item in checkItems" :key="item.label" class="check-row">
          <!-- 标题在左、状态在右，靠 .check-head 的 space-between 撑开。
               圆点和状态文字写在同一个 span 里，颜色只由这一个类给出，
               两者用 gap 分开——圆点靠 currentColor 跟着文字变色。
               statusClass 在 idle 时是空串，灰色写在基类上 -->
          <div class="check-head">
            <span class="check-label">{{ item.label }}</span>
            <span class="check-status" :class="item.statusClass">
              <span class="check-dot"></span>{{ item.text }}
            </span>
          </div>
          <p class="check-detail">{{ item.detail }}</p>
        </li>
      </ul>

      <!-- 卡片最底部的一行说明。和检查项同一层级、不属于任何一项，
           所以留在 ul 外面，靠自己的上边框和上面那组分开。
           同一块位置兼「检查没通过」的提示：只换底色、竖线色和文字，
           字体和留白都不动，所以出错时卡片不会跳。
           文案整体走插值、不写在标签之间：下面的 white-space: pre-line
           会把缩进里的换行也当成断行，写在标签之间会多出一空行 -->
      <p
        class="check-note"
        :class="{ 'check-note--error': checkError, 'check-note--success': connectSuccess }"
      >{{ noteText }}</p>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { ApiError } from '@/api/error'
import { checkProjectRepo, createProject, type CheckRepoResult } from '@/api/projects'
import { DEFAULT_BRANCH, type ProjectForm } from './form'

const props = defineProps<{
  /* 第 1 步建出来的项目 id。不为 null 说明用户是从第 2 步退回来的，
     这个项目已经在库里落过一份了（见 locked） */
  projectId: number | null
}>()

const emit = defineEmits<{
  /* 可以进第 2 步了。带 id 是因为只有这个组件知道刚建出来的是哪一条 */
  created: [projectId: number]
}>()

/* 表单内容。存在容器里、这里只负责改它（v-model:form），
   所以退回来重新挂载时那四个字段还是用户填过的值 */
const form = defineModel<ProjectForm>('form', { required: true })

/* 只读。判据是「项目建出来了没有」而不是「表单空不空」：
   退回来时表单当然是有内容的，但能不能改只取决于库里那条记录 */
const locked = computed(() => props.projectId !== null)

/* ---------- 观察分支 ---------- */
/* M1 的假数据：Git 采集还没做，读不到仓库里的真实分支，先摆几个常见的。
   正式的分支列表要从仓库读（git branch），不是硬编码。
   TODO: Git 采集完成后，改为从后端读取真实分支列表 */
const branchOptions = [DEFAULT_BRANCH, 'master', 'develop', 'release']

/* ---------- 表单校验 ---------- */
/* 校验提示，每个字段一条，空串表示通过。
   按字段存而不是存一个字符串数组：错误要显示在各自的输入框下面，
   数组只有一个顺序、对不回字段上去 */
interface FormErrors {
  name: string
  repoPath: string
}

const errors = ref<FormErrors>({ name: '', repoPath: '' })

/* 逐项校验，返回每个字段的提示文案。纯函数：不改 state，
   也不读 errors——「无错就清空」是下面那句整体赋值顺手做完的，
   不用再单独写一遍重置 */
function validate(): FormErrors {
  return {
    /* 带 trim：只有空格的名字不算填了。不 trim 的话 '   ' 能过校验，
       存进去就是个没有名字的项目 */
    name: form.value.name.trim() ? '' : '项目名称必填',
    repoPath: form.value.repoPath.trim() ? '' : '本地仓库路径必填',
  }
}

/* 有没有任何一条错误。写成函数而不是在别处散着写 ||：
   将来加字段只用改 validate 和这里两处，判断的地方不用动 */
function hasError(list: FormErrors): boolean {
  return Object.values(list).some((message) => message !== '')
}

/* 提交中 / 提交失败。

   和上面那个 errors 分开存，因为两者来源不同：
   errors 是前端自己能判的（空没空），submitError 是后端告诉我们的
   （repoPath 已存在、服务没起）。混在一起的话，
   「下一次点击该不该清掉它」就说不清了 */

const submitting = ref(false)
const submitError = ref('')

/* 连接检查通过、项目也建好了。它管两件事：卡片底部那块说明变绿报信，
   以及按钮在切到第 2 步之前一直点不动——这 1.5 秒里再点一次，
   就会拿着同一个 repoPath 去建第二个项目，换回来一条「已存在」的红字 */
const connectSuccess = ref(false)

/* 正卡在上述那 1.5 秒里，还没切步骤 */
const advancing = ref(false)

/* 成功后停多久再切步骤。定成常量而不是把 1500 直接写在 setTimeout 里：
   这个值调的时候是「试着手感」，写在调用处得先翻到那一行才知道调的是它 */
const ADVANCE_DELAY = 1500

/* 切步骤的定时器句柄。存下来是为了组件卸载时清掉：回调抓着 form 和
   props，组件没了它照样会跑，属于典型的泄漏点 */
let advanceTimer: ReturnType<typeof setTimeout> | null = null

onBeforeUnmount(() => {
  if (advanceTimer !== null) {
    clearTimeout(advanceTimer)
    advanceTimer = null
  }
})

/* 卡片底部那一行提示。三个来源按优先级排：后端报的错最优先——
   它说的是「这次点击失败了」，盖过任何别的状态都不会错 */
const hintText = computed(() => {
  if (submitError.value) return submitError.value
  if (locked.value) return '项目已创建，修改请去设置页'
  return '下一步设置里程碑和任务。'
})

async function handleNext(): Promise<void> {
  /* 退回来时项目已经在库里了：这一步没什么可做的，直接放行。
     重新检查说明不了新问题，重新创建则会撞上「路径已存在」的红字——
     而这次点击本意只是「继续往前走」 */
  if (props.projectId !== null) {
    emit('created', props.projectId)
    return
  }

  /* 每次点击整体重算一次：用户把名字补上、路径还空着时，
     上次那两条会一起更新，不会留下已经作废的提示。
     上一次的提交错误也一并清掉——它对应的那次提交已经被新的取代了 */
  errors.value = validate()
  submitError.value = ''
  /* 上一轮的绿框也一起清掉：它说的是上一次创建，已经被这次点击取代了 */
  connectSuccess.value = false

  if (hasError(errors.value)) {
    return
  }

  submitting.value = true
  try {
    /* 先检查连接，通过了才建项目。没通过就停在这里：
       继续往下走的话，右边那几行红点用户一眼都看不到就已经跳走了，
       而项目已经建出来——下次进这个页面才发现路径是坏的 */
    if (!(await runCheck())) {
      return
    }

    const project = await createProject({
      name: form.value.name.trim(),
      repoPath: form.value.repoPath.trim(),
      branch: form.value.branch,
      /* 空说明传 undefined 而不是空串：少传一个字段更贴近「用户没填」，
         后端两种情况都存 NULL，但这里不替它做转换 */
      description: form.value.description.trim() || undefined,
    })

    /* 到这里才算真的成功：检查通过、项目也落库了。
       先让说明框变绿报个信，停 1.5 秒再进第 2 步——立刻切走的话，
       右边那张卡片连同刚变绿的一行连一眼都来不及看，
       用户看到的只是「点了一下，页面变了」 */
    connectSuccess.value = true
    advancing.value = true
    advanceTimer = setTimeout(() => {
      /* 先解锁再报信：万一外层没跟着切步骤（被别的地方挡住了），
         按钮也不该永远停在禁用上 */
      advancing.value = false
      advanceTimer = null
      emit('created', project.id)
    }, ADVANCE_DELAY)
  } catch (err) {
    /* createProject 抛的是 ApiError，后端 400 带 field，这里按字段名分派
       （见 src/api/error.ts 与 server/src/routes/projects.ts）。

       字段级错误钉到对应的输入框下面，和必填校验的提示同一个位置，
       用户一眼知道该改哪个框；其余（服务没起、网关错误、500）
       改哪个框都没用，留在卡片底部的 submitError 里。

       认字段名而不是认中文文案：字段名是接口约定，
       「repoPath 已存在」这种句子改一个字，认文案的写法就静默失效了 */
    if (err instanceof ApiError && err.field === 'repoPath') {
      errors.value.repoPath = err.message
    } else if (err instanceof ApiError && err.field === 'name') {
      errors.value.name = err.message
    } else {
      /* 不是 Error 的兜底（比如 fetch 内部抛了个普通对象）：
         直接取 .message 会渲染出 "undefined" 给用户看 */
      submitError.value = err instanceof Error ? err.message : '创建项目失败'
    }
  } finally {
    /* 放 finally 而不是成功分支里：失败路径必须把按钮解禁，
       否则用户改完路径也点不动。成功那条路上按钮由 advancing 继续管着 */
    submitting.value = false
  }
}

/* ---------- 连接检查 ---------- */
/* 三项检查的键，取值就是后端返回体的字段名（server/src/routes/check.ts）。
   第四项「远端连接」不在里面：M1 没有对应的后端检查，它恒为「未检测」 */
type CheckKey = 'pathAccessible' | 'isGitRepo' | 'branchExists'

/* idle 是「还没查过」，和「查过了没通过」是两回事——两者都显示灰色系的话，
   用户会把没查过的当成查过。所以这里是三档，不是一个 active 布尔 */
type CheckStatus = 'idle' | 'pass' | 'fail'

interface CheckState {
  status: CheckStatus
  /* 没通过时的一句话原因；通过和未检测时是空串。
     单独存一份而不是从 status 推：一项检查失败的原因将来不止一种 */
  message: string
}

/* 三项检查的初始状态。分两种：第一次进来是「未检测」，
   从第 2 步退回来时直接摆成通过。

   退回来这一档不重新请求：项目能建出来，说明当时那三项检查是过的，
   再查一遍无非两种结果——要么白跑一趟拿到同样的绿点，要么仓库被挪走了、
   卡片上冒出红点，而旁边那张表单还锁着、按钮还写着「下一步」，
   用户除了往前走没有别的选择。那个红点只会让他以为出了错 */
function initialChecks(): Record<CheckKey, CheckState> {
  const status: CheckStatus = props.projectId === null ? 'idle' : 'pass'
  return {
    pathAccessible: { status, message: '' },
    isGitRepo: { status, message: '' },
    branchExists: { status, message: '' },
  }
}

const checkResults = ref<Record<CheckKey, CheckState>>(initialChecks())

/* 检查没通过时的提示文案（多条用 \n 拼），空字符串表示没有失败。
   它同时就是「卡片底部那个框要不要变红」的开关 */
const checkError = ref('')

/* 卡片上四项的静态部分。key 缺省 = 后端没有这一项检查（目前只有远端连接） */
interface CheckItemConfig {
  key?: CheckKey
  label: string
  /* 通过 / 未通过两种文案随检查项各不相同（路径说「通过」、分支说「识别到」、
     远端说「启用」），两个变体都存下来，改的时候成对看得见。
     颜色不跟着文案走，只跟着 status */
  passText: string
  failText: string
  /* 没通过时给用户的一句话。

     写在前端，而不是直接用后端返回的 errors：那边给的是 git 的原文
     （"fatal: not a git repository (or any of the parent directories): .git"），
     既是英文，说的也是「这个路径不像仓库」，而不是「哪一项没通过」。
     界面上要的是后者。代价是同一件事有两处文案，后端改措辞时要一起看 */
  failReason: string
}

const CHECK_ITEMS: CheckItemConfig[] = [
  {
    key: 'pathAccessible',
    label: '路径可访问',
    passText: '通过',
    failText: '未通过',
    failReason: '路径不存在或无法访问',
  },
  {
    key: 'isGitRepo',
    label: '有效 Git 仓库',
    passText: '通过',
    failText: '未通过',
    failReason: '不是 Git 仓库',
  },
  {
    key: 'branchExists',
    label: '当前分支',
    passText: '识别到',
    failText: '未识别',
    failReason: '分支不存在',
  },
  /* 两个文案先摆着：远端检查接上后端时，只要把 key 补上，
     亮起来的文案不用现想 */
  {
    label: '远端连接',
    passText: '启用',
    failText: '未启用',
    failReason: '',
  },
]

/* 提示框的固定说明。检查没通过时整条被 checkError 换掉，
   创建成功时换成 SUCCESS_NOTE */
const DEFAULT_NOTE =
  '没有任何任务或里程碑信息时，系统仅采集 Git 状态，不做进度判断。'

const SUCCESS_NOTE = '连接成功，正在进入下一步...'

/* 三档，按优先级取：报错最优先——它说的是「这次点击失败了」，
   盖过任何别的状态都不会错。checkError 和 connectSuccess 不会同时为真
   （失败路径在建项目之前就 return 了），顺序写出来只是不想留个「万一」 */
const noteText = computed(() => {
  if (checkError.value) return checkError.value
  if (connectSuccess.value) return SUCCESS_NOTE
  return DEFAULT_NOTE
})

/* 模板里真正要渲染的一行。status / text / statusClass 都是推出来的，
   模板里就不再摆三元表达式了 */
interface CheckRow {
  label: string
  statusClass: string
  text: string
  detail: string
}

/* 状态文字：查过之后才分通过 / 没通过，没查过一律「未检测」 */
function textOf(item: CheckItemConfig, status: CheckStatus): string {
  if (status === 'idle') return '未检测'
  return status === 'pass' ? item.passText : item.failText
}

/* 第二行的灰色详情，显示的是「这一项检查的是哪个值」——
   路径和分支是用户填的，其余两项没有可显示的值。
   原来这里写死了 C:/Users/xxx/repo 这个示例路径：接上真检查之后，
   一个假路径会和真结果并排显示，所以换成表单里实际填的那个 */
function detailOf(item: CheckItemConfig): string {
  if (item.key === 'pathAccessible') return form.value.repoPath.trim() || '未检测'
  if (item.key === 'branchExists') return form.value.branch || '未检测'
  return '未检测'
}

const checkItems = computed<CheckRow[]>(() =>
  CHECK_ITEMS.map((item) => {
    /* 没有 key 的那一项（远端连接）恒为 idle。
       读 checkResults 要带 !：模板里那三行是写死的，但类型上 key 是可选的 */
    const status: CheckStatus = item.key
      ? checkResults.value[item.key].status
      : 'idle'

    return {
      label: item.label,
      /* idle 时给空串而不是 check-status--idle：灰色写在基类上，
         修饰类只留给「变了色」的那两档 */
      statusClass: status === 'idle' ? '' : `check-status--${status}`,
      text: textOf(item, status),
      detail: detailOf(item),
    }
  })
)

/* 把一次检查结果落到卡片上。按 CHECK_ITEMS 的顺序走，
   卡片上哪一项在前，错误就按哪个顺序列，两边不会错位 */
function applyCheckResult(result: CheckRepoResult): void {
  const lines: string[] = []

  CHECK_ITEMS.forEach((item) => {
    if (!item.key) return

    const ok = result[item.key]
    checkResults.value[item.key] = {
      status: ok ? 'pass' : 'fail',
      message: ok ? '' : item.failReason,
    }
    if (!ok) {
      /* 「哪一项：为什么」— 光有后半句，三条错误摆在一起分不清是哪条 */
      lines.push(`${item.label}：${item.failReason}`)
    }
  })

  /* 三个字段全通过、后端却报了错误：说明后端加了前端还不认识的检查项。
     这种情况不能显示「全绿」，宁可把英文原文摆出来 */
  if (lines.length === 0 && result.errors.length > 0) {
    lines.push(...result.errors)
  }

  checkError.value = lines.join('\n')
}

/* 回到「未检测」。用在请求本身没成功的时候（服务没起、500）：
   那三项确实没被检测过，标红等于替后端编一个结论出来 */
function resetCheck(): void {
  CHECK_ITEMS.forEach((item) => {
    if (item.key) {
      checkResults.value[item.key] = { status: 'idle', message: '' }
    }
  })
  checkError.value = ''
}

/* 调一次连接检查，返回「能不能继续建项目」。请求失败也返回 false——
   查不出结果就不建，否则会建出一个路径是坏的项目。

   失败自己吞掉、写进 checkError，不往上传：外层那个 catch 是按
   err.field 分派的（把错误钉到输入框下面），而这里的失败要显示在右边
   这张卡片里。两条路混在一起，前端会拿着检查失败的字段名去标输入框 */
async function runCheck(): Promise<boolean> {
  /* 先把上一轮的红点清掉：新结果还没回来，卡片不该留着上一次的结论 */
  resetCheck()

  try {
    const result = await checkProjectRepo({
      repoPath: form.value.repoPath.trim(),
      branch: form.value.branch,
    })
    applyCheckResult(result)
    return checkError.value === ''
  } catch (err) {
    /* 不是 Error 的兜底（比如 fetch 内部抛了个普通对象）：
       直接取 .message 会渲染出 "undefined" 给用户看 */
    checkError.value =
      err instanceof Error && err.message ? err.message : '连接检查失败'
    return false
  }
}

onMounted(()=>{
  console.log('111')
})
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

$check-dot-size: 6px;
/* 圆点和状态文字之间的距离 */
$check-dot-gap: 6px;

/* ---------- 两栏区 ---------- */
/* 这个组件就是过渡动画作用的那一层（父级用 <transition> 包着它），
   所以根节点只能有一个：这里就是 .form-columns 本身 */
.form-columns {
  display: flex;
  gap: 16px;
  /* stretch 是 flex 的默认值，写出来是因为「两栏等高」是要求而不是巧合。
     右边只有几行、比左边矮，靠这一条拉齐到和左卡片一样高 */
  align-items: stretch;
}

/* ---------- 卡片 ---------- */
/* 白底 + 1px 边框 + 6px 圆角。第 2 / 3 / 4 步各有一份长得一样的简化版
   （那边只有标题和按钮），改这里的配色时记得一起看 */
.panel {
  display: flex;
  flex-direction: column;
  /* flex: 1 = 1 1 0%，两栏等宽 */
  flex: 1;
  /* 允许被内容挤压，否则长路径会把这一栏撑破、两栏不再等宽 */
  min-width: 0;
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;
  /* 兜住圆角：内部元素是直角的，碰到圆角处会把它顶破。
     这里没问题是因为内容都没贴到底部，属于顺手加的一道保险 */
  overflow: hidden;
}

/* 48px 含底部 1px 分割线（全局 box-sizing: border-box）。
   注意 OverviewView 的 .card-header 是 44px，两处不一致——
   这里按需求给的 48px 走，要对齐的话改那边 */
.panel-header {
  display: flex;
  align-items: center;
  /* 不参与高度分配，固定 48px */
  flex: 0 0 auto;
  height: 48px;
  /* 左右 padding 与 .panel-body 一致，标题才和下方字段左对齐 */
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

/* 字段之间的间距由这里的 gap 给出，底部操作行和「说明」之间的间距
   也是同一条——所以那一行不用自己写 margin-top */
.panel-body {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 16px;
}

/* 卡片底部那一行：提示在左、主按钮在右 */
.panel-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  /* 窄屏下提示文字会和按钮挤在一起，留一道底 */
  gap: 16px;
}

/* 这行提示的灰色比字段标签浅一档：它解释的是整张卡片，不是某个字段。
   同一个位置也用来显示提交失败的原因、以及「项目已创建」，
   只换颜色和文案——字号、行高、所在的那一行高度全都不变，所以不会跳 */
.panel-hint {
  /* p 默认有 margin */
  margin: 0;
  font-size: 12px;
  color: $color-text-secondary;

  /* 和 .field-error 同一个 $color-danger：字段级的校验错误和
     后端返回的错误在用户看来都是「这里有问题」，不该有两种红 */
  &--error {
    color: $color-danger;
  }
}

/* ---------- 表单字段 ---------- */
.field {
  display: flex;
  flex-direction: column;
  /* 4px 而不是 8px：加上下面那行 16px 的提示位之后，一个字段从
     「标签 + 输入框」变成三行，间距收紧一档才不至于把卡片拉长太多。
     四个字段都用这个值，标签和输入框之间的距离因此全页一致 */
  gap: 4px;
}

.field-label {
  font-size: 13px;
  color: $color-text-primary;
}

/* 必填星号。label 里星号前不写空格，间距全靠这条 margin——
   写在模板里的空格会被 Vue 的 blank 处理压掉，靠不住 */
.field-required {
  margin-left: 4px;
  color: $color-danger;
}

/* 字段下方的校验提示位。
   关键在高度是固定 16px 而不是「有内容才撑开」：出错和不出错占的位置
   一模一样，所以提示出现时下方内容一像素都不动，没有跳动。
   代价是这 16px 永远占着，卡片比不留提示位时净高 24px：
   两个必填字段各多出 4px 的 gap + 16px 的提示位（+32），
   另外两个没有提示位的字段 label 间距从 8px 收到 4px（−8） */
.field-error {
  /* p 默认有 margin；不清掉的话固定高度 16px 之外还会多出上下 1em，
     提示位就「撑高」了 */
  margin: 0;
  height: 16px;
  /* 12px 的字放在 16px 的格子里，行高跟着格子走，文字才不会顶着上沿 */
  line-height: 16px;
  font-size: 12px;
  /* 和 .field-required 同一个 $color-danger：星号说「这个必填」，
     这里说「为什么没通过」，同色才连得起来 */
  color: $color-danger;
  /* 万一将来文案变长，宁可靠固定高度把它裁掉，也不要折成两行
     顶破这 16px、把下面的字段推下去 */
  white-space: nowrap;
  overflow: hidden;
  /* 不用加左 margin：.field 是 flex 列、交叉轴 flex-start，
     提示和上面的 input 本来就同一条左边缘 */
}

/* 三个控件共用：两个 input、说明的 textarea、观察分支的 select。
   尺寸和边框只写这一处，四处的边框粗细因此不可能对不上。
   width: 100% 不靠 .field 的 align-items: stretch（那是默认值，
   哪天人给 .field 加个 align-items 就会塌），写死更稳。
   注意没有 appearance: none——select 的下拉箭头就靠浏览器原生那一个，
   自己画一个要连点击区域和键盘行为一起补回来 */
.field-control {
  width: 100%;
  height: 36px;
  padding: 0 12px;
  /* 表单控件默认用系统 UI 字体，中文会和页面其余部分不一致 */
  font-family: inherit;
  font-size: 13px;
  color: $color-text-primary;
  border: 1px solid $color-border;
  border-radius: 6px;

  /* 退回来时表单是锁的（项目已经建出来了）。
     不加这一档的话，禁用的输入框和能编辑的长得一模一样，
     用户会先在框里改半天、再发现改不动 */
  &:disabled {
    color: $color-text-secondary;
    background: $color-bg-sidebar;
    cursor: not-allowed;
  }
}

/* 说明字段：多行文本，高度翻倍。
   padding 上下要另外给：单行 input 靠固定高度就能把字垂直居中，
   上下 padding 留 0 没问题；textarea 的第一行会直接顶在边框上 */
.field-control--tall {
  height: 72px;
  padding: 8px 12px;
}

/* 输入框 + 行内按钮并排的一行（目前只有「本地仓库路径」）。
   align-items: center 现在是兜底不是必需——两边都是 36px，
   center 和 stretch 结果一样；留着是为了哪天某一侧高度变了
   仍能对齐中线，而不是把矮的那个拉变形 */
.field-row {
  display: flex;
  align-items: center;
  gap: 8px;

  /* 输入框吃掉剩余宽度。flex-basis 是 0%，会盖过 .field-control 上的
     width: 100%，不冲突；min-width: 0 是必需的——flex 项默认
     min-width: auto，输入框的固有宽度会有个一百多像素的下限，
     不放开的话它不肯被压窄，长路径下这一行会溢出 */
  .field-control {
    flex: 1;
    min-width: 0;
  }
}

/* 输入框旁边的行内按钮（「浏览」）。
   不套 .btn 基类：那套是 32px 高、左右 16px 内边距，为的是撑出一个
   独立按钮块。这里的按钮要和输入框一样高、边框一样细，共用的部分
   只剩「圆角 6px」，套上去反而要覆盖两处，不如单写。
   尺寸是照着 .field-control 来的：36px / 1px $color-border / 6px / 12px。
   两边必须一致——改输入框高度时记得同步改这里 */
.field-button {
  /* 不参与宽度分配，两个字不被压 */
  flex: 0 0 auto;
  height: 36px;
  padding: 0 12px;
  /* 表单控件默认用系统 UI 字体，中文会和页面其余部分不一致 */
  font-family: inherit;
  font-size: 13px;
  font-weight: 600;
  color: $color-text-primary;
  /* 显式写白色而不是 transparent：卡片就是白底，两者看起来一样，
     但写死能保证按钮不会透出后面万一变了的东西 */
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;
  cursor: pointer;

  /* 和 .field-control:disabled 同一档：表单锁着，这个按钮也不可能有用 */
  &:disabled {
    color: $color-text-secondary;
    background: $color-bg-sidebar;
    cursor: not-allowed;
  }
}

/* ---------- 连接检查 ---------- */
.check-list {
  /* ul 的浏览器默认值 */
  margin: 0;
  padding: 0;
  list-style: none;
}

/* 一项 = 上面一行「标题 + 状态」，下面一行灰色详情。
   padding 上下 12px，所以两项之间隔着 24px、分割线正好落在中间 */
.check-row {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 12px 16px;
  height: 60px;

  /* 分割线只画在「有上一项」的项上：第一项没有，最后一项下面也不会有，
     不用再写 :last-child 去抵消 */
  & + & {
    border-top: 1px solid $color-border;
  }
}

/* 标题在左、状态在右。gap 是兜底：标签变长时状态块不会被标题顶上，
   两者之间至少留 8px */
.check-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

/* 普通字重。这里不写 font-weight：全站没有加粗的正文基准，
   不写就是 normal，写 400 只是把同一个值重复一遍 */
.check-label {
  font-size: 13px;
  color: $color-text-primary;
}

/* 圆点 + 状态文字。颜色只在这一个类上给，圆点靠 currentColor 跟着走——
   状态一换，圆点和文字同时变色，不会出现只改了一处的情况。
   灰色写在基础规则上而不是加个 --idle 修饰类：未检测是默认态，
   修饰类只留给「查出了结果」的那两档，模板里也就是状态类给空串 */
.check-status {
  display: flex;
  align-items: center;
  /* 不参与收缩：标题再长也不该把状态挤变形 */
  flex: 0 0 auto;
  gap: $check-dot-gap;
  font-size: 12px;
  color: $color-text-secondary;
}

.check-status--pass {
  color: $color-success;
}

.check-status--fail {
  color: $color-danger;
}

.check-dot {
  flex: 0 0 auto;
  width: $check-dot-size;
  height: $check-dot-size;
  background: currentColor;
  border-radius: 50%;
}

/* 详情恒为灰色小字，和上面那行的状态无关——状态色现在只加在
   .check-status 上，这里本来不会被染到，写死颜色是为了不依赖那个前提。
   左边缘和标题对齐，不缩进 */
.check-detail {
  margin: 0;
  font-size: 12px;
  color: $color-text-secondary;
}

/* 卡片最底部的说明：浅灰底的提示框 + 左侧一条竖线。
   上面那条通栏分割线去掉了——改成灰底块之后，靠底色和 12px 留白
   就能和检查项分开，再画一条线是三道分割挤在一起。
   三种状态共用这一块位置：默认灰、没通过变红、创建成功变绿
   （见下面的 &--error / &--success），每次都同样是那三处一起变：
   底色、竖线、文字 */
.check-note {
  /* 左右 16px 让提示框离开卡片边缘、露出 4px 圆角。
     下 16px 是需求没写的那一侧：不留给的话灰底会贴着卡片底边，
     4px 的圆角被卡片自己的圆角切掉，看着像没圆角 */
  margin: 12px 16px 16px;
  padding: 12px 16px;
  font-size: 12px;
  color: $color-text-secondary;
  background: $color-bg-sidebar;
  /* 竖线用 border-left 而不是绝对定位的伪元素：它天然撑满
     整块内容的高度，不用再量一次高度 */
  border-left: 2px solid $color-note-line;
  /* 4px 比卡片的 6px 小一档，嵌在卡片里才有「块中有块」的层次 */

  /* 多条失败原因是用 \n 拼成一个字符串传进来的，靠这一条才真的断行。
     不用把每条拆成一个 <p>：拆开就得给每条写间距，而这里
     pre-line 的换行间距正好是行高本身，和单个 <p> 里换行长得一样 */
  white-space: pre-line;

  &--error {
    /* 用 rgba($color-danger, 0.08) 而不是写死 #d92d20 那串数字：
       同一个红色在别处（.field-error、星号）也是同一个变量，
       颜色要调的时候只有一处 */
    color: $color-danger;
    background: rgba($color-danger, 0.08);
    border-left-color: $color-danger;
  }

  /* 连接通过、项目建好，正在切到第 2 步。
     和 &--error 同一套改法：三处一起换色，字号和留白不动——
     所以从灰变绿再切走，卡片的高度始终不变 */
  &--success {
    color: $color-success;
    background: rgba($color-success, 0.08);
    border-left-color: $color-success;
  }
}

/* ---------- 按钮 ---------- */
/* 按钮基类。其他六个页面里各有一份同样的（scoped 样式不能跨文件复用），
   这里只用到 --primary 那一档——「取消」在容器里，用的是 --ghost */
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

  // 主色底、白字。边框不写 none 而写主色：--ghost 那档的 1px 边框还在，
  // 两档的外框尺寸就完全一样，换个档位按钮不会挪动一个像素
  &--primary {
    color: #fff;
    background: $color-primary;
    border: 1px solid $color-primary;
  }

  // 提交期间。按钮还是那个按钮、还是那个位置，只是点不动了——
  // 光写 cursor 不够，不压暗的话它看着仍像能点
  &:disabled {
    cursor: not-allowed;
    opacity: 0.6;
  }
}

/* ---------- 窄屏（≤1200px） ---------- */
/* 「项目信息」和「连接检查」两张卡片改成上下排。1200px 以下每栏分不到
   570px，左边那四个字段开始被压成窄条；堆叠之后正好是「填完表单往下看
   检查结果」的顺序，比并排更顺。

   只在下面这一档里覆盖，上面的桌面样式一行没动 */
@media (max-width: $breakpoint-lg) {
  .form-columns {
    /* 主轴由横变竖。DOM 顺序本来就是「项目信息」在前，这里只改方向，
       不用调换两个 section 的位置 */
    flex-direction: column;
  }

  /* flex: 1 是横排时平分宽度的份数。竖排下它跑去分「高度」，
     两张卡片会按份数瓜分一个由内容撑开的容器，高度变成说不清的值，
     所以归零、各按自己的内容排 */
  .panel {
    flex: 0 0 auto;
    /* 横排时两栏等宽靠的是 flex: 1，竖排后它归零，宽度改由容器默认的
       align-items: stretch 拉满。这一条是把它写明——以后有人把容器改成
       align-items: flex-start 时，卡片宽度不至于悄悄缩成内容宽 */
    width: 100%;
  }

  /* 表单控件（input / select / textarea，36px）和「浏览」按钮的高度、
     以及两者之间 8px 的间距，本来就是窄屏要的值，这里不覆盖。
     36px 低于 CLAUDE.md 说的 44px 触控下限，但输入框点中之后走的是
     键盘，不是反复点按的按钮，保持 36px 更省竖向空间 */
}
</style>
