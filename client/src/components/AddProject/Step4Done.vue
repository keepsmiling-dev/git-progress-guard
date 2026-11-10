<template>
  <!-- 第 4 步：向导走完后的成功页。上半部分是成功反馈，中间是把刚才的配置
       复述一遍的「收据」，下面是两个出口：立刻跑一次基线审查，
       或者什么都不做、先回总览。

       项目名 / 路径 / 分支走 props，不在这里读 form：进到这一步的同时
       容器就把表单清空了（向导已经结束），读 form 会拿到空值。
       里程碑和任务数容器不知道，由这一层按 projectId 现拉 -->
  <div class="done">
    <div class="done-hero">
      <!-- 图标是装饰，读屏已经能从下面那行标题拿到信息，摘掉 aria -->
      <van-icon name="checked" size="64" class="done-icon" aria-hidden="true" />
      <h2 class="done-title">项目添加成功</h2>
      <p class="done-subtitle">
        「{{ projectName }}」已准备就绪，系统将在后台为您监控代码动态。
      </p>
    </div>

    <!-- 收据卡片：三项配置各一行，行与行之间用细线分开。
         dl / dt / dd：这三组是「标签 : 值」的关系，不是三句并列的正文 -->
    <section class="receipt">
      <dl class="receipt-list">
        <div class="receipt-row">
          <dt class="receipt-label">已连接仓库</dt>
          <!-- 路径可能很长，允许折行，不省略：这一页的作用就是让人核对 -->
          <dd class="receipt-value">
            <span class="receipt-path">{{ repoPath }}</span>
            <span class="receipt-meta">{{ branch }} 分支</span>
          </dd>
        </div>

        <div class="receipt-row">
          <dt class="receipt-label">已初始化计划</dt>
          <dd class="receipt-value">{{ planText }}</dd>
        </div>

        <div class="receipt-row">
          <dt class="receipt-label">审查方式</dt>
          <dd class="receipt-value">默认每日定时审查</dd>
        </div>
      </dl>
    </section>

    <div class="done-actions">
      <!-- 在途期间禁用，防连点：每点一次后端都会新落一条快照。
           文字不跟着换——全屏的 Loading 提示已经说明在做什么 -->
      <button
        type="button"
        class="btn btn--primary btn--lg"
        :disabled="reviewing"
        @click="handleBaselineReview"
      >
        首次基线审查
      </button>
      <button type="button" class="btn btn--ghost" @click="goOverview">返回项目总览</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { Icon as VanIcon, showLoadingToast, showToast } from 'vant'
// Vant 按需引入：组件的样式要自己带进来，同 AddProjectView.vue
import 'vant/es/icon/style/index'
/* Toast 的样式同样按需引入。外观覆盖写在文件末尾那段非 scoped 的 style 里
   （Toast 是 teleport 到 body 上的，scoped 选择器够不着它） */
import 'vant/es/toast/style/index'
import { getMilestones } from '@/api/milestones'
import { getTasks } from '@/api/tasks'
import { runReview } from '@/api/snapshots'

const props = defineProps<{
  /* 第 1 步建出来的项目 id。为 null 说明向导没走完，正常进不来——
     这时不跑审查，只把两个出口留着 */
  projectId: number | null
  /* 进第 4 步那一刻从表单里抄下来的三项。容器随后会清空表单，
     所以这三个值只能从 props 拿 */
  projectName: string
  repoPath: string
  branch: string
}>()

const router = useRouter()

/* ---------- 计划数量 ---------- */
/* 第 2 步逐条落库的计划，这里重新数一遍而不是让容器传上来：
   容器手里只有表单那四个字段，里程碑和任务挂在项目 id 下面，
   除了再拉一次没有别的来源。两个请求并行发，互不依赖 */
type PlanState = 'loading' | 'ready' | 'failed'

const planState = ref<PlanState>('loading')
const milestoneCount = ref(0)
const taskCount = ref(0)

onMounted(async () => {
  const projectId = props.projectId

  if (projectId === null) {
    planState.value = 'failed'
    return
  }

  try {
    const [milestones, tasks] = await Promise.all([
      getMilestones(projectId),
      getTasks(projectId),
    ])
    milestoneCount.value = milestones.length
    taskCount.value = tasks.length
    planState.value = 'ready'
  } catch {
    /* 数不出来不该把成功页整个弄坏：这一行降级成「读取失败」，
       两个出口照常可用。具体的错误原因在这里没有用——
       用户要做的是往下走，不是修这个请求 */
    planState.value = 'failed'
  }
})

const planText = computed(() => {
  if (planState.value === 'loading') return '正在读取…'
  if (planState.value === 'failed') return '读取失败'
  return `${milestoneCount.value} 个里程碑，${taskCount.value} 项任务`
})

/* ---------- 首次基线审查 ---------- */
const reviewing = ref(false)

async function handleBaselineReview(): Promise<void> {
  const projectId = props.projectId
  if (projectId === null || reviewing.value) return

  reviewing.value = true

  /* 一次审查含一次大模型评估，整条链路 5-10 秒。参数和 GitView 的
     手动审查同一套：duration: 0 只由 close 收掉、forbidClick 挡住连点
     （每次请求都会新落一条快照）、className 把深色块换成白底卡片 */
  const toast = showLoadingToast({
    message: '正在生成首次基线...',
    duration: 0,
    forbidClick: true,
    className: 'baseline-toast',
  })

  /* 失败原因留到 finally 之后再弹。不能写在 catch 里：
     Vant 的 Toast 只有一个实例，showToast 复用的就是上面那个对象，
     在 close 之前弹会被一起收掉，界面上什么都看不到 */
  let failure = ''

  try {
    const snapshot = await runReview(projectId)
    /* 采集失败也是 201 + 一条 status='failed' 的快照，Promise 照样 resolve
       （见 api/snapshots.ts）。光看没抛错会把失败当成功跳走，
       那样详情页上只会多出一条失败记录，用户不知道刚才是哪一步出的问题 */
    if (snapshot.status === 'failed') {
      failure = snapshot.error_message || '采集失败，未能生成基线'
    }
  } catch (err) {
    /* 非 Error 的兜底同样给一句人话，免得渲染出 "undefined" */
    failure = err instanceof Error && err.message ? err.message : '审查失败'
  } finally {
    /* 放 finally 而不是各分支各写一句：duration 是 0，
       漏掉任何一条路径，这个带 forbidClick 的遮罩就永远盖在页面上 */
    toast.close()
    reviewing.value = false
  }

  if (failure !== '') {
    /* 停在这一页，不跳走：让用户看清失败原因，再自己决定回总览还是重试。
       「返回项目总览」按钮一直在，失败不会把用户困在这里 */
    showToast({ message: failure, className: 'baseline-toast' })
    return
  }

  /* 详情页的地址是 /projects/:id，MainLayout 会把它同步回 store 的当前项目 */
  await router.push(`/projects/${projectId}`)
}

/* 不跑审查，直接离开。和容器里「取消」的去向保持一致 */
function goOverview(): void {
  void router.push('/overview')
}
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

/* ---------- 整体 ---------- */
/* 竖排居中。min-height 而不是 height：内容（收据 + 两个按钮）在窄屏上
   比 80vh 还高时照常撑开，不裁不滚 */
.done {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 24px;
  min-height: 80vh;
}

/* ---------- 成功标识 ---------- */
.done-hero {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  /* 副标题是一句整话，窄屏下折行时居中比左对齐更像「一句话」 */
  text-align: center;
}

/* 颜色走 CSS 而不是给 van-icon 传 color 属性：和页面其他绿色同一处可取。
   字号由 size 属性给（64），这里不重复写 */
.done-icon {
  color: $color-success;
}

.done-title {
  /* h2 默认有 margin */
  margin: 0;
  font-size: 24px;
  font-weight: 600;
  color: $color-success;
}

.done-subtitle {
  margin: 0;
  max-width: 480px;
  font-size: 13px;
  line-height: 1.6;
  color: $color-text-secondary;
}

/* ---------- 收据卡片 ---------- */
/* 白底 + 1px 边框 + 6px 圆角，和前面几步的卡片同一套外观。
   宽度封在 480px：再宽的话「标签 : 值」中间空出一大段，读起来断开 */
.receipt {
  width: 100%;
  max-width: 480px;
  padding: 8px 20px;
  text-align: left;
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;
}

.receipt-list {
  /* dl 的浏览器默认值 */
  margin: 0;
}

/* 一行 = 左边标签、右边值。align-items: baseline 让长路径折行时，
   标签仍然和第一行文字对齐，而不是落到整块的中线上 */
.receipt-row {
  display: flex;
  align-items: baseline;
  gap: 16px;
  padding: 12px 0;

  /* 分割线只画在有上一行的那一行上，首尾都不留线 */
  & + & {
    border-top: 1px solid $color-border;
  }
}

.receipt-label {
  /* 三个标签最长四个字，96px 放得下；不参与收缩，值再长也不压它 */
  flex: 0 0 auto;
  width: 96px;
  font-size: 13px;
  color: $color-text-secondary;
}

.receipt-value {
  flex: 1;
  /* dd 默认有 margin-left，不清掉标签和值的 16px 间距会变成两道 */
  margin: 0;
  min-width: 0;
  font-size: 13px;
  line-height: 1.6;
  color: $color-text-primary;
  /* 路径里没有空格，不给这一条它不会折，会顶破卡片 */
  overflow-wrap: anywhere;
}

/* 分支名跟在路径后面，灰色小字。单独一个 span 而不是拼进上面那句，
   两者层次不同：路径是「连上了哪儿」，分支是它的一个属性 */
.receipt-meta {
  margin-left: 6px;
  font-size: 12px;
  color: $color-text-secondary;
}

/* ---------- 两个出口 ---------- */
/* 上主下次：主按钮在上、字大一号，次按钮在下、白底灰边 */
.done-actions {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
}

/* 按钮基类。和其他几个步骤里那份是同一种形状（scoped 不能跨文件复用），
   这里用到 --ghost / --primary / --lg 三档 */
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

  // 主按钮放大一档：这一页只有两个动作，主的那一个该比别处的按钮更显眼
  &--lg {
    height: 44px;
    padding: 0 32px;
    font-size: 15px;
  }

  &:disabled {
    cursor: not-allowed;
    opacity: 0.6;
  }
}

/* ---------- 移动端（≤768px） ---------- */
@media (max-width: $breakpoint-md) {
  /* 80vh 在手机上会被上面的标题和步骤条挤成一大片空白，
     改成按内容排 */
  .done {
    min-height: auto;
    padding: 24px 0;
  }

  /* 按钮铺满整行、触控目标 ≥ 44px（CLAUDE.md 第六点五节）。
     --lg 那档本来就是 44px，这里把次按钮也拉齐 */
  .done-actions {
    width: 100%;
  }

  .btn {
    width: 100%;
    min-height: 44px;
  }

  /* 标签列收窄，给路径多留一点宽度 */
  .receipt-label {
    width: 80px;
  }
}
</style>

<!-- 基线审查的两种提示（在途的 Loading、失败时的纯文字）。
     这一段不写 scoped：Toast 是 teleport 到 body 上的，scoped 选择器
     要求节点带本组件的 data-v 属性，弹到 body 上的那一块没有，
     永远匹配不上。类名带 baseline 前缀，不会波及页面上的其他元素。
     （样式本身按需引入，见 script 顶部的 vant/es/toast/style） -->
<style lang="scss">
@use '@/styles/variables' as *;

/* 和 GitView 的 review-toast 同一套外观：白底、细边框、主文字色。
   选择器写成 .van-toast.xxx（两个类）而不是单独的 .baseline-toast：
   Vant 的 .van-toast 也是单类，谁覆盖谁取决于样式注入的先后，
   那样会在打包顺序变化时悄悄失效 */
.van-toast.baseline-toast {
  --van-toast-background: #{$color-bg-page};
  --van-toast-text-color: #{$color-text-primary};
  --van-toast-loading-icon-color: #{$color-primary};

  /* 默认是 88×88 的方块，提示文案塞进去要折成好几行。
     改由文字撑开，只给一个上限：窄屏下不超过一屏宽减两侧留白 */
  width: max-content;
  max-width: min(300px, calc(100vw - 48px));
  min-height: 0;
  padding: 16px 20px;
  font-size: 13px;
  line-height: 1.5;
  color: $color-text-primary;
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;
}
</style>
