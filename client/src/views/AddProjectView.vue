<template>
  <!-- 表单已接上 v-model、前端必填校验和 POST /api/projects。
       右边「连接检查」点「下一步」后调 POST /api/projects/check，
       三项的结果由后端给出（路径可访问 / 有效 Git 仓库 / 当前分支）；
       「远端连接」M1 没有对应的后端检查，恒为「未检测」 -->
  <div class="add-project">
    <!-- 标题在左、取消在右，同一行垂直居中 -->
    <header class="page-header">
      <!-- 标题和副标题要各自成行，所以多包这一层：
           .page-header 是横排的，两个文字元素直接放进来会并排 -->
      <div class="page-header-text">
        <h1 class="page-title">添加项目</h1>
        <p class="page-subtitle">连接一个本地 Git 仓库，系统会按计划采集状态。</p>
      </div>

      <button type="button" class="btn btn--ghost" @click="handleCancel">取消</button>
    </header>

    <!-- 用 ol / li 而不是 div：四步是有先后顺序的，读屏也会念出条目编号。
         flex 让四个步骤等宽，圆圈因此自动等距，不需要为间距写数字 -->
    <ol class="stepper">
      <li
        v-for="(step, index) in steps"
        :key="step"
        class="stepper-item"
        :class="{
          'stepper-item--active': index === activeIndex,
          'stepper-item--reached': index <= activeIndex,
        }"
      >
        <span class="stepper-circle">{{ index + 1 }}</span>
        <span class="stepper-label">{{ step }}</span>
      </li>
    </ol>

    <!-- 两栏：左「项目信息」是表单，右「连接检查」是路径校验的状态回显。
         两者外观都是白底卡片，但不共用同一个卡片类——右边这几行是只读
         回显，将来不会跟着左边的字段布局走，硬套一个类反而要在里面加例外 -->
    <div class="form-columns">
      <section class="panel">
        <div class="panel-header">
          <h2 class="panel-title">项目信息</h2>
        </div>

        <!-- 四个字段平铺写，不用 v-for 套配置数组：下一步每个字段要各挂
             各的 v-model 和错误提示，数组到那时反而得回过来塞 key -->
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
              />
              <!-- M1 不绑事件：选目录要走原生文件对话框（或后端 Electron
                   桥），现在点了没有任何反应 -->
              <button type="button" class="field-button">浏览</button>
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
                 form.branch 决定，那个值得初始值就是 defaultBranch -->
            <select id="branch" v-model="form.branch" class="field-control">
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
              {{ submitError || '下一步设置里程碑和任务。' }}
            </p>
            <!-- 请求期间禁用，防连点发出多个 POST。
                 唯一约束虽然挡得住重复，但会多出几条没必要的报错。
                 按钮文字同时换成「提交中...」：光禁用不够，变灰只是个颜色，
                 换文案才说明这次点击确实生效了。
                 代价是它比「下一步」宽十几像素——按钮在 space-between 里
                 靠右对齐，所以是左边缘往左撑开、右边缘不动。
                 想让它一动不动，把文案改成同样三个字的「提交中」即可 -->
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
        <p class="check-note" :class="{ 'check-note--error': checkError }">{{ noteText }}</p>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ApiError } from '@/api/error'
import { checkProjectRepo, createProject, type CheckRepoResult } from '@/api/projects'

/* ---------- 步骤条 ---------- */
const steps = ['连接仓库', '建立计划', '审查计划', '完成']

/* M1 写死第一步。等「连接检查」能给出真结果之后再让它跟着进度走——
   圆圈颜色、小字颜色、连线颜色全都只由这一个值推出来，
   改它不用动模板和样式 */
const activeIndex = 0

/* ---------- 观察分支 ---------- */
/* M1 的假数据：Git 采集还没做，读不到仓库里的真实分支，先摆几个常见的。
   正式的分支列表要从仓库读（git branch），不是硬编码。
   TODO: Git 采集完成后，改为从后端读取真实分支列表 */
const branchOptions = ['main', 'master', 'develop', 'release']

/* 默认分支单独写一条常量、不靠「main 排在数组第一位」来兜：
   后端不传 branch 时补的也是 main（见 client/src/api/projects.ts），
   两边是同一个默认值。数组顺序将来跟着真实分支列表变，
   选中项不该被顺手改掉 */
const defaultBranch = 'main'

/* ---------- 表单 ---------- */
/* 用一个对象装四个字段而不是四个独立 ref：提交时整个对象一次铺开成
   CreateProjectInput，字段再多也只改这一处 */
const form = ref({
  name: '',
  repoPath: '',
  /* 初始值取 defaultBranch，不在这里再写一遍 'main'——
     同一个默认值散成两个字面量，改的时候必漏一处 */
  branch: defaultBranch,
  description: '',
})

/* 校验提示，每个字段一条，空串表示通过。
   按字段存而不是存一个字符串数组：错误现在要显示在各自的输入框下面，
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

/* 下一步要跳转，取消也跳转，两个函数共用这一个 */
const router = useRouter()

async function handleNext(): Promise<void> {
  /* 每次点击整体重算一次：用户把名字补上、路径还空着时，
     上次那两条会一起更新，不会留下已经作废的提示。
     上一次的提交错误也一并清掉——它对应的那次提交已经被新的取代了 */
  errors.value = validate()
  submitError.value = ''

  if (hasError(errors.value)) {
    return
  }

  submitting.value = true
  try {
    /* 先检查连接，通过了才建项目。没通过就停在这里：
       继续往下走的话，右边那几行红点用户一眼都看不到就已经跳回总览了，
       而项目已经建出来——下次进这个页面才发现路径是坏的 */
    if (!(await runCheck())) {
      return
    }

    await createProject({
      name: form.value.name.trim(),
      repoPath: form.value.repoPath.trim(),
      branch: form.value.branch,
      /* 空说明传 undefined 而不是空串：少传一个字段更贴近「用户没填」，
         后端两种情况都存 NULL，但这里不替它做转换 */
      description: form.value.description.trim() || undefined,
    })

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
    /* 放 finally 而不是成功分支里：跳转之后组件可能已经卸载，
       但失败路径必须把按钮解禁，否则用户改完路径也点不动 */
    submitting.value = false
  }
}

/* ---------- 取消 ---------- */
function handleCancel(): void {
  /* 直接离开，不提示「内容会丢失」——现在没有任何已保存的内容可丢，
     等表单接了草稿功能时再说 */
  router.push('/overview')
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

const checkResults = ref<Record<CheckKey, CheckState>>({
  pathAccessible: { status: 'idle', message: '' },
  isGitRepo: { status: 'idle', message: '' },
  branchExists: { status: 'idle', message: '' },
})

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

/* 提示框的固定说明。检查没通过时整条被 checkError 换掉 */
const DEFAULT_NOTE =
  '没有任何任务或里程碑信息时，系统仅采集 Git 状态，不做进度判断。'

const noteText = computed(() => checkError.value || DEFAULT_NOTE)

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
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

$step-circle-size: 18px;
$step-line-width: 2px;

/* 每一步占的宽度（步骤条总宽 = 它 × 4）。圆圈贴在本格的左边缘，
   所以两个圆圈之间空出来的距离就是 $step-width - $step-circle-size
   = 72 - 18 = 54px，连线填的正是这一段。
   要调连线的长短改这个值就行，连线的代码不用动 */
$step-width: 72px;

/* 页面根节点。不写 padding——外层 .content（MainLayout）已经有
   $content-padding 的 24px 内边距，这里再加一次会变成 48px */
.add-project {
  display: flex;
  flex-direction: column;
  /* 标题区和步骤条之间 24px */
  gap: 24px;
}

/* ---------- 标题区 ---------- */
/* 标题在左、取消在右。align-items: center 让按钮对齐到两行文字的垂直中线，
   而不是顶着标题那一行 */
.page-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  /* 标题很长时不至于贴到按钮上 */
  gap: 16px;
}

/* 标题 + 副标题这一摞，各自成行 */
.page-header-text {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

/* 全局 .page-title 已经给了 20px / 600 的字号和粗细，这里只把颜色
   从写死的 #1f2329 换成变量。选择器编译成 .page-title[data-v-x]，
   优先级高于全局那条，能盖住 */
.page-title {
  color: $color-text-primary;
}

.page-subtitle {
  margin: 0;
  font-size: 13px;
  color: $color-text-secondary;
}

/* ---------- 步骤条 ---------- */
.stepper {
  display: flex;
  /* 四步的宽度之和，288px。原先是 600px——那一步 150px、减去 24px 的圆圈，
     两个圆圈之间空 126px，线拉得太长。收窄之后每步 72px，
     圆圈之间只剩 54px，线也跟着变短。
     容器左边缘和标题区一致，第一个步骤没有额外左边距，
     所以第一个圆圈直接落在标题的左边缘上。不加 margin: auto、不居中 */
  max-width: $step-width * 4;
  /* ol 的浏览器默认值 */
  padding: 0;
  list-style: none;
}

.stepper-item {
  /* flex: 1 = 1 1 0%，四步等宽（步骤条总宽 / 4 = 72px），圆圈自然等距 */
  flex: 1;
  display: flex;
  flex-direction: column;
  /* 交叉轴起点：圆圈和下方文字都贴着本格的左边缘。
     于是第一个圆圈的左边缘和「连接仓库」的左边缘都落在步骤条最左边，
     也就是标题的左边缘——两者宽度不同（18px / 44px），
     只有都左对齐才能和标题同时对齐。
     代价：圆圈不再居中于本格，连线的定位跟着换一套算法（见下） */
  align-items: flex-start;
  gap: 8px;
  /* 连线是绝对定位的伪元素，需要这一层当包含块 */
  position: relative;

  /* 连线：只画在两个圆圈之间的空隙里，两端各停在圆圈边缘。
     圆圈贴本格左边缘之后，本圆圈的左边缘就是本格的左边界（x = 0），
     上一个圆圈的右边缘在「往左一整格 + 一个圆圈直径」处。
     用百分比而不是写死 72px：窄屏下每格会被压得比 72px 窄，
     百分比跟着格宽走，写死就错位了 */
  & + &::before {
    content: '';
    position: absolute;
    /* 让 2px 的线以圆心为中线，而不是从圆心往下挂 */
    top: calc(#{$step-circle-size} / 2 - #{$step-line-width} / 2);
    /* 右端 = 本格左边界；左端 = 往左一整格，再让开一个圆圈直径 */
    right: 100%;
    left: calc(-100% + #{$step-circle-size});
    height: $step-line-width;
    background: $color-border;
  }
}

/* 连线颜色跟着它右端的那个圆圈走：线下标 i 只可能属于第 i 步，
   第 i 步已经走到了（--reached）就说明这条线在当前步骤之前，用主色。
   选择器的形状和上面那条一模一样（都是两个类 + ::before），
   优先级打平后靠写在后面取胜；写成单个类会被上面那条盖掉 */
.stepper-item + .stepper-item--reached::before {
  background: $color-primary;
}

/* 不需要 position: relative 了。上一版靠定位元素按树顺序绘制、
   让圆圈盖住伸进来的连线，现在连线压根到不了圆圈底下 */
.stepper-circle {
  display: flex;
  align-items: center;
  justify-content: center;
  width: $step-circle-size;
  height: $step-circle-size;
  font-size: 11px;
  color: $color-text-secondary;
  /* 不写 background：未激活是空的，默认透明即可。
     圆圈的形状全由这条 1px 边框给出，所以边框色不能太浅——
     $color-border 的 #eeeeee 在白底上几乎看不出是个圈，
     这里用 $color-text-disabled 的 #c9cdd4 */
  border: 1px solid $color-text-disabled;
  border-radius: 50%;
}

.stepper-label {
  /* 四个标签最长的是 4 个字，11px 下约 44px；每一步占 72px，
     放得下。nowrap 是防窄屏被压到折行——真挤不下时它宁可溢出，
     也不会把「连接仓库」拆成两行 */
  white-space: nowrap;
  font-size: 11px;
  color: $color-text-secondary;
}

/* 当前步骤：圆圈主色底 + 白字加粗，下方小字也转主色。
   加粗只写在激活这一档，未激活的数字是常规粗细——
   两者字号一样，靠底色和字重一起拉开区分 */
.stepper-item--active {
  .stepper-circle {
    font-weight: 600;
    color: #fff;
    background: $color-primary;
    /* 边框换成主色而不是 border: none。未激活那档的 1px 边框还在，
       两档的圆圈外径和内容盒就完全一样，数字不会因为切换状态挪动半个像素 */
    border-color: $color-primary;
  }

  .stepper-label {
    color: $color-primary;
  }
}

/* ---------- 两栏区 ---------- */
.form-columns {
  display: flex;
  gap: 16px;
  /* stretch 是 flex 的默认值，写出来是因为「两栏等高」是要求而不是巧合。
     右边只有 3 行、比左边矮，靠这一条拉齐到和左卡片一样高 */
  align-items: stretch;
}

/* ---------- 卡片 ---------- */
/* 左右两栏共用这套外观：白底 + 1px 边框 + 6px 圆角。
   不叫 .card 是因为 OverviewView 的 .card-* 是另一套（那边卡片
   要参与 flex 高度分配、内容区各自滚动），这里是普通流里的静态卡片，
   同名会让人以为两处的行为一样 */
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

/* 字段之间的 16px 由这里的 gap 给出，底部操作行和「说明」之间的间距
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
   同一个位置也用来显示提交失败的原因，只换颜色——字号、行高、
   所在的那一行高度全都不变，所以出错时卡片不会跳 */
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
}

/* ---------- 连接检查 ---------- */
$check-dot-size: 6px;
/* 圆点和状态文字之间的距离 */
$check-dot-gap: 6px;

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
   检查没通过时整块换成红的（见下面的 &--error），三处一起变：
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
}

/* ---------- 按钮 ---------- */
/* 按钮基类。和 OverviewView 里那套是同一份形状（32px 高、13px、600），
   scoped 样式不能跨文件复用，所以只能各写一份。等第三个页面也要按钮时，
   该把它提到 styles/index.scss 里，现在两处还不值得动全局 */
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  /* 不参与标题行的宽度分配：标题再长也不该把按钮压扁 */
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

  // 提交期间。按钮还是那个按钮、还是那个位置，只是点不动了——
  // 光写 cursor 不够，不压暗的话它看着仍像能点
  &:disabled {
    cursor: not-allowed;
    opacity: 0.6;
  }
}
</style>
