<template>
  <!-- 设置页。「定时审查」和「提醒阈值」两张卡片已接项目级配置
       （GET / PUT /api/projects/:id），其余卡片仍是 script 里的假数据常量，
       控件不绑事件、不调接口，Tab 也还没接锚点滚动。
       字段的通用结构（label + 小字说明 + 控件）见 style 里的 .field -->

  <div class="settings">
    <!-- ---------- 标题区 ---------- -->
    <header class="page-header">
      <!-- 第一行：左标题、右按钮，两端对齐（同 OverviewView / PlanView / GitView） -->
      <div class="page-header-row">
        <h1 class="page-title">设置</h1>

        <!-- 平台集成 Tab 有自己的保存入口，这里的「保存更改」只属于
             项目级配置，切过去就收起来，免得看成一个按钮能存两样东西 -->
        <div v-if="activeTab !== 'platform'" class="page-header-actions">
          <!-- 保存结果就地显示在按钮左边，不用 Toast：
               这一页只有一处提交入口，写在这里不会被别的提示挤掉 -->
          <span v-if="saveError" class="save-status save-status--error">
            {{ saveError }}
          </span>
          <span v-else-if="saveMessage" class="save-status">{{ saveMessage }}</span>

          <!-- 「保存更改」是整页唯一的提交入口。加载中 / 保存在途时禁用：
               配置还没读回来就保存，会用默认值把库里的值盖掉 -->
          <button
            type="button"
            class="btn btn--primary"
            :disabled="loading || saving || !!loadError"
            @click="handleSave"
          >
            {{ saving ? '保存中…' : '保存更改' }}
          </button>
        </div>
      </div>

      <!-- 第二行：副标题。当前项目固定为 1（M1 单项目占位，同 GitView /
           项目计划页），项目名和配置都从这个项目的接口数据来。
           平台授权是账号级的，副标题要跟着说清楚它不随项目变 -->
      <p v-if="activeTab === 'platform'" class="page-subtitle">
        全局平台账号凭证。授权一次，所有项目复用；Token 加密保存在本机。
      </p>
      <p v-else-if="loadError" class="page-subtitle page-subtitle--error">
        读取项目配置失败：{{ loadError }}
      </p>
      <p v-else class="page-subtitle">
        项目级审查计划与数据范围。当前项目：{{ projectName || '加载中…' }}。
      </p>
    </header>

    <!-- ---------- Tab 栏 ---------- -->
    <!-- 下划线是 .tab--active 的 ::after，不是这个容器的 border-bottom：
           容器上那条 1px 灰线是三个 Tab 共用的分割线，贯穿整宽，
           蓝色的激活下划线压在它上面（见 style 里的 bottom: -1px）。
           和项目计划页的 .tabs 是同一套外观 -->
    <div class="tabs">
      <!-- 前三个 Tab 仍然指向同一屏项目级配置（还没拆成三块内容），
           「平台集成」是真正独立的一屏，点它整块换掉。
           切换走 activeTab，不做锚点滚动：两屏的内容互斥，滚过去也没有东西 -->
      <button
        v-for="tab in tabs"
        :key="tab.name"
        type="button"
        class="tab"
        :class="{ 'tab--active': activeTab === tab.name }"
        @click="selectTab(tab.name)"
      >
        {{ tab.label }}
      </button>
    </div>

    <!-- ---------- 两栏区 ---------- -->
    <!-- 左右 7 : 4.5，两栏各自是纵向排列的卡片列，列间距 16px（同详情页）。
         卡片的类名（xxx-card）现在还没有各自的样式规则，留着是给
         「以后某一张要单独调」用的；卡片的几何全由 .block 一处定 -->
    <div v-if="activeTab !== 'platform'" class="two-columns">
      <!-- ========== 左栏 ========== -->
      <div class="left-column">
        <!-- ---------- 定时审查 ---------- -->
        <section class="block scheduled-review-card">
          <header class="card-header">
            <h2 class="card-title">定时审查</h2>
          </header>

          <div class="card-body">
            <!-- 频率和执行时间并排：两者是同一次定时设置的两个参数
                 （什么节奏、几点跑），并排读起来是一句话。
                 左右各占一半，不按内容宽窄分——两个控件的宽度不齐
                 会让下一行的「项目时区」看起来是另一种字段 -->
            <div class="field-row">
              <div class="field">
                <label class="field-label" for="settings-frequency">频率</label>
                <select
                  id="settings-frequency"
                  v-model="frequency"
                  class="field-control"
                >
                  <option
                    v-for="option in frequencyChoices"
                    :key="option.value"
                    :value="option.value"
                  >
                    {{ option.label }}
                  </option>
                </select>
              </div>

              <div class="field">
                <label class="field-label" for="settings-run-time">执行时间</label>
                <!-- 用浏览器原生的时间选择器：它只产 00:00–23:59 的合法值
                     （或空串），不可能输入 09:66，也就不需要正则校验和错误提示。
                     外观靠下面的样式和旁边的下拉框对齐 -->
                <input
                  id="settings-run-time"
                  v-model="runTime"
                  class="field-control"
                  type="time"
                  :disabled="frequency === 'custom'"
                />
              </div>
            </div>

            <!-- 项目时区独占一行：它的取值是「城市 · UTC+08:00」这种长串，
                 和旁边挤一半会截断。
                 时区跟着项目走，这一页只展示、不提供修改 -->
            <div class="field">
              <label class="field-label" for="settings-timezone">项目时区</label>
              <select id="settings-timezone" class="field-control" disabled>
                <option>{{ timezoneText }}</option>
              </select>
            </div>

            <!-- 开关类字段是横排：左边 label + 小字说明，右边开关。
                 两段文字是一组的（后者在解释前者），所以包成一个 .field-text -->
            <div class="field field--switch">
              <div class="field-text">
                <div class="field-label">启用定时审查</div>
                <div class="field-hint">应用运行时按计划执行</div>
              </div>
              <van-switch v-model="scheduleEnabled" />
            </div>

            <div class="field field--switch">
              <div class="field-text">
                <div class="field-label">错过时补跑一次</div>
                <div class="field-hint">应用关闭或电脑休眠后，在下次启动时执行</div>
              </div>
              <van-switch :model-value="catchUpEnabled" />
            </div>
          </div>
        </section>

        <!-- ---------- 提醒阈值 ---------- -->
        <section class="block threshold-card">
          <header class="card-header">
            <h2 class="card-title">提醒阈值</h2>
          </header>

          <div class="card-body">
            <!-- 两个数字框并排，理由同「频率 / 执行时间」：都是「多少天」。
                 用 input[type=number] 而不是设计稿里的下拉：阈值要允许
                 用户自己填天数（FR-12），下拉只能选几个预设值 -->
            <div class="field-row">
              <div class="field">
                <label class="field-label" for="settings-milestone-lead">
                  里程碑提前提醒
                </label>
                <div class="field-with-suffix">
                  <input
                    id="settings-milestone-lead"
                    v-model.number="milestoneReminderDays"
                    class="field-control"
                    type="number"
                    min="1"
                    step="1"
                  />
                  <span class="field-suffix">天</span>
                </div>
              </div>

              <div class="field">
                <label class="field-label" for="settings-stale-task">
                  任务未更新提醒
                </label>
                <div class="field-with-suffix">
                  <input
                    id="settings-stale-task"
                    v-model.number="taskStaleDays"
                    class="field-control"
                    type="number"
                    min="1"
                    step="1"
                  />
                  <span class="field-suffix">天</span>
                </div>
              </div>
            </div>

            <div class="field field--switch">
              <div class="field-text">
                <div class="field-label">审查失败提醒</div>
                <div class="field-hint">关掉后，采集失败只记进审查历史，不再提醒</div>
              </div>
              <van-switch v-model="reviewFailedReminder" />
            </div>
          </div>
        </section>
      </div>

      <!-- ========== 右栏 ========== -->
      <aside class="right-column">
        <!-- ---------- AI 数据范围 ---------- -->
        <section class="block ai-data-range-card">
          <header class="card-header">
            <h2 class="card-title">AI 数据范围</h2>
          </header>

          <div class="card-body">
            <!-- 独占一行，理由同项目时区：取值是长串 -->
            <div class="field">
              <label class="field-label" for="settings-api-mode">服务方式</label>
              <select id="settings-api-mode" class="field-control">
                <option
                  v-for="option in apiModeOptions"
                  :key="option"
                  :selected="option === apiMode"
                >
                  {{ option }}
                </option>
              </select>
            </div>

            <!-- 四行开关是这一页最需要交代清楚的一处：它们决定哪些数据会离开本机
                 （铁律 8）。所以每一行都配了小字说明，而不是只留一个开关标签——
                 关着的两项写的是「默认不发送」「默认不连接远端」，
                 说的是默认值，不是当前被谁改过 -->
            <div class="field field--switch">
              <div class="field-text">
                <div class="field-label">任务与里程碑</div>
                <div class="field-hint">用于对照计划与完成标准</div>
              </div>
              <van-switch :model-value="shareTasks" />
            </div>

            <div class="field field--switch">
              <div class="field-text">
                <div class="field-label">Git 元数据和文件名</div>
                <div class="field-hint">提交 ID、时间、文件名与变更统计</div>
              </div>
              <van-switch :model-value="shareGitMeta" />
            </div>

            <div class="field field--switch">
              <div class="field-text">
                <div class="field-label">完整代码内容</div>
                <div class="field-hint">默认不发送</div>
              </div>
              <van-switch :model-value="shareCode" />
            </div>

            <div class="field field--switch">
              <div class="field-text">
                <div class="field-label">远端仓库状态</div>
                <div class="field-hint">默认不连接远端</div>
              </div>
              <van-switch :model-value="shareRemote" />
            </div>
          </div>
        </section>

        <!-- ---------- 历史记录 ---------- -->
        <section class="block history-record-card">
          <header class="card-header">
            <h2 class="card-title">历史记录</h2>
          </header>

          <div class="card-body">
            <div class="field">
              <label class="field-label" for="settings-retention">保留期限</label>
              <select id="settings-retention" class="field-control">
                <option
                  v-for="option in retentionOptions"
                  :key="option"
                  :selected="option === retention"
                >
                  {{ option }}
                </option>
              </select>
            </div>

            <!-- 导出的对象不是「这一页的设置」，所以这里没做成下拉，
                 而是一个动作：说明写清导出的内容，右侧给按钮。
                 样式上仍套 .field--switch 那套几何（左说明 + 右侧动作），
                 免得为一行按钮另起一种排版 -->
            <div class="field field--switch">
              <div class="field-text">
                <div class="field-label">导出审查记录</div>
                <div class="field-hint">包含快照、结论与用户反馈</div>
              </div>
              <button type="button" class="btn btn--ghost">导出</button>
            </div>
          </div>
        </section>
      </aside>
    </div>

    <!-- ---------- 平台集成（FR-13） ---------- -->
    <!-- 整屏一张卡片，不套 .two-columns：授权列表本来就窄，
         再按 7:4.5 拆成两栏，右边的表单会被压成一条 -->
    <section v-else class="block credentials-card">
      <header class="card-header">
        <h2 class="card-title">平台账号授权</h2>
        <!-- 新增入口只在「还有没授权的平台」时出现：三个平台都授权过了，
             再点只会打开一个保存即覆盖的表单，不如不给 -->
        <button
          v-if="!credentialFormVisible && availablePlatforms.length > 0"
          type="button"
          class="btn btn--ghost"
          @click="startCreateCredential"
        >
          添加授权
        </button>
      </header>

      <div class="card-body">
        <div v-if="credentialsLoading" class="platform-state">正在读取授权…</div>

        <div v-else-if="credentialsError" class="platform-state platform-state--error">
          <span>读取授权失败：{{ credentialsError }}</span>
          <button type="button" class="text-button" @click="loadCredentials">重试</button>
        </div>

        <template v-else>
          <ul v-if="credentials.length > 0" class="credential-list">
            <!-- 一行 = 平台 / 账号名 / 状态标 / 操作。账号名由后端验证后写入，
                 三个平台都支持。标签跟着账号名走：只有真拿到 username 才算
                 「已授权」，没有账号名的老行只能是灰色的「未授权」——
                 绿色标签是给人看的结论，不能对一行没验证过的数据也亮着 -->
            <li v-for="item in credentials" :key="item.id" class="credential-row">
              <div class="credential-identity">
                <span class="credential-platform">{{ platformLabel(item.platform) }}</span>
                <span class="credential-account">{{ item.account_name || '账号未验证' }}</span>
              </div>

              <span
                v-if="item.account_name"
                class="credential-badge"
              >已授权</span>
              <span v-else class="credential-badge credential-badge--muted">未授权</span>

              <div class="credential-actions">
                <button type="button" class="text-button" @click="startReauthCredential(item)">
                  重新授权
                </button>
                <button
                  type="button"
                  class="text-button text-button--danger"
                  :disabled="removingId === item.id"
                  @click="removeCredential(item)"
                >
                  {{ removingId === item.id ? '移除中…' : '移除' }}
                </button>
              </div>
            </li>
          </ul>

          <!-- 没有授权时直接展开表单：空页面上只剩一个「添加授权」按钮，
               用户还得再点一次才看到能填什么 -->
          <form
            v-if="credentialFormVisible"
            class="credential-form"
            @submit.prevent="handleCredentialSave"
          >
            <div class="field">
              <label class="field-label" for="credential-platform">平台</label>
              <!-- 重新授权时锁住平台：这一次提交会覆盖该平台的那一行，
                   允许改选的话，用户以为在改 GitHub，实际新存了一个 GitLab -->
              <select
                id="credential-platform"
                v-model="credentialForm.platform"
                class="field-control"
                :disabled="credentialSaving || editingPlatform !== null"
              >
                <option
                  v-for="option in PLATFORM_OPTIONS"
                  :key="option.value"
                  :value="option.value"
                >
                  {{ option.label }}
                </option>
              </select>
            </div>

            <!-- 没有「账号名」输入框：填什么都证明不了 Token 属于谁。
                 保存后由后端请求远端拿真实 username 存进 account_name -->

            <div class="field">
              <label class="field-label" for="credential-token">Personal Access Token</label>
              <!-- 密码框 + autocomplete="new-password"：浏览器不拿它去填别的表单，
                   也不把值留在历史里 -->
              <input
                id="credential-token"
                v-model="credentialForm.token"
                class="field-control"
                type="password"
                placeholder="保存后不再显示"
                autocomplete="new-password"
                :disabled="credentialSaving"
              />
              <p class="field-hint">
                Token 加密保存在本机，不会显示在页面上，也不会进入发给 AI 的数据。
              </p>
            </div>

            <p v-if="credentialFormError" class="form-error" role="alert">
              {{ credentialFormError }}
            </p>

            <div class="form-actions">
              <button
                type="button"
                class="btn btn--ghost"
                :disabled="credentialSaving"
                @click="cancelCredentialForm"
              >
                取消
              </button>
              <!-- 保存期间按钮文案就是进度提示：这一趟要拿 Token 去问远端，
                   几秒没反应用户会以为没点上，容易重复提交 -->
              <button type="submit" class="btn btn--primary" :disabled="credentialSaving">
                {{
                  credentialSaving
                    ? `正在向 ${platformLabel(credentialForm.platform)} 验证…`
                    : '保存并测试连接'
                }}
              </button>
            </div>
          </form>
        </template>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
/* Vant 按需引入：组件的样式要自己带进来，同 MainLayout.vue / GitView.vue。
   开关用 van-switch（移动端和桌面端同一套组件，靠尺寸和媒体查询适配） */
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Switch as VanSwitch, showToast } from 'vant'
import 'vant/es/switch/style/index'
/* Toast 是 teleport 到 body 上的，外观覆盖写在文件末尾那段非 scoped 的
   style 里（同 Step1Connect 的做法） */
import 'vant/es/toast/style/index'
import { getProjects, updateProject } from '@/api/projects'
import {
  deleteCredential,
  getCredentials,
  saveCredential,
  type PlatformCredential,
  type PlatformId,
} from '@/api/settings'
import { useProjectStore } from '@/stores/project'

/* ---------- Tab ---------- */
/* Tab 名用英文标识符存、中文放 label，界面只展示 label
   （同 CLAUDE.md 铁律 10 的做法，也同项目计划页）。
   不直接拿中文当判断条件——文案一改，比较就静默失效 */
type TabName = 'plan' | 'scope' | 'reminder' | 'platform'

interface SettingsTab {
  name: TabName
  label: string
}

const tabs: SettingsTab[] = [
  { name: 'plan', label: '审查计划' },
  { name: 'scope', label: '数据范围' },
  { name: 'reminder', label: '提醒规则' },
  { name: 'platform', label: '平台集成' },
]

/* 前三个 Tab 目前共用同一屏项目级配置（还没拆成三块内容），
   「平台集成」是独立的一屏。改成 ref 是因为终于有真正会改变它的交互了 */
const route = useRoute()
const router = useRouter()

const TAB_NAMES: TabName[] = ['plan', 'scope', 'reminder', 'platform']

/* 从添加项目页的「去设置页面配置 Token」跳过来时带 ?tab=platform
   （见 Step1Connect 的 goSettings），直接停在平台集成那一屏。
   非法值一律落回审查计划，免得地址里随便写个 tab=xx 就把内容弄成空白 */
function initialTab(): TabName {
  const raw = route.query.tab
  const value = Array.isArray(raw) ? raw[0] : raw
  if (typeof value === 'string' && (TAB_NAMES as string[]).includes(value)) {
    return value as TabName
  }
  return 'plan'
}

const activeTab = ref<TabName>(initialTab())

/* 切 Tab 时同步地址上的 query：刷新后还停在同一个 Tab，
   而不是回到默认的审查计划。plan 是默认值，不写进地址 */
function selectTab(name: TabName): void {
  activeTab.value = name
  const query = { ...route.query }
  if (name === 'plan') {
    delete query.tab
  } else {
    query.tab = name
  }
  void router.replace({ query })
}

/* ---------- 当前项目 ---------- */
/* 项目 id 从地址的 /projects/:id 取，store 只做兜底。
   改配置前一定读的是地址里那个项目的记录 */
const projectStore = useProjectStore()
const projectId = computed(() => Number(route.params.id) || projectStore.currentProjectId)

/* 和 projects.cron_expression 的列默认值一致。列允许 NULL，
   调用方也允许传空，这里兜住 */
const DEFAULT_CRON_EXPRESSION = '0 9 * * 1-5'

/* ---------- 定时审查（GET / PUT /api/projects/:id） ---------- */

/* 三个频率选项。中文 label、英文标识符、cron 的星期字段写在一处：
   下拉选项、拼 cron、把库里的 cron 拆回表单，三处都从这张表读，
   加一个频率只改这里，不会出现「拼的时候用 1，拆的时候不认 1」 */
const FREQUENCIES = [
  { value: 'weekdays', label: '每个工作日', dayOfWeek: '1-5' },
  { value: 'daily', label: '每天', dayOfWeek: '*' },
  { value: 'weekly', label: '每周（周一）', dayOfWeek: '1' },
] as const

type FrequencyValue = (typeof FREQUENCIES)[number]['value']

/* custom：库里存的是这三种之外的自定义表达式，原样保留不覆盖 */
type FrequencyKey = FrequencyValue | 'custom'

interface FrequencyOption {
  value: FrequencyKey
  label: string
}

const frequencyOptions: FrequencyOption[] = FREQUENCIES.map(
  ({ value, label }) => ({ value, label })
)

const projectName = ref('')
/* 界面开关是 boolean，库里是 0 / 1（SQLite 没有布尔类型），
   读回来的那一刻转换一次，模板里不再处理 */
const scheduleEnabled = ref(false)
const frequency = ref<FrequencyKey>('weekdays')
const runTime = ref('09:00')
const timezone = ref('')
/* 自定义表达式。非空时频率下拉多出「自定义」一项并选中它，
   避免这一页把一个界面表达不了的 cron 悄悄改成某个预设频率 */
const customCron = ref('')

/* 提醒阈值（GET / PUT /api/projects/:id）。
   数字框清空时 v-model.number 给回空串而不是数字，所以类型是 number | string，
   保存前统一走 parseDays 校验 */
const milestoneReminderDays = ref<number | string>(7)
const taskStaleDays = ref<number | string>(5)
const reviewFailedReminder = ref(true)

/* loading 初值给 true：请求在 onMounted 里发，组件挂载后到数据回来之前
   会先渲染一次，初值给 false 的话那一次表单会闪一下默认值 */
const loading = ref(true)
const loadError = ref('')
const saving = ref(false)
/* 保存结果。成功和失败分开存，界面按优先级显示一种 */
const saveMessage = ref('')
const saveError = ref('')

/* 频率下拉的候选项。自定义时临时追加一项，label 带上原始表达式，
   否则用户只看「自定义」三个字，不知道库里到底存的是什么 */
const frequencyChoices = computed<FrequencyOption[]>(() => {
  if (!customCron.value) return frequencyOptions
  return [
    ...frequencyOptions,
    { value: 'custom', label: `自定义（${customCron.value}）` },
  ]
})

/* 频率 + 执行时间最终只对应一个 cron 表达式，保存的就是它。
   时间留空时是空串，保存时据此拦下（原生时间框不会给出非法值） */
const cronExpression = computed(() => buildCron(runTime.value, frequency.value))

/* 时区串带上 UTC 偏移一起显示：光有城市名，看的人还得自己换算
   （铁律 9：时间存 UTC，界面按项目时区展示） */
const timezoneText = computed(() => formatTimezone(timezone.value))

/* 小时 / 分钟必须是两位数：09:00 而不是 9:0 */
function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

/* 阈值天数：必须是 >= 1 的整数。空串（清空输入框）、0、负数、小数都算无效。
   后端（projects.ts 的 PUT）也按同一口径校验，两边各拦一次：
   前端给即时提示，后端防绕过界面直接调接口 */
function parseDays(value: number | string): number | null {
  if (typeof value === 'string' && value.trim() === '') return null
  const days = Number(value)
  return Number.isInteger(days) && days >= 1 ? days : null
}

/* 把「频率 + 时间」拼成标准的五段 cron：分 时 日 月 星期。
   比如：
     09:00 + 每个工作日 → "0 9 * * 1-5"
     09:00 + 每天       → "0 9 * * *"
     14:30 + 每周（周一）→ "30 14 * * 1"
   不用让用户自己填表达式：这一页的输入是两个普通控件。
   时间由原生时间框给出，非空时必定是合法的 HH:mm，这里只需挡空值 */
function buildCron(time: string, kind: FrequencyKey): string {
  if (kind === 'custom') return customCron.value
  if (!time) return ''

  const option = FREQUENCIES.find((item) => item.value === kind)
  if (!option) return ''

  const [hour = '0', minute = '0'] = time.split(':')
  /* Number() 去掉前导零：库里存 "0 9 * * 1-5"，不是 "00 09 * * 1-5" */
  return `${Number(minute)} ${Number(hour)} * * ${option.dayOfWeek}`
}

/* buildCron 的反向：把库里读到的表达式拆回频率和执行时间。
   判据同样来自 FREQUENCIES：日 / 月必须是 *，星期字段必须正好等于
   某个选项的 dayOfWeek。其余（每 5 分钟、具体日期等）返回 null，
   由调用方按「自定义」原样保留 */
function parseCron(
  expression: string
): { frequency: FrequencyValue; time: string } | null {
  const parts = expression.trim().split(/\s+/)
  if (parts.length !== 5) return null

  const [minute = '', hour = '', dayOfMonth = '', month = '', dayOfWeek = ''] =
    parts
  if (dayOfMonth !== '*' || month !== '*') return null
  if (!/^\d{1,2}$/.test(minute) || !/^\d{1,2}$/.test(hour)) return null

  const minuteNumber = Number(minute)
  const hourNumber = Number(hour)
  if (minuteNumber > 59 || hourNumber > 23) return null

  const option = FREQUENCIES.find((item) => item.dayOfWeek === dayOfWeek)
  if (!option) return null

  return {
    frequency: option.value,
    time: `${pad2(hourNumber)}:${pad2(minuteNumber)}`,
  }
}

/* 把接口返回的表达式写进表单状态 */
function applyExpression(value: string | null): void {
  const expression = value?.trim() || DEFAULT_CRON_EXPRESSION
  const parsed = parseCron(expression)

  if (parsed) {
    frequency.value = parsed.frequency
    runTime.value = parsed.time
    customCron.value = ''
    return
  }

  frequency.value = 'custom'
  customCron.value = expression
}

/* "Asia/Shanghai" → "Asia/Shanghai · UTC+08:00"。
   偏移每次都按「现在」算：夏令时地区夏天的偏移和冬天不一样，
   写死成一张时区表迟早会过期 */
function formatTimezone(zone: string): string {
  if (!zone) return '—'

  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      timeZoneName: 'shortOffset',
    }).formatToParts(new Date())
    const offset = parts.find((part) => part.type === 'timeZoneName')?.value ?? ''

    /* 浏览器给的是 GMT+8 / GMT+05:30 / GMT 这几种写法 */
    if (offset === 'GMT') return `${zone} · UTC+00:00`
    const match = offset.match(/^GMT([+-])(\d{1,2})(?::(\d{2}))?$/)
    if (!match) return zone

    const [, sign, hours = '00', minutes = '00'] = match
    return `${zone} · UTC${sign}${hours.padStart(2, '0')}:${minutes}`
  } catch {
    /* 时区名非法时 Intl 直接抛 RangeError。下拉里原样显示，
       不把整页拖垮——这一项本来也不允许在这一页修改 */
    return zone
  }
}

/* ---------- 加载 / 保存 ---------- */
async function load(): Promise<void> {
  loading.value = true
  try {
    /* 没有 GET /api/projects/:id，取全量再筛（同 DetailView） */
    const all = await getProjects()
    const project = all.find((item) => item.id === projectId.value) ?? null

    if (!project) {
      loadError.value = `项目 ${projectId.value} 不存在`
      return
    }

    projectName.value = project.name
    timezone.value = project.timezone
    /* 0 / 1 → boolean。只认 1，其余（0、NULL）都当关 */
    scheduleEnabled.value = project.auto_review_enabled === 1
    applyExpression(project.cron_expression)
    /* 阈值列是 NOT NULL 且建表时有默认值，老库也已经 ALTER 补过，
       这里拿到的必定是数字；仍然用 ?? 兜一层，防止读到旧版本后端 */
    milestoneReminderDays.value = project.milestone_reminder_days ?? 7
    taskStaleDays.value = project.task_stale_days ?? 5
    reviewFailedReminder.value = project.review_failed_reminder_enabled !== 0
    loadError.value = ''
  } catch (err) {
    loadError.value = err instanceof Error ? err.message : String(err)
  } finally {
    loading.value = false
  }
}

async function handleSave(): Promise<void> {
  /* 配置没读回来就不能保存：表单里是默认值，PUT 会把库里的值盖成默认值 */
  if (loading.value || saving.value || loadError.value) return

  saveMessage.value = ''
  saveError.value = ''

  const expression = cronExpression.value
  if (!expression) {
    saveError.value = '请选择执行时间'
    return
  }

  /* 阈值先校验再发请求：不清空、不小于 1。同样在按钮左边给出原因，
     和「请选择执行时间」走同一条提示路径 */
  const milestoneDays = parseDays(milestoneReminderDays.value)
  if (milestoneDays === null) {
    saveError.value = '里程碑提前提醒需要填写不小于 1 的整数天数'
    return
  }

  const staleDays = parseDays(taskStaleDays.value)
  if (staleDays === null) {
    saveError.value = '任务未更新提醒需要填写不小于 1 的整数天数'
    return
  }

  saving.value = true
  try {
    /* 只发改动的两栏。后端收到 timezone 以外的定时字段会重载调度器，
       下一次触发就用新的 cron */
    const updated = await updateProject(projectId.value, {
      auto_review_enabled: scheduleEnabled.value ? 1 : 0,
      cron_expression: expression,
      milestone_reminder_days: milestoneDays,
      task_stale_days: staleDays,
      review_failed_reminder_enabled: reviewFailedReminder.value ? 1 : 0,
    })

    /* 用响应回写表单：后端会做 trim 之类的处理，以后端为准，
       避免界面上显示的和库里存的不一致 */
    scheduleEnabled.value = updated.auto_review_enabled === 1
    applyExpression(updated.cron_expression)
    milestoneReminderDays.value = updated.milestone_reminder_days ?? 7
    taskStaleDays.value = updated.task_stale_days ?? 5
    reviewFailedReminder.value = updated.review_failed_reminder_enabled !== 0
    saveMessage.value = '已保存'
  } catch (err) {
    saveError.value = err instanceof Error ? err.message : String(err)
  } finally {
    saving.value = false
  }
}

/* 当前项目变了就重读配置。immediate 同时顶替首屏加载 */
watch(projectId, () => void load(), { immediate: true })

/* ---------- 平台集成（FR-13） ---------- */
/* Token 是账号级的（platform_credentials 表），所以这一块不读 projectId，
   也不跟着项目切换重新加载。接口只回展示字段，密文和明文都不经过前端 */

const PLATFORM_OPTIONS: { value: PlatformId; label: string }[] = [
  { value: 'github', label: 'GitHub' },
  { value: 'gitlab', label: 'GitLab' },
  { value: 'gitee', label: 'Gitee' },
]

/* 后端存的是英文枚举（铁律 10），界面在这里映射中文名。
   认不出的值原样显示，不吞掉——将来后端加了平台，界面至少看得见 */
function platformLabel(platform: string): string {
  return (
    PLATFORM_OPTIONS.find((option) => option.value === platform)?.label ??
    platform
  )
}

const credentials = ref<PlatformCredential[]>([])
const credentialsLoading = ref(true)
const credentialsError = ref('')

/* 表单显隐：没有授权时自动展开（见 loadCredentials），
   「重新授权」也从这里打开 */
const credentialFormVisible = ref(false)
/* 正在重新授权的平台；null 表示新增。用来锁住平台下拉——
   这一次提交会覆盖该平台那一行，允许改选就成了「悄悄新增另一个平台」 */
const editingPlatform = ref<PlatformId | null>(null)

const credentialForm = ref({
  platform: 'github' as PlatformId,
  token: '',
})
const credentialFormError = ref('')
const credentialSaving = ref(false)
const removingId = ref<number | null>(null)

/* 还没授权的平台：决定「添加授权」显不显示、新表单默认选哪个。
   三个都授权过就没什么可新增的了，只剩每行的「重新授权」 */
const availablePlatforms = computed(() =>
  PLATFORM_OPTIONS.filter(
    (option) =>
      !credentials.value.some((item) => item.platform === option.value)
  )
)

async function loadCredentials(): Promise<void> {
  credentialsLoading.value = true
  credentialsError.value = ''
  try {
    credentials.value = await getCredentials()
    /* 一条都没有就把表单摊开：空页面上只留一个「添加授权」按钮，
       用户还得再点一次才知道这里能填什么 */
    if (credentials.value.length === 0) {
      startCreateCredential()
    }
  } catch (err) {
    credentialsError.value = err instanceof Error ? err.message : String(err)
  } finally {
    credentialsLoading.value = false
  }
}

function resetCredentialForm(platform: PlatformId): void {
  credentialForm.value = { platform, token: '' }
  credentialFormError.value = ''
  editingPlatform.value = null
  credentialFormVisible.value = true
}

function startCreateCredential(): void {
  /* 默认选第一个没授权的平台；全都授权过了（理论上按钮已隐藏）
     退回 github，保存就是覆盖它 */
  const firstFree = availablePlatforms.value[0]?.value ?? 'github'
  resetCredentialForm(firstFree)
}

function startReauthCredential(item: PlatformCredential): void {
  resetCredentialForm(item.platform)
  editingPlatform.value = item.platform
  /* 只带出平台。Token 后端只存密文，前端根本拿不到，必须重新粘一次；
     账号名也不用带——验证通过后由远端返回，填了反而会误导用户
     以为可以改它 */
}

function cancelCredentialForm(): void {
  credentialFormVisible.value = false
  editingPlatform.value = null
  /* 取消也把 Token 清掉：明文没有理由在内存里多留一份 */
  credentialForm.value.token = ''
  credentialFormError.value = ''
}

async function handleCredentialSave(): Promise<void> {
  if (credentialSaving.value) return

  const token = credentialForm.value.token.trim()
  if (!token) {
    credentialFormError.value = '请填写 Personal Access Token'
    return
  }

  credentialSaving.value = true
  credentialFormError.value = ''
  try {
    const platform = credentialForm.value.platform

    /* 保存接口自己就会拿 Token 去问远端，通过了才落库（2026-11-16 起）。
       这里不再先调 /credentials/test：同一个 Token 连打两次远端没有意义，
       而且验证一旦只在后端做，绕过前端也绕不过去。

       不通过时 request() 抛 ApiError，走下面的 catch：红色 Toast 报
       「保存失败：Token 无效或已过期」，表单原地留着，列表不动。
       GitHub / GitLab / Gitee 都走同一条验证路径，前端不按平台分支 */
    const saved = await saveCredential({ platform, access_token: token })

    /* 没有账号名就等于没验证通过。后端现在对这种情况回 400，走到这里
       还缺 username 只可能是前后端版本不一致——不能先清表单再说
       「授权已保存」，那是在替一次失败的保存圆谎 */
    if (!saved.username) {
      showToast({
        message: '保存失败：Token 无效或无法获取账号信息，请检查。',
        className: 'settings-toast settings-toast--error',
        duration: 3000,
      })
      return
    }

    /* 先清 Token 再刷新：即使后面刷新列表失败，
       明文也不会留在表单状态里 */
    credentialForm.value.token = ''
    credentialFormVisible.value = false
    editingPlatform.value = null
    showToast({
      /* 账号名是后端从远端拿回来的，不是用户填的——
         「已绑定账号」这句话只有在真拿到 username 时才成立 */
      message: `授权成功！已绑定账号：${saved.username}`,
      className: 'settings-toast',
    })

    await loadCredentials()
  } catch (err) {
    /* 404/400 都在这里：后端 400 的 message 就是给用户看的原因
       （「Token 无效或已过期」），原样接在「保存失败：」后面；
       没配 ENCRYPTION_KEY、网络失败同样透出原因，不吞成一句「失败」。

       失败时停在表单里、Token 留着不动：重新粘一遍才能保存，
       清掉反而让用户再去找一次 Token。列表和 Toast 都不会显示成功 */
    showToast({
      message: `保存失败：${err instanceof Error ? err.message : String(err)}`,
      className: 'settings-toast settings-toast--error',
      /* 失败信息比「已保存」需要更多时间读完，2 秒不够 */
      duration: 3000,
    })
  } finally {
    credentialSaving.value = false
  }
}

async function removeCredential(item: PlatformCredential): Promise<void> {
  if (removingId.value !== null) return

  /* 删掉就得重新输 Token，先确认一次。用浏览器原生 confirm：
     这一页没有别的地方需要对话框，不值得为它引一套弹窗组件 */
  const label = platformLabel(item.platform)
  if (!window.confirm(`移除 ${label} 授权？保存的 Token 会一并删除。`)) {
    return
  }

  removingId.value = item.id
  try {
    await deleteCredential(item.id)
    if (editingPlatform.value === item.platform) {
      cancelCredentialForm()
    }
    showToast({ message: '授权已移除', className: 'settings-toast' })
    await loadCredentials()
  } catch (err) {
    /* 删除失败不能写进 credentialsError：那会把整张列表换成错误页，
       用户刚点的那一行反而看不见了 */
    showToast({
      message: `移除失败：${err instanceof Error ? err.message : String(err)}`,
      className: 'settings-toast',
    })
  } finally {
    removingId.value = null
  }
}

/* 页面加载就读一次：授权列表是全局的，不依赖当前项目。
   失败只影响平台集成这一屏，其余 Tab 照常可用 */
void loadCredentials()

/* ---------- 仍是假数据的卡片 ---------- */
/* 下面这些 M2 还没有对应的表或接口，先按设计稿写死。
   分成两类：xxxOptions 是下拉的候选项，不带后缀的那个是界面上显示的值 */

/* 「错过时补跑一次」没有列：后端现在按 last_scheduled_at 固定粗判，
   这一项目前只影响界面，不进 PUT 的请求体 */
const catchUpEnabled = true

/* AI 数据范围。第二项是 CLAUDE.md 技术栈里预留的本地模型（M3 的适配器） */
const apiModeOptions = ['用户自备 API Key', '本地模型（Ollama）']
const apiMode = '用户自备 API Key'

/* 四项的初值按设计稿：任务和元数据默认发，代码内容和远端默认不发 */
const shareTasks = true
const shareGitMeta = true
const shareCode = false
const shareRemote = false

/* 历史记录 */
const retentionOptions = ['30 天', '90 天', '永久']
const retention = '90 天'
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

/* 注意：这里不写 padding。外层的 .content（MainLayout）已经有
   $content-padding 的 24px 内边距，本组件再加一次会变成 48px */
.settings {
  display: flex;
  flex-direction: column;
  /* 标题区 / Tab 栏 / 两栏区之间统一 16px，和两栏内部的卡片间距一致：
     这一页每一段的疏密只有一档，不用记「段间 24、卡间 16」 */
  gap: 16px;
  width: 100%;
  /* 刻意不写 height: 100% / min-height：整页高度交还内容，由 .content
     自己滚（它是唯一的滚动容器，overflow-y: auto 且有确定高度）。
     总览页 / 详情页那种「固定视口 + 卡片内滚动」的仪表盘形态在这里不适用——
     这是表单页，撑满视口只会在字段少的那一栏底部留一大片空白 */
}

/* ---------- 标题区 ---------- */
.page-header {
  display: flex;
  flex-direction: column;
  gap: 8px;
  /* header 不该参与伸缩，高度就是内容高度 */
  flex: 0 0 auto;

  &-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  &-actions {
    display: flex;
    gap: 8px;
  }

  /* 全局 .page-title（index.scss）里颜色写死成 #1f2329，值恰好等于
     $color-text-primary，这里改成引用变量 */
  .page-title {
    color: $color-text-primary;
  }

  /* 副标题没有全局样式，得自己写（其余几个页面也是这么做的） */
  .page-subtitle {
    margin: 0;
    font-size: 13px;
    color: $color-text-secondary;

    /* 配置读取失败时整条换成错误原因，颜色跟着变 */
    &--error {
      color: $color-danger;
    }
  }
}

/* ---------- 保存结果 ---------- */
/* 按钮左边的一行小字。成功用状态绿，失败用状态红（都是 variables.scss 的变量） */
.save-status {
  font-size: 13px;
  color: $color-success;

  &--error {
    color: $color-danger;
  }
}

/* ---------- 按钮 ---------- */
/* 和 OverviewView / PlanView / AddProjectView / GitView 里的 .btn 是同一套外观。
   五份重复是已知的账：抽成公共组件要动五个页面，现在先按页面各写一份，
   改样式时五处一起改 */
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

  /* 加载中 / 保存在途。只降透明度、不换颜色：
     换颜色会让「禁用」和「危险操作」看起来一样 */
  &:disabled {
    cursor: not-allowed;
    opacity: 0.6;
  }

  // 白底、灰边、深色字
  &--ghost {
    color: $color-text-primary;
    background: $color-bg-page;
    border: 1px solid $color-border;
  }

  // 蓝底白字
  &--primary {
    color: $color-bg-page;
    background: $color-primary;
    border: 1px solid $color-primary;
  }
}

/* ---------- Tab 栏 ---------- */
/* 和项目计划页的 .tabs 逐条一致，只是这里还没有「切换内容」这件事 */
.tabs {
  display: flex;
  /* Tab 之间 24px。不给 .tab 加左右 padding：下划线要正好等于文字宽度 */
  gap: 24px;
  /* 三个 Tab 共用的分割线，贯穿整宽 */
  border-bottom: 1px solid $color-border;
  flex: 0 0 auto;
}

.tab {
  /* ::after 要贴着这个按钮的下沿定位 */
  position: relative;
  flex: 0 0 auto;
  /* 只留下边距，把文字和分割线之间撑开 12px */
  padding: 0 0 12px;
  font-size: 14px;
  font-weight: 400;
  font-family: inherit;
  color: $color-text-secondary;
  background: transparent;
  border: none;
  cursor: pointer;

  &--active {
    font-weight: 600;
    color: $color-primary;

    /* 激活态的 2px 下划线。bottom: -1px 让下划线的下沿和分割线的下沿齐平，
       看上去是「一条 2px 蓝线压在分割线上」而不是叠成 3px */
    &::after {
      content: '';
      position: absolute;
      right: 0;
      bottom: -1px;
      left: 0;
      height: 2px;
      background: $color-primary;
    }
  }
}

/* ---------- 两栏区 ---------- */
/* 和详情页（DetailView）的 .two-columns 同一套：flex + 16px 间距 +
   align-items: flex-start。最后那一条是关键——两栏各自的高度独立，
   一栏长一栏短，谁也不把谁拉齐。默认的 stretch 会把字段少的那一栏
   拉到和高的一样，底部就是一大片空卡片 */
.two-columns {
  display: flex;
  gap: 16px;
  // align-items: flex-start;
  flex: 0 1 auto;
  min-height: $card-min-height;

  /* 两栏宽度 7 : 4.5，不写固定 px：按剩余空间分配，换个视口宽度比例不变 */
  .left-column {
    display: flex;
    flex: 7;
    flex-direction: column;
    gap: 16px;
    /* 允许被右栏挤压，否则长内容会把两栏撑破 */
    min-width: 0;
    
    .scheduled-review-card{
      flex: 3;
    }
    .threshold-card{
      flex: 2;
    }
  }

  .right-column {
    display: flex;
    flex: 4.5;
    flex-direction: column;
    gap: 16px;
    min-width: 0;

    .ai-data-range-card{
      flex: 2;
    }
    .history-record-card{
      flex: 1;
    }
  }
}

/* ---------- 卡片 ---------- */
/* 每张卡片 = 标题栏 + 内容区，白底 / 1px 边框 / 6px 圆角，同详情页的 .block。
   高度由字段数量撑开：这里刻意不给 flex（既不是 flex: 1 平分，也没有固定高度）。
   flex: 0 0 auto 就是这件事的写法——不伸不缩，占内容那么高。
   卡片之间 16px 由两栏各自的 gap 给（见 .two-columns） */
.block {
  /* 兜住圆角：字段之间的分割线是通到卡片左右边缘的，
     不裁切会在圆角处露出两个尖角 */
  display: flex;
  flex-direction: column;
  overflow: hidden;
  font-size: 13px;
  color: $color-text-secondary;
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;
}

/* ---------- 卡片标题栏 ---------- */
/* 48px 含底部那条 1px 分割线（全局 box-sizing: border-box）。
   左右 padding 与内容区一致，标题才和下方字段左对齐 */
.card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 48px;
  padding: 0 16px;
  border-bottom: 1px solid $color-border;
}

.card-title {
  /* h2 默认有 margin */
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: $color-text-primary;
}

/* ---------- 卡片内容区 ---------- */
/* 四周实际都是 16px（同详情页的内容区），只是分两处给：
   左右内边距挂在这里，字段之间的分割线才能顶到卡片左右边缘（设计稿上
   那几条线是通到卡片边的）；上下内边距反过来交给字段自己——每个字段组
   上下各 16px，于是「第一条字段到表头」「最后一条到卡片下沿」和「两条之间」
   都是 16px，不用为首尾单独补规则。
   也刻意不写 flex / overflow-y: 卡片高度由内容撑开、整页滚动，
   内容区没有确定高度，写了 overflow-y 也不会生效（详情页要那一条是因为
   它的卡片在固定视口里等高） */
.card-body {
  padding: 0 16px;

  > * {
    padding: 16px 0;
  }

  /* 只给「相邻的字段组」之间画线，所以用 > 直接子元素：
     并排那对 .field 是 .field-row 的孩子，隔了一层，不会被命中 */
  > * + * {
    border-top: 1px solid $color-border;
  }
}

/* ---------- 字段 ---------- */
/* 竖排：label、小字说明、控件。说明在 label 下面而不是控件下面——
   它是这句话的补充，先读「启用定时审查」再读解释，顺序才顺 */
.field {
  display: flex;
  flex-direction: column;
  gap: 8px;
  /* 参与 flex 分配时允许收缩，长文案不会把字段顶宽 */
  min-width: 0;
}

/* 并排两个字段。用 grid 而不是 flex：两列各占一半，
   与各自内容的宽窄无关，两个控件的宽度才会一样 */
.field-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
}

/* 开关类字段横排：左说明、右控件，两端对齐。
   导出那一行也用它——右侧换成按钮，几何是一样的 */
.field--switch {
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

/* 横排字段左边那一块文字 */
.field-text {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.field-label {
  font-size: 13px;
  font-weight: 600;
  /* label 现在是行内元素，撑满宽度才好和控件左对齐 */
  display: block;
  color: $color-text-primary;
}

.field-hint {
  font-size: 12px;
  /* 说明可能比较长（「应用关闭或电脑休眠后，在下次启动时执行」），
     允许换行，不截断 */
  color: $color-text-secondary;
}

/* ---------- 控件 ---------- */
/* 下拉和输入框共用一套外观：同一行里两个控件不该长得不一样 */
.field-control {
  display: block;
  width: 100%;
  height: 32px;
  padding: 0 12px;
  font-size: 13px;
  /* 控件默认用系统 UI 字体，中文会跟页面其他文字不一致 */
  font-family: inherit;
  color: $color-text-primary;
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;
  outline: none;

  &:focus {
    border-color: $color-primary;
  }

  /* 项目时区那一栏是只读的：灰底表示「这里改不了」。
     用背景区分，而不是把字压成禁用灰——那会让值看起来像没加载出来 */
  &:disabled {
    color: $color-text-secondary;
    background: $color-bg-sidebar;
    cursor: not-allowed;
  }
}

/* 带单位后缀的数字框：input 和「天」并排，后缀在框外面而不是绝对定位
   叠在框里——叠进去就得给它留出右侧内边距，还会和数字框自带的
   上下箭头抢位置（箭头就在右边） */
.field-with-suffix {
  display: flex;
  align-items: center;
  gap: 8px;

  .field-control {
    /* 允许收缩：这一栏是两列网格，窄了先压输入框，不压后缀 */
    flex: 1;
    min-width: 0;
  }
}

.field-suffix {
  flex: 0 0 auto;
  font-size: 13px;
  color: $color-text-secondary;
}

/* 原生时间选择器。高度 / 边框 / 圆角都来自 .field-control，
   和旁边的频率下拉框是同一套；这里只收拾它自带的那颗小时钟图标，
   免得图标紧贴数值、显得两行控件的内边距不一样 */
input[type='time'].field-control {
  &:not(:disabled) {
    cursor: pointer;
  }

  &::-webkit-calendar-picker-indicator {
    margin-left: 4px;
    opacity: 0.6;
    cursor: pointer;
  }
}

/* 下拉框的箭头。用 appearance: none 关掉系统那套之后，
   箭头得自己画：data URI 的 SVG，省掉一个绝对定位的图标元素
   （那种写法要靠 pointer-events: none 才点得下去）。
   颜色是 $color-text-secondary 的 #86909c，写成 %23 转义 */
select.field-control {
  /* 右侧多留出箭头的宽度，长选项文字不会顶到箭头上 */
  padding-right: 32px;
  appearance: none;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 12' fill='none'%3E%3Cpath d='M3 5l3 3 3-3' stroke='%2386909c' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");
  background-repeat: no-repeat;
  background-position: right 12px center;
  background-size: 12px 12px;
  cursor: pointer;
}

/* ---------- 开关（van-switch） ---------- */
/* 两处覆盖都走 CSS 变量，不写死覆盖 background：
   组件内部是 background: var(--van-switch-on-background)，
   改了变量连加载态那支颜色一起跟着走 */
.card-body :deep(.van-switch) {
  /* 尺寸。Vant 默认 --van-switch-size: 26px，桌面上比这一页其他控件大一圈；
     宽高都是 em 派生的，改这一个值三处一起变（设计稿约 36 × 22） */
  --van-switch-size: 18px;
  /* 打开时的底色。默认取 --van-primary-color，那支蓝和本页主色不是同一个值，
     放任它这一页就有两套蓝。不写组件自带的 active-color 属性，
     是因为那个值只能写死在模板里，颜色来源会多出一处 */
  --van-switch-on-background: #{$color-primary};
  /* 横排字段里右侧那一格：不许被左边的长说明挤压变形 */
  flex: 0 0 auto;
}

/* ---------- 平台集成 ---------- */
/* 一行四项：平台名 / 账号名 / 绿标 / 操作。用 flex 而不是 grid：
   账号名长度不定，操作区靠 margin-left: auto 顶到右边，
   不用为两侧写死列宽 */
.credential-list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.credential-row {
  display: flex;
  align-items: center;
  gap: 12px;

  /* 分割线只画在「有上一行」的行上，同连接检查列表 */
  & + & {
    margin-top: 12px;
    padding-top: 12px;
    border-top: 1px solid $color-border;
  }
}

.credential-identity {
  display: flex;
  align-items: baseline;
  gap: 8px;
  /* 账号名过长时省略，不把右侧的操作区挤出去 */
  min-width: 0;
}

.credential-platform {
  font-size: 13px;
  font-weight: 600;
  color: $color-text-primary;
}

.credential-account {
  font-size: 13px;
  color: $color-text-secondary;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 「已授权」绿标。浅绿底 + 深绿字，和连接检查的通过态同一套变量 */
.credential-badge {
  flex: 0 0 auto;
  padding: 2px 8px;
  font-size: 12px;
  color: $color-success;
  background: rgba($color-success, 0.08);
  border: 1px solid rgba($color-success, 0.3);
  border-radius: 999px;

  /* 没有账号名的行：灰标「未授权」。灰是「这里没有结论」的颜色，
     不能用红——红色留给保存失败，一个静态列表不该一直在报错 */
  &--muted {
    color: $color-text-secondary;
    background: $color-bg-sidebar;
    border-color: $color-border;
  }
}

.credential-actions {
  display: flex;
  flex: 0 0 auto;
  gap: 12px;
  /* 顶到最右边：平台名和账号名占多宽都无所谓 */
  margin-left: auto;
}

/* 行内文字按钮。不套 .btn：那套是 32px 的块，一行塞两个
   会让列表看起来像另一张表单 */
.text-button {
  padding: 0;
  font-family: inherit;
  font-size: 13px;
  color: $color-primary;
  background: none;
  border: none;
  cursor: pointer;

  &:focus-visible {
    outline: 2px solid $color-primary;
    outline-offset: 2px;
  }

  &:disabled {
    color: $color-text-disabled;
    cursor: not-allowed;
  }

  /* 移除是破坏性操作，用红字和「重新授权」分开 */
  &--danger {
    color: $color-danger;

    &:disabled {
      color: $color-text-disabled;
    }
  }
}

/* 表单里的字段间距和卡片内其他字段组一致 */
.credential-form {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.platform-state {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 0;
  font-size: 13px;
  color: $color-text-secondary;

  &--error {
    color: $color-danger;
  }

  /* 错误态里那个「重试」回到主色，不跟着整行变红 */
  .text-button {
    color: $color-primary;
  }
}

.form-error {
  margin: 0;
  font-size: 12px;
  color: $color-danger;
}

.form-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

@media(max-width:$breakpoint-lg){
  /* 高度交还内容，并取消 700px 保底：整页滚动，内容高一点没关系 */
  .settings {
    height: auto;
    min-width: 0;
  }

  .two-columns{
    flex: none;
    min-width: 0;
    flex-direction: column;

    .left-column,
    .right-column {
      /* 去掉 7 : 4.5 的宽度比例，各自占满整行 */
      flex: none;
      width: 100%;
    }
  }
}

/* ---------- 移动端（≤768px） ---------- */
@media (max-width: $breakpoint-md) {
  /* 一行放不下四项：绿标留在右侧，操作区换到第二行靠右。
     文字按钮按 CLAUDE.md 的触控下限放到 44px */
  .credential-row {
    flex-wrap: wrap;
  }

  .credential-identity {
    flex: 1 1 auto;
  }

  .credential-badge {
    margin-left: auto;
  }

  .credential-actions {
    width: 100%;
    justify-content: flex-end;

    .text-button {
      min-height: 44px;
      padding: 0 8px;
    }
  }
}
</style>

<!-- 平台授权的 Toast。这段不写 scoped：Toast 是 teleport 到 body 上的，
     scoped 选择器要求节点带本组件的 data-v 属性，弹出去的那一块没有。
     类名带 settings 前缀，不会波及页面上的其他元素 -->
<style lang="scss">
@use '@/styles/variables' as *;

/* 和 Step1Connect / GitView 的 Toast 同一套外观。选择器写两个类，
   理由同那边：Vant 的 .van-toast 也是单类，谁覆盖谁取决于注入顺序 */
.van-toast.settings-toast {
  --van-toast-background: #{$color-bg-page};
  --van-toast-text-color: #{$color-text-primary};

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

/* 保存失败：和成功提示同尺寸，只换配色。白底深字的提示用户容易
   扫一眼就当成「保存好了」，失败必须一眼能分辨。
   写在基础规则之后，同一优先级别下后者生效 */
.van-toast.settings-toast--error {
  --van-toast-background: #{$color-danger-light};
  --van-toast-text-color: #{$color-danger};

  width: max-content;
  max-width: min(300px, calc(100vw - 48px));
  min-height: 0;
  padding: 16px 20px;
  font-size: 13px;
  line-height: 1.5;
  color: $color-danger;
  background: $color-danger-light;
  border: 1px solid $color-danger;
  border-radius: 6px;
}
</style>
