<template>
  <!-- Git 审查页。数据来自 client/src/api/snapshots.ts 和 api/reviews.ts：
       统计方块 / 工作区文件 / 最近提交取最近一条快照（GET limit=1），
       审查历史取快照列表（GET limit=10），触发与评估两列按 snapshot_id
       关联 reviews 列表里该快照最新的一份报告，「立即审查」触发 POST review。
       近 14 天提交活动来自 GET /api/projects/:id/trends（真实仓库聚合） -->

  <div class="git">
    <!-- ---------- 标题区 ---------- -->
    <header class="page-header">
      <!-- 第一行：左标题、右按钮，两端对齐 -->
      <div class="page-header-row">
        <h1 class="page-title">Git 审查</h1>

        <div class="page-header-actions">
          <!-- 「审查计划」打开配置弹窗，不跳路由。弹窗和设置页共用同一个
               组件（ScheduleConfigModal），保存走 PUT /api/projects/:id -->
          <button type="button" class="btn btn--ghost" @click="planOpen = true">审查计划</button>
          <!-- 手动触发一次采集。在途时禁掉：每次点击都会新增一条快照，
               连点两下就是两条重复记录 -->
          <button
            type="button"
            class="btn btn--primary"
            :disabled="reviewing"
            @click="handleReview"
          >
            <VanLoading v-if="reviewing" class="btn-loading" size="14" color="currentColor" />
            {{ reviewing ? '审查中...' : '立即审查' }}
          </button>
        </div>
      </div>

      <!-- 第二行：副标题 -->
      <p class="page-subtitle">
        <template v-if="loading">正在加载审查数据...</template>
        <template v-else-if="error">审查数据暂时不可用。</template>
        <!-- 最近一次采集失败：副标题换成两行。这时不能说「上次成功审查 ...」
             ——那是另一条快照的时刻，写在这次失败的结论旁边，
             会让人以为刚刚也采到了东西。
             第一行前半是采集口径（仍是副标题的灰色），后半是失败结论（危险色）；
             第二行是原因全文，本行独立成段，不留 </template> 前的空白 -->
        <template v-else-if="latest?.status === 'failed'">
          {{ repoName }} · {{ sourceLabel }} ·
          <span class="page-subtitle-fail"
            ><van-icon name="warn-o" class="page-subtitle-fail-icon" />{{ failureLabel }}</span
          >
          <span class="page-subtitle-reason">{{ failureReason }}</span>
        </template>
        <template v-else
          >{{ repoName }} · {{ sourceLabel }} · 上次成功审查 {{ lastSuccessText
          }}<span v-if="scheduleText" class="page-subtitle-plan">
            · {{ scheduleText }}</span
          ></template
        >
      </p>
    </header>

    <!-- ---------- 加载中 / 加载失败 ---------- -->
    <!-- 这两块占掉统计方块和两栏区的位置。标题区不跟着消失：按钮不依赖接口，
         而且加载失败时「立即审查」是这一页唯一的重试入口，
         跟着一起没了就只能刷新页面 -->
    <div v-if="loading" class="page-state">加载中...</div>
    <div v-else-if="error" class="page-state page-state--error">{{ error }}</div>

    <!-- ---------- 统计方块 ---------- -->
    <!-- 和项目详情页 / 项目计划页共用 StatsCard。
         四个数都由最近一条快照现算（见 script 里的 stats） -->
    <StatsCard v-if="ready" :items="stats" />

    <!-- ---------- 两栏区 ---------- -->
    <!-- 左右 7 : 4.5，两栏等高（flex 的 align-items 默认 stretch）。
         左栏两张卡片按 1:1 分高度，右栏是「卡片 + 说明」，
         说明不参与伸缩，卡片吃掉剩下的高度 -->
    <div v-if="ready" class="two-columns">
      <!-- ========== 左栏 ========== -->
      <div class="left-column">
        <!-- ---------- 工作区文件（本地仓库） / Pull Requests（外部平台） ----------
             同一块位置按接入方式换一张表：外部项目没有本地工作区，
             显示「工作区干净」是假结论（铁律 7）。两张表的骨架共用
             .file-table 的样式，只有列定义和状态色不同 -->
        <section v-if="!isExternal" class="block file-card">
          <header class="card-header">
            <h2 class="card-title">工作区文件</h2>
            <!-- 这句是卡片的口径说明，不是按钮，所以用 span 不用 button。
                 它交代的是铁律 5 的边界：只读文件名和增删行数，
                 读文件内容这件事系统不做 -->
            <span class="card-hint">只读取文件名与统计</span>
          </header>

          <div class="card-body">
            <!-- 没有数据行时要分清三种情况：还没审查过 / 最近一次采集失败 /
                 采集成功且工作区确实干净。文案见 script 的 fileEmptyText——
                 前两种什么都没观测到，不能顺着「空数组」说成干净（铁律 7） -->
            <div v-if="fileRows.length === 0" class="file-empty">
              {{ fileEmptyText }}
            </div>

            <!-- 数据源是最近一条快照的 changed_files，解析见 script 的 fileRows。
                 表头行和数据行套用同一个 --cols（见 style），三列才会上下对齐 -->
            <div v-else class="file-table">
              <div class="file-table-head">
                <div>文件</div>
                <div>状态</div>
                <div>变更</div>
              </div>

              <div v-for="file in fileRows" :key="file.path" class="file-table-row">
                <div class="file-name">{{ file.path }}</div>
                <div>
                  <!-- 圆点那一套（OverviewView 的 .status）在这里不适用：
                     那张表的「状态」是个判断，这里是 git 的变更类型，
                     用色块区分更贴近 git status 的读法 -->
                  <span class="file-status" :class="`file-status--${file.status}`">
                    {{ fileStatusText[file.status] }}
                  </span>
                </div>
                <!-- 增删行数来自快照的 changed_files_stats（git diff --numstat）。
                     没有这一列的老快照、或统计里对不上这个路径时显示破折号 —
                     用空值那个灰色，免得被读成一个真的数字 -->
                <div class="file-change">
                  <template v-if="file.stat !== null">
                    <span class="file-change-add">+{{ file.stat.insertions }}</span>
                    <span class="file-change-sep"> / </span>
                    <span class="file-change-del">-{{ file.stat.deletions }}</span>
                  </template>
                  <span v-else class="history-empty">—</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        <!-- ---------- Pull Requests（外部平台） ---------- -->
        <section v-if="isExternal" class="block file-card pr-card">
          <header class="card-header">
            <h2 class="card-title">Pull Requests</h2>
            <span class="card-hint">只读取 PR 元数据</span>
          </header>

          <div class="card-body">
            <!-- 空状态区分三种：还没审查过 / 最近一次拉取失败 / 拉到了但仓库
                 确实没有 PR。只有最后一种能说「暂无 PR」 -->
            <div v-if="prRows.length === 0" class="file-empty">
              {{ prEmptyText }}
            </div>

            <div v-else class="file-table pr-table">
              <div class="file-table-head">
                <div>编号</div>
                <div>标题</div>
                <div>作者</div>
                <div>状态</div>
              </div>

              <div v-for="pr in prRows" :key="pr.number" class="file-table-row">
                <a class="pr-number" :href="pr.url" target="_blank" rel="noreferrer noopener"
                  >#{{ pr.number }}</a
                >
                <div class="pr-title" :title="pr.title">{{ pr.title }}</div>
                <div class="pr-author" :title="pr.author">{{ pr.author || '—' }}</div>
                <div>
                  <span class="pr-status" :class="`pr-status--${pr.status}`">
                    {{ prStatusText[pr.status] ?? pr.status }}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </section>

        <!-- ---------- 审查历史 ---------- -->
        <section class="block history-card">
          <header class="card-header">
            <h2 class="card-title">审查历史</h2>
            <!-- 「最近报告」跳项目下的审查历史列表页（/projects/:id/report），
                 和总览页「全部记录」是同一个落点。这里只放 10 条快照，
                 再往前翻要换个能分页 / 全量展示的地方。
                 用 .card-action（标题栏文字按钮），不用 .btn——后者是页面级按钮，
                 带高度和边框，塞进 44px 的标题栏里会把这一行撑着 -->
            <button type="button" class="card-action" @click="goReports">最近报告</button>
          </header>

          <div class="card-body">
            <!-- 每行对应 snapshots 表的一条快照（列含义和取值见 script 的 reviewRows）。
                 「触发」和「评估」取这条快照上最新的一份报告：
                 反馈重评不采新快照，会在同一快照上追加报告，这一行因此显示
                 「重评」和重评后的结论；没有报告的老快照两列都是破折号 -->
            <div class="history-table">
              <div class="history-table-head">
                <div>执行时间</div>
                <div>触发</div>
                <div>采集</div>
                <div>评估</div>
                <div>HEAD</div>
              </div>

              <div v-for="review in reviewRows" :key="review.snapshotId" class="history-table-row">
                <div>{{ review.time }}</div>
                <div :class="{ 'history-empty': review.trigger === null }">
                  {{ review.trigger ?? '—' }}
                </div>
                <div>
                  <span class="collect" :class="`collect--${review.collect}`">
                    <span class="collect-dot"></span>
                    {{ review.collectText }}
                  </span>
                </div>
                <!-- 有报告时这一格链到 /report/:snapshotId?review=：
                     报告页按快照定位，?review= 指定打开列表里显示的这份
                     （同一快照上可能有旧版本，不带参数只会打开最新一份）。
                     没有报告的老快照（M2 只落快照、没跑 AI）显示破折号 -->
                <div>
                  <RouterLink
                    v-if="review.reviewId !== null"
                    :to="{
                      name: 'report-detail',
                      params: { id: review.snapshotId },
                      query: { review: String(review.reviewId) },
                    }"
                    class="history-verdict"
                    :class="review.tone === null ? undefined : `history-verdict--${review.tone}`"
                  >
                    {{ review.verdict ?? '—' }}
                  </RouterLink>
                  <span v-else class="history-empty">—</span>
                </div>
                <div :class="{ 'history-empty': review.head === null }">
                  {{ review.head ?? '—' }}
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>

      <!-- ========== 右栏 ========== -->
      <aside class="right-column">
        <!-- ---------- 最近提交（本地仓库） ---------- -->
        <section v-if="!isExternal" class="block commit-card">
          <!-- 这张卡片设计稿上没有右侧按钮 -->
          <header class="card-header">
            <h2 class="card-title">最近提交</h2>
          </header>

          <div class="card-body">
            <!-- 数据源是最近一条快照的 recent_commits（解析见 script 的 commitRows）。
                 hash、提交信息、作者 · 时间三行。2026-11-04 之前采的快照
                 没有作者和时间，第三行不渲染 -->
            <div class="commit-list" :class="{ 'commit-list--expanded': commitsExpanded }">
              <div v-for="commit in commitRows" :key="commit.hash" class="commit-item">
                <div class="commit-hash">
                  <span class="commit-dot"></span>
                  {{ commit.hash }}
                </div>
                <div class="commit-subject">{{ commit.subject }}</div>
                <div v-if="commit.author || commit.time" class="commit-meta">
                  {{ [commit.author, commit.time].filter(Boolean).join(' · ') }}
                </div>
              </div>
            </div>

            <!-- 窄屏的「展开全部 / 收起」。桌面端整条按钮不出现（见 style）：
                 大屏是卡片内滚动，条数再多也只是拖动滚动条。
                 提交不超过 5 条时没什么可展开的，也不渲染 -->
            <button
              v-if="commitRows.length > COMMIT_PREVIEW_COUNT"
              type="button"
              class="commit-toggle"
              @click="toggleCommits"
            >
              {{ commitsExpanded ? '收起 ▴' : `展开全部 ${commitRows.length} 条 ▾` }}
            </button>

            <!-- 近 14 天提交活动。数据来自 GET /api/projects/:id/trends：
                 后端按项目时区切日、现跑 git log 聚合，不读快照。
                 加载中 / 失败 / 全 0 都在图表位置换文案，不画假柱子 -->
            <div class="activity">
              <p v-if="commitTrendLoading" class="activity-state">加载中...</p>
              <p v-else-if="commitTrendError" class="activity-state activity-state--error">
                {{ commitTrendError }}
              </p>
              <template v-else-if="commitTrend">
                <MiniBarChart :values="commitTrend.counts" :from-label="commitTrendFrom" />
                <p v-if="!commitTrendHasActivity" class="activity-state activity-state--empty">
                  近 14 天没有提交
                </p>
              </template>
            </div>
          </div>
        </section>

        <!-- ---------- 数据来源（外部平台） ----------
             外部项目没有本地提交和工作区，这张卡片交代「这次的数据是
             从哪个平台、哪个仓库、什么时候拉到的」，让上面的 PR 列表
             有出处。字段全部来自最近一条带 external_data 的快照 -->
        <section v-if="isExternal" class="block commit-card">
          <header class="card-header">
            <h2 class="card-title">数据来源</h2>
          </header>

          <div class="card-body source-body">
            <p class="note-line">
              <span class="icon">🔗</span>
              <strong>平台：</strong>
              <!-- 有仓库坐标时整串做成外链：仓库名本身就是用户最想点开的东西，
                   再单放一个小图标等于把点击区缩成一个 12px 的箭头。
                   新窗口打开，不把当前审查页冲掉 -->
              <a
                v-if="externalRepoUrl"
                :href="externalRepoUrl"
                target="_blank"
                rel="noreferrer noopener"
                class="source-link"
                :class="`source-link--${externalPlatform}`"
              >
                <span class="platform-mark" aria-hidden="true">
                  {{ externalPlatformMeta?.mark }}
                </span>
                <span class="source-link-text">{{ externalRepoLabel }}</span>
                <span class="source-link-arrow" aria-hidden="true">↗</span>
              </a>
              <span v-else>{{ externalRepoLabel || '—' }}</span>
            </p>
            <p class="note-line">
              <span class="icon">🕒</span>
              <strong>拉取时间：</strong>{{ externalFetchedText }}
            </p>
            <p class="note-line">
              <span class="icon">📄</span>
              <strong>PR 数量：</strong>{{ prRows.length }} 个（最近 10 个）
            </p>
            <p class="source-note">
              外部平台项目只读取 PR 元数据，不读取仓库代码、不拉取本地分支。
            </p>

            <!-- ---------- PR 活跃度趋势 ----------
                 数据来自 GET /api/projects/:id/pr-trends：后端现拉 PR 列表，
                 按 created_at 和项目时区切成 14 天。图只画「新建」的 PR，
                 不是「有更新」的 PR——老 PR 改个字不该在今天冒出一根柱子。
                 加载中 / 失败 / 无活动都在图表位置原地换一句话，
                 卡片高度由右栏决定，不会跟着跳 -->
            <div class="pr-activity">
              <div class="pr-activity-header">
                <h3 class="pr-activity-title">PR 活跃度趋势</h3>
                <!-- 后端最多翻 3 页（300 条）。窗口内可能还有没统计到的 PR，
                     标出来，免得把这个数当成完整统计 -->
                <span v-if="prTrend?.is_truncated" class="trend-tag"> 仅统计最近 300 条 </span>
              </div>

              <p v-if="prTrendLoading" class="pr-activity-state">加载中...</p>
              <div v-else-if="prTrendError" class="pr-activity-state pr-activity-state--error">
                <span>{{ prTrendError }}</span>
                <button
                  v-if="prTrendCredentialInvalid"
                  type="button"
                  class="pr-activity-link"
                  @click="goPlatformSettings"
                >
                  去设置页
                </button>
              </div>
              <p v-else-if="!prTrendHasActivity" class="pr-activity-state">近期无 PR 活动</p>
              <MiniBarChart v-else :values="prTrendCounts" :from-label="prTrendFromLabel" />
            </div>
          </div>
        </section>

        <!-- 说明区。扁平的通知条：左侧竖线 + 固定口径一行，
             下面按 Git / 计划拆成两行。固定口径那句是铁律 1
             （Git 活动不等于业务进度）在界面上的落点，
             不随 diff 状态变化，也不参与任何拼接 -->
        <NoteTip class="note-tip--loose note-tip--fixed">
          <!-- 刚才那次「立即审查」请求本身失败了（404 / 500 / 断网）。
               这种情况下页面不会重新加载，副标题还是上一次的状态，
               不在这里留一句，点了按钮就什么反馈都没有。
               采集失败（报了 but 没采到）不走这里：那种情况会落一条 failed
               快照并重新加载，副标题整段换成失败结论 + 原因 -->
          <p v-if="reviewError" class="note-line note-line--danger">
            {{ reviewError }}
          </p>

          <!-- 特殊状态（加载失败 / 还没审查 / 首次审查） -->
          <p v-if="diffStatusText">{{ diffStatusText }}</p>

          <!-- 还在加载时两行都不渲染：这时说「无变化」是在陈述一个还没得到的结果 -->
          <template v-else-if="!diffPending">
            <!-- 外部项目的差异接口也能比两次快照，但结果是空的：
               那边没有提交 / 文件变更，所以只报当前 PR 构成，
               不摆一句「Git：无变化」，那会读成「什么都没发生」 -->
            <p v-if="isExternal" class="note-line">
              <span class="icon">🔗</span>
              <strong>外部：</strong>
              <span :class="prRows.length > 0 ? 'text-active' : 'text-inactive'">
                {{ externalSummaryText }}
              </span>
            </p>
            <p v-else class="note-line">
              <span class="icon">📌</span>
              <strong>Git：</strong>
              <span :class="gitSummaryText ? 'text-active' : 'text-inactive'">
                {{ gitSummaryText || '无变化' }}
              </span>
            </p>
            <p class="note-line">
              <span class="icon">📋</span>
              <strong>计划：</strong>
              <span :class="taskSummaryText ? 'text-active' : 'text-inactive'">
                {{ taskSummaryText || '无变化' }}
              </span>
            </p>
          </template>

          <p v-if="isExternal">
            外部平台只读采集，不读取仓库代码、不执行任何写操作。PR
            合并状态仅作参考，不代表任务完成。
          </p>
          <p v-else>本地只读采集，不执行任何写操作。提交活动仅作参考，不代表进度。</p>
        </NoteTip>
      </aside>
    </div>

    <!-- ---------- 审查计划弹窗 ---------- -->
    <!-- 和设置页用的是同一个组件（components/schedule/ScheduleConfigModal）：
         组件自己按 projectId 加载 / 保存，保存成功后关闭并回调，
         这一页只负责把返回值写进副标题的计划文案 -->
    <!-- ---------- 审查结果弹窗 ---------- -->
    <!-- 只展示核心结论；关闭或跳转报告前先刷新本页快照 / 审查历史 / PR 数据 -->
    <ReviewResultModal
      v-model:show="reviewResultVisible"
      :project-id="projectId"
      :timezone="projectTimezone"
      :snapshot="reviewResultSnapshot"
      :failure-label="failureLabel"
      :before-leave="refreshAfterReviewResult"
    />

    <!-- ---------- 审查计划弹窗 ---------- -->
    <ScheduleConfigModal
      v-model:show="planOpen"
      :project-id="projectId"
      @saved="handleScheduleSaved"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { Icon as VanIcon, Loading as VanLoading } from 'vant'
import { showLoadingToast, showToast } from '@/utils/toast'
import 'vant/es/icon/style/index'
import 'vant/es/loading/style/index'
/* Loading Toast 的样式按需引入。外观覆盖在文件末尾那段非 scoped 的 style 里
   （Toast 是 teleport 到 body 上的，scoped 选择器够不着它） */
import 'vant/es/toast/style/index'
import { ApiError } from '@/api/error'
import { getProjectPrTrends, type Project, type PrTrendsResult } from '@/api/projects'
import { getProjectReviews, type ReviewListItem } from '@/api/reviews'
import { getDiff, getSnapshots, runReview, type DiffResult, type Snapshot } from '@/api/snapshots'
import { getCommitTrend, type CommitTrend } from '@/api/trends'
import MiniBarChart from '@/components/common/MiniBarChart.vue'
import NoteTip from '@/components/common/NoteTip.vue'
import ReviewResultModal from '@/components/review/ReviewResultModal.vue'
import ScheduleConfigModal from '@/components/schedule/ScheduleConfigModal.vue'
import StatsCard, { type StatsItem } from '@/components/StatsCard.vue'
import { useProjectStore } from '@/stores/project'
import { splitCommitLine } from '@/utils/commitLine'
import { buildExternalRepoUrl } from '@/utils/externalRepo'
import { describeCron, DEFAULT_TIMEZONE, isValidTimezone } from '@/utils/cron'
import {
  clockText,
  dateText,
  daysBetween,
  parseGitDate,
  parseUtc,
  zoneDateTime,
} from '@/utils/datetime'

/* ---------- 当前项目 ---------- */
/* 项目 id 从地址的 /projects/:id 取。store 只做兜底（地址没有 id 时，
   例如总览这类跨项目页面），不再反过来决定这一页显示哪个项目。
   项目名从 store 已拉过的列表里按 id 查，不用为一行字多发请求——
   直接按 store.currentProject 取的话，深链接首次进入时列表还没同步，
   会短暂显示上一个项目的名字 */
const route = useRoute()
const router = useRouter()
const projectStore = useProjectStore()
const projectId = computed(() => Number(route.params.id) || projectStore.currentProjectId)
/* 当前项目整条记录。除了名字，外部项目还要读 external_platform /
   repo_owner / repo_name——列表里已经有了，不为这几列再发一个请求 */
const currentProject = computed(
  () => projectStore.projects.find((item) => item.id === projectId.value) ?? null,
)
const repoName = computed(() => currentProject.value?.name ?? '当前项目')
/* 时间展示用的项目时区（铁律 9）：取项目行的 timezone；项目列表还没回来、
   为空或不是合法 IANA 名时退回 DEFAULT_TIMEZONE（Asia/Shanghai），
   绝不退回浏览器时区。projectStore.projects 是响应式的，回来后自动重算 */
const projectTimezone = computed(() => {
  const raw = currentProject.value?.timezone?.trim() ?? ''
  return raw !== '' && isValidTimezone(raw) ? raw : DEFAULT_TIMEZONE
})

/* 接入方式只看 external_platform（CLAUDE.md 第五节）。
   本地项目的三个绑定列都是 null，外部项目三个一起有值 */
/* 主判据是项目行的 external_platform；项目列表还没回来时（深链接首次进入），
   用快照里有没有 external_data 兜底，免得先闪一屏本地仓库的卡片 */
const isExternal = computed(
  () =>
    currentProject.value?.external_platform != null ||
    latest.value?.external_data != null ||
    snapshots.value.some((item) => item.external_data != null),
)

/* 副标题里的采集口径。外部项目读的是平台 API，不是本地仓库——
   写「本地只读采集」会让人以为系统读了本机代码 */
const sourceLabel = computed(() => (isExternal.value ? '外部平台只读采集' : '本地只读采集'))
const failureLabel = computed(() => (isExternal.value ? '本次拉取失败' : '本次采集失败'))

/* 三个平台的展示信息。host 用来拼仓库地址，mark 是标识块里的短字母
   （不用品牌 SVG：GitHub 的猫、GitLab 的狐狸路径都很长，放进这个
   18px 的小方块里看不清，短字母加品牌色已经能区分） */
interface PlatformMeta {
  name: string
  mark: string
  host: string
}

const PLATFORM_META: Record<string, PlatformMeta> = {
  github: { name: 'GitHub', mark: 'GH', host: 'github.com' },
  gitee: { name: 'Gitee', mark: 'G', host: 'gitee.com' },
  gitlab: { name: 'GitLab', mark: 'GL', host: 'gitlab.com' },
}

/* 平台以项目行为准；项目列表还没回来时退回快照里记的平台 */
const externalPlatform = computed(
  () =>
    currentProject.value?.external_platform ??
    externalSnapshot.value?.external_data?.platform ??
    '',
)

const externalPlatformMeta = computed(() => PLATFORM_META[externalPlatform.value] ?? null)

/* owner/repo。优先项目行的两列（它们是绑定事实），项目列表没回来时
   从快照的 external_data.repo 拆——那是当初拉取时存下的同一个值 */
const externalRepoPath = computed(() => {
  const project = currentProject.value
  if (project?.repo_owner && project.repo_name) {
    return `${project.repo_owner}/${project.repo_name}`
  }
  return externalSnapshot.value?.external_data?.repo ?? ''
})

/* 仓库地址走统一的 URL 构造工具，不在页面里手拼域名；项目行绑定信息
   不全时退回快照里记的 platform + repo 再拼。仍拼不出完整坐标时返回空串，
   模板据此退回纯文本，不拼一个点进去 404 的链接 */
const externalRepoUrl = computed(() => {
  const project = currentProject.value
  if (project?.external_platform && project.repo_owner && project.repo_name) {
    return buildExternalRepoUrl(project.external_platform, project.repo_owner, project.repo_name)
  }
  const snapshot = externalSnapshot.value?.external_data
  if (!snapshot) return ''
  const [owner, repo] = snapshot.repo.split('/')
  if (!owner || !repo) return ''
  return buildExternalRepoUrl(snapshot.platform, owner, repo)
})

const externalRepoLabel = computed(() => {
  const meta = externalPlatformMeta.value
  if (meta === null || externalRepoPath.value === '') return ''
  return `${meta.name} · ${externalRepoPath.value}`
})

/* ---------- 状态 ---------- */
/* latest 是**最近一条**快照，不论采集成功还是失败：统计方块、几张表
   和采集失败时的副标题都跟着它走。
   失败的那条里除 error_message 外全是 null，界面上显示「—」而不是 0
   （见 stats 里的判断）。副标题里的「上次成功审查」取的是另一条，见 lastSuccessText */
const latest = ref<Snapshot | null>(null)
/* 审查历史。10 条够这一屏用，也留了点余量给「上次成功审查」往回找 */
const snapshots = ref<Snapshot[]>([])

/* 审查历史卡片里「触发」「评估」两列的数据源。一行快照取它上面最新的一份
   报告（同一条快照被反馈重评过就会有多份）。取接口上限 100：10 条快照里
   只要有一条被反复反馈过，默认的 50 条就可能盖不到最早那条快照的报告 */
const REVIEW_LIST_LIMIT = 100
const reviews = ref<ReviewListItem[]>([])

/* 底部说明里的本次变化摘要。null = 还没拿到（加载中） */
const diff = ref<DiffResult | null>(null)
/* 差异接口失败的原因。失败时底部说明只留固定口径，再补一句「获取失败」——
   否则和「拿到了但确实没有变化」长得一模一样 */
const diffError = ref('')

/* loading 初值给 true、不给 false：请求在 onMounted 里发，组件挂载后到数据
   回来之前会先渲染一次，初值给 false 的话那一次会闪一下「还没有审查记录」 */
const loading = ref(true)
const error = ref('')

/* 手动审查在途。禁掉按钮，防止连点产生重复快照；不参与页面状态——
   这次动作没成不该把已经采到的数据整页盖掉。
   在途期间的等待反馈由 handleReview 里的 Loading Toast 负责，它和这个标记
   是两件事：这个标记挡住键盘（Enter 连发）和样式上的按钮态，
   Toast 的 forbidClick 挡住鼠标和触摸 */
const reviewing = ref(false)
/* 审查结束后的结果弹窗：保存本次 runReview 返回的快照交给公共组件，
   组件负责取最新评估 / 重新评估 / 关闭前刷新页面 */
const reviewResultVisible = ref(false)
const reviewResultSnapshot = ref<Snapshot | null>(null)
/* 刚才那次「立即审查」请求本身失败的原因（404 / 500 / 断网）。和 error 分开：
   一个是「这一页的数据没加载到」，一个是「这次动作没成」，
   发生之后页面该变成什么样并不一样（加载失败时整块换成错误文字，
   请求失败时表和数据都还在，只在底部说明区多一行红字）。
   采集失败不写这里：那种情况会落一条 failed 快照、重新加载，
   副标题已经整段换成失败结论和原因，不需要再说一遍 */
const reviewError = ref('')

/* 加载中 / 加载失败时不渲染统计方块和两栏区。两处都用它判，
   免得一处漏了、页面上一半是数据一半是错误文字 */
const ready = computed(() => !loading.value && error.value === '')

/* 副标题里的「上次成功审查」。取列表里最近一条采集成功的快照：
   latest 可能是最近一次失败的审查，把那个时间写在「上次成功审查」后面是假话。
   列表是倒序的（后端按 created_at DESC 排），find 拿到的就是最近一条 */
const lastSuccessText = computed(() => {
  const success = snapshots.value.find((item) => item.status === 'success')
  if (success === undefined) return '暂无'
  const at = parseUtc(success.created_at)
  return at === null ? '暂无' : formatMoment(at)
})

/* 副标题第二行的失败原因全文。最近那条快照采集失败时 error_message 一定有值
   （collector.ts 的 failed() 就是拿它构造的），兜一个文案是防后端漏给：
   整行空着看起来像这一行本来就不该有字，而不是「原因没记下来」 */
const failureReason = computed(() => latest.value?.error_message ?? '原因未记录')

/* ---------- 外部平台的 PR 数据 ---------- */
/* 最近一条带 PR 数据的快照。latest 是失败快照时 external_data 为 null，
   往前翻列表找回上一次成功的那条（和副标题的「上次成功审查」同一口径）：
   列表里那一行确实代表过去某次的真实状态，副标题也会说明本次失败 */
const externalSnapshot = computed<Snapshot | null>(() => {
  if (!isExternal.value) return null
  if (latest.value?.external_data != null) return latest.value
  return snapshots.value.find((item) => item.external_data != null) ?? null
})

const prRows = computed(() => externalSnapshot.value?.external_data?.pull_requests ?? [])

/* PR 状态的中文映射。和其余枚举一样，认不出的值原样显示
   （CLAUDE.md 铁律 10：状态用英文存，界面映射中文） */
const prStatusText: Record<string, string> = {
  open: '待合并',
  merged: '已合并',
  closed: '已关闭',
}

/* 拉取时间。external_data 里的时间是平台原样的 UTC ISO，
   不走 parseUtc（那个函数给库里 'YYYY-MM-DD HH:mm:ss' 用的） */
const externalFetchedText = computed(() => {
  const fetched = externalSnapshot.value?.external_data?.fetched_at
  if (fetched === undefined) return '暂无'
  const at = parseIso(fetched)
  return at === null ? fetched : formatMoment(at)
})

const externalSummaryText = computed(() => {
  if (externalSnapshot.value === null) {
    return latest.value?.status === 'failed' ? '本次拉取失败，暂无可用的 PR 数据' : '暂无 PR 数据'
  }

  const merged = prRows.value.filter((pr) => pr.status === 'merged').length
  const open = prRows.value.filter((pr) => pr.status === 'open').length
  const closed = prRows.value.length - merged - open
  return `共 ${prRows.value.length} 个 PR（${open} 个待合并 · ${merged} 个已合并 · ${closed} 个已关闭）`
})

/* 空状态文案。和本地工作区那张表同一个原则（铁律 7）：
   没观测到 ≠ 观测到「没有」。只有成功拉到且列表为空时才说「没有 PR」 */
const prEmptyText = computed<string>(() => {
  const snapshot = latest.value
  if (snapshot === null) return '还没有审查记录，暂无 PR 数据'
  if (snapshot.status !== 'success' || snapshot.external_data === null) {
    return '本次拉取失败，未读到 PR 数据'
  }
  return '这个仓库最近没有拉取到 PR'
})

/* ---------- 加载 ---------- */
async function load(): Promise<void> {
  loading.value = true
  try {
    /* 三个请求并发。最新一条和列表分开取、各自独立赋值——
       响应谁先回来都不影响结果。报告列表只服务审查历史卡片的触发和评估两列，
       但和快照同属「这一页的审查数据」：拿不到时整页报错，
       而不是把两列静默画成破折号（那看起来像「这些快照没评估过」） */
    const [newest, list, reportList] = await Promise.all([
      getSnapshots(projectId.value, 1),
      getSnapshots(projectId.value, 10),
      getProjectReviews(projectId.value, REVIEW_LIST_LIMIT),
    ])
    /* 一条快照都没有时返回的是空数组，不是 404：项目存在但还没审查过，
       和「项目不存在」（404，会抛出进 catch）是两回事 */
    latest.value = newest[0] ?? null
    snapshots.value = list
    reviews.value = reportList
    error.value = ''
  } catch (err) {
    /* 两条失败路径都落在这里：后端返回 { error } 时 request 抛 ApiError（中文原文），
       fetch 本身失败（后端没起）抛 TypeError。统一取 message 当界面文案 */
    error.value = err instanceof Error ? err.message : String(err)
  } finally {
    /* 放在 finally：成功和失败都要收掉加载态，写成两句会有一条路径漏掉，
       界面上就永远停在「加载中...」 */
    loading.value = false
  }
}

/* 取「本次变化」。和 load() 分成两个请求：差异接口失败不该把整页
   的数据一起判成不可用——统计方块和两张表照样有内容可看，
   只是底部说明那一句少了摘要。两边也都各自管自己的加载态 */
async function loadDiff(): Promise<void> {
  try {
    diff.value = await getDiff(projectId.value)
    diffError.value = ''
  } catch {
    diff.value = null
    diffError.value = '获取变化失败'
  }
}

/* 当前项目变了就整页重取。侧栏点仓库现在一律跳到详情页，这一页会先卸载；
   但 store 也可能被别处改（添加项目、详情页同步地址），
   监听一次比依赖「一定会重新挂载」稳。immediate 顶替首屏加载 */
watch(
  projectId,
  () => {
    void load()
    void loadDiff()
  },
  { immediate: true },
)

/* ---------- 跳转 ---------- */
/* 「最近报告」去项目下的审查历史列表页（/projects/:id/report）。
   用具名路由而不是拼地址：这一页的 id 得从当前项目带过去，
   手拼字符串要自己维护前缀，路由路径一改还得回来找。
   落点和总览页「全部记录」一致（OverviewView 的 goReviews）——
   审查历史没有跨项目的全局页，它本来就按项目查快照 */
function goReports(): void {
  void router.push({ name: 'report', params: { id: projectId.value } })
}

/* ---------- 手动审查 ---------- */
/* 结果弹窗关闭 / 跳转报告前刷新这一页：最新快照、审查历史、报告列表、
   差异和趋势。commit trend 会由 load() 切 loading 时触发；外部项目的
   PR 趋势单独刷新，不阻塞关闭 */
async function refreshAfterReviewResult(): Promise<void> {
  await Promise.all([load(), loadDiff()])
  if (isExternal.value) {
    void loadPrTrends(projectId.value)
  }
}

async function handleReview(): Promise<void> {
  if (reviewing.value) return
  reviewing.value = true
  reviewError.value = ''

  /* 手动审查还包含一次大模型评估，整条链路 5-10 秒。此前只把按钮置灰，
     界面上几乎没有变化，看起来像点了没反应，用户会反复点。
     三个参数各有用途，缺一不可：
     - duration: 0：不自动关，只由下面的 close 收掉。给个固定时长的话，
       快的话提示还在、慢的话提示已经没了，两种都误导人
     - forbidClick: true：在途期间全屏遮断点击，连点不会发出第二个请求
       （服务端每个请求都会新增一条快照）
     - className: 给末尾那段非 scoped 样式挂一个自己的类，
       把 Vant 默认的深色块换成和本系统一致的白底卡片 */
  const toast = showLoadingToast({
    message: 'AI 正在深度评估项目进度，预计耗时 10 秒...',
    duration: 0,
    forbidClick: true,
    className: 'review-toast',
  })

  /* 这次是不是撞上了定时审查（409）。不能用 reviewError 兼着表达：
     那是「失败了」的口径，会显示在说明区并保留在页面上；
     这一种既不是页面坏了也不是用户操作错了，只该弹一句、随后消失 */
  let conflict = false

  try {
    /* 采集失败也是 201 加一条新快照，Promise 照样 resolve，只有看 status
       才知道成没成（见 api/snapshots.ts 的说明）。
       成功 / 失败都交给同一个结果弹窗展示核心结论；
       页面数据在弹窗关闭或跳转报告前刷新，不在这次请求里重复拉取 */
    const snapshot = await runReview(projectId.value)
    reviewResultSnapshot.value = snapshot
    reviewResultVisible.value = true
  } catch (err) {
    /* 409：定时任务正在跑同一个项目（后端 routes/reviews.ts 拦下的）。
       按状态码判而不是看 message：后端改一个字，文案比对就静默失效了 */
    if (err instanceof ApiError && err.status === 409) {
      conflict = true
    } else {
      /* 剩下的只有项目不存在（404）和后端自己出错（500）。这时没有重新加载，
         副标题还是上一次的状态，所以原因必须留在这里显示 */
      reviewError.value = err instanceof Error ? err.message : String(err)
    }
  } finally {
    /* 放 finally 而不是成功分支和 catch 各写一句：duration 是 0，
       漏掉任何一条路径，这个带 forbidClick 的遮罩就永远盖在页面上，
       整页都点不动，只能刷新 */
    toast.close()
    reviewing.value = false
  }

  /* 放在 finally 之后：Vant 的 Toast 默认只有一个实例（allowMultiple 为 false），
     showToast 复用的就是上面那个对象。先弹这句再 close，会把刚弹出来的
     提示一起收掉，界面上什么都看不到 */
  if (conflict) {
    showToast({
      message: '定时审查正在进行中，请稍后再试',
      className: 'review-toast',
    })
  }
}

/* ---------- 审查计划 ---------- */
/* 右上角「审查计划」打开 ScheduleConfigModal——和设置页用的是同一个组件。
   加载 / 校验 / 保存（PUT /api/projects/:id）都在那边，这里不再维护第二套
   cron 逻辑，只负责把项目 id 传进去、保存后同步副标题那一句计划文案 */

/* 项目行上的定时配置。项目列表里的两列是初值（watch 跟着列表同步），
   保存后用组件回调的整行项目覆盖 */
const savedSchedule = ref<{ enabled: boolean; expression: string | null } | null>(null)

watch(
  currentProject,
  (project) => {
    savedSchedule.value =
      project === null
        ? null
        : { enabled: project.auto_review_enabled === 1, expression: project.cron_expression }
  },
  { immediate: true },
)

const planOpen = ref(false)

/* 副标题里那句计划文案，紧跟在「上次成功审查」后面。
   describeCron 和设置页摘要、弹窗自己的文案是同一份实现 */
const scheduleText = computed(() => {
  const schedule = savedSchedule.value
  if (schedule === null) return ''
  if (!schedule.enabled) return '定时审查已关闭'
  return describeCron(schedule.expression)
})

/* 组件保存成功后回调。组件已经同步过 store；这里再写一次本地状态，
   保证即使 store 里还没有这个项目（深链接、列表未加载）文案也立刻更新 */
function handleScheduleSaved(updated: Project): void {
  savedSchedule.value = {
    enabled: updated.auto_review_enabled === 1,
    expression: updated.cron_expression,
  }
}

/* ---------- 底部说明 ---------- */
/* 说明区拆成三段：固定口径一行（模板里写死），Git 变化一行，计划变化一行。
   两行摘要各自只管自己那一类，改口径时不用在一个 switch 里绕开另一种字段。

   diff 的三种正常结果里只有 'diff' 有可说的内容：no_records / baseline
   没有对比对象，说不出「自上次审查」发生了什么，由 diffStatusText 接管。 */
const diffPending = computed(() => diff.value === null && diffError.value === '')

/* 特殊状态下替代两行摘要的那一句。空字符串 = 处在正常的 'diff' 状态，
   两行摘要照常显示 */
const diffStatusText = computed(() => {
  if (diffError.value !== '') return '本次变化获取失败。'
  const result = diff.value
  if (result?.status === 'no_records') return '还未进行审查。'
  if (result?.status === 'baseline') return '首次审查，已建立基线。'
  return ''
})

/* 只有 'diff' 才有得比，其余状态返回空 */
function diffFields(result: DiffResult | null) {
  if (result?.status !== 'diff') return null
  return {
    /* 提交数、文件变更数、任务完成数都由后端按两条快照的时间窗口现算
       （见 routes/diffs.ts），前端不从任务列表里自己推 */
    commits: result.commits_added?.length ?? 0,
    filesAdded: result.changed_files_added?.length ?? 0,
    filesRemoved: result.changed_files_removed?.length ?? 0,
    completed: result.tasks_completed?.length ?? 0,
    statusChanges: result.task_status_changes?.length ?? 0,
    added: result.tasks_added ?? 0,
    branchChanged: result.branch_changed === true,
    oldBranch: result.old_branch ?? '未知',
    newBranch: result.new_branch ?? '未知',
  }
}

/* Git 那一行：提交、文件变更、变更消失、分支切换。
   口径是「有没有值得说的事」：全是 0 且分支没变时返回空字符串，
   模板据此显示「无变化」并换成浅灰 */
const gitSummaryText = computed(() => {
  const diffValue = diffFields(diff.value)
  if (diffValue === null) return ''

  const parts: string[] = []
  if (diffValue.commits > 0) parts.push(`新增 ${diffValue.commits} 个提交`)
  if (diffValue.filesAdded > 0) parts.push(`新增 ${diffValue.filesAdded} 个文件变更`)
  /* 「消失的未提交变更」单列一项：只说「文件变更」会把
     两次之间被提交掉、或者被还原掉的文件抹平，那不是同一回事 */
  if (diffValue.filesRemoved > 0) parts.push(`${diffValue.filesRemoved} 个变更消失`)
  if (diffValue.branchChanged) {
    parts.push(`分支从 ${diffValue.oldBranch} 切换到 ${diffValue.newBranch}`)
  }
  return parts.join('，')
})

/* 计划那一行：任务完成、状态变化、新增任务。空字符串的规则同上 */
const taskSummaryText = computed(() => {
  const diffValue = diffFields(diff.value)
  if (diffValue === null) return ''

  const parts: string[] = []
  if (diffValue.completed > 0) parts.push(`${diffValue.completed} 个任务已完成`)
  if (diffValue.statusChanges > 0) parts.push(`状态变化 ${diffValue.statusChanges} 项`)
  if (diffValue.added > 0) parts.push(`${diffValue.added} 个新增任务`)
  return parts.join(' · ')
})

/* ---------- 时间显示 ---------- */
/* 后端的时间存的是 UTC，SQLite 的 datetime('now') 输出形如 "2026-10-12 01:23:45"：
   中间是空格、末尾不带时区标记，解析统一走 utils/datetime 的 parseUtc
   （补 T 和 Z 按 UTC 解析，铁律 9）。

   下面的排版函数全部按**项目时区**换算（projectTimezone），
   不按浏览器本地时区；时区缺失或非法时它已退回 Asia/Shanghai */

/* 外部平台 API 给的就是带 Z 的 UTC ISO 8601，直接交给 Date 解析；
   不能走 parseUtc——那个会再拼一个 Z，解析结果是 Invalid Date */
function parseIso(iso: string): Date | null {
  const ms = Date.parse(iso)
  return Number.isNaN(ms) ? null : new Date(ms)
}

/* "09:00"，按项目时区 */
function formatClock(date: Date): string {
  return clockText(zoneDateTime(date, projectTimezone.value))
}

/* 「今天」/「昨天」/「前天」/「10月8日」。按项目时区的**自然日**算差值，
   不是按 24 小时：昨晚 23:00 到今天 09:00 只差 10 小时，但那确实是「昨天」。
   跨日边界以项目时区的当天为准，浏览器时区改了不影响 */
function formatDay(date: Date): string {
  const zone = projectTimezone.value
  const days = daysBetween(zoneDateTime(new Date(), zone), zoneDateTime(date, zone))
  if (days === 0) return '今天'
  if (days === 1) return '昨天'
  if (days === 2) return '前天'
  return dateText(zoneDateTime(date, zone))
}

/* 「今天 09:00」。审查历史那一列和副标题的「上次成功审查」共用 */
function formatMoment(date: Date): string {
  return `${formatDay(date)} ${formatClock(date)}`
}

/* ---------- 变更类型 ---------- */
/* 用英文枚举、界面映射中文（CLAUDE.md 铁律 10）。
   这几个名字对着 git status 的 M / A / D / R / ??，
   键名同时用于 .file-status--<status> 的类名后缀。
   changed 是兜底档：冲突（UU）、类型变更之外的未知组合都归到这里，
   不硬塞成「修改」——那会把一个没见过的状态说成一个确定的动作 */
type FileStatus = 'modified' | 'added' | 'deleted' | 'renamed' | 'untracked' | 'changed'

/* 键的先后顺序也是「工作区变更」那行小字里各项的排列顺序 */
const fileStatusText: Record<FileStatus, string> = {
  modified: '修改',
  added: '新增',
  deleted: '删除',
  renamed: '重命名',
  untracked: '未跟踪',
  changed: '变更',
}

/* 两位状态码 → 变更类型。第一位是暂存区、第二位是工作区，
   所以 " M"（改了没暂存）和 "M "（改了且已暂存）都是修改：
   判的是「这两位里有没有这个字母」，不看它在第几位。
   判定顺序按动作排——重命名/复制先判，它们的第二位也可能是 M
   （改了名又改了内容），落到「修改」就把改名这件事说没了 */
function fileStatus(code: string): FileStatus {
  /* 未跟踪。后端不会把 ?? 放进 changed_files（collector.ts 的 parsePorcelain
     明确跳过它，未跟踪只由 untracked_count 交代数量），这一支留着是为了
     把 git 的状态码配全，标签样式也一并备着 */
  if (code === '??') return 'untracked'
  if (code.includes('R') || code.includes('C')) return 'renamed'
  if (code.includes('D')) return 'deleted'
  if (code.includes('A')) return 'added'
  if (code.includes('M') || code.includes('T')) return 'modified'
  /* 剩下的（U 冲突、空串等）界面显示「变更」，不猜具体动作 */
  return 'changed'
}

/* 「工作区变更」下面那行小字：「2 修改 · 1 新增」。
   从 changed_files 自己数出来，不另取接口——它就是上面那个数按类型拆开，
   两处说的必须是同一份数据。按 fileStatusText 的键序输出，不按出现先后：
   同一个仓库多刷几次文件顺序会变，小字跟着跳会让人以为出了别的事 */
function changeBreakdown(files: string[]): string {
  if (files.length === 0) return '工作区干净'

  const counts: Partial<Record<FileStatus, number>> = {}
  for (const entry of files) {
    const status = fileStatus(entry.slice(0, 2))
    counts[status] = (counts[status] ?? 0) + 1
  }

  const parts: string[] = []
  const entries = Object.entries(fileStatusText) as [FileStatus, string][]
  for (const [status, text] of entries) {
    const count = counts[status]
    if (count !== undefined) parts.push(`${count} ${text}`)
  }
  return parts.join(' · ')
}

/* ---------- 统计方块 ---------- */
const stats = computed<StatsItem[]>(() => {
  /* 外部项目没有本地分支 / 工作区 / 未跟踪文件，换成 PR 维度的四个数。
     没拉到数据时全部显示破折号，不把「没观测到」写成 0（铁律 7） */
  if (isExternal.value) {
    const external = externalSnapshot.value
    const prs = prRows.value
    const at = external === null ? null : parseIso(external.created_at)
    const merged = prs.filter((pr) => pr.status === 'merged').length
    const open = prs.filter((pr) => pr.status === 'open').length

    return [
      {
        label: 'PR 总数',
        value: external === null ? '—' : String(prs.length),
        sub: external === null ? '—' : '最近 10 个',
      },
      {
        label: '待合并',
        value: external === null ? '—' : String(open),
        sub: external === null ? '—' : 'open',
        compact: true,
      },
      {
        label: '已合并',
        value: external === null ? '—' : String(merged),
        sub: external === null ? '—' : '合并不等于任务完成',
      },
      {
        label: '上次审查',
        value: at === null ? '—' : formatClock(at),
        sub: at === null ? '—' : formatDay(at),
      },
    ]
  }

  const snapshot = latest.value
  /* 只有采集成功的那条快照带得动事实。失败的那条里除 error_message 外
     所有字段都是 null（collector.ts 的 failed()），一条快照都没有时更是什么都没有。
     两种情况都不能把缺值当 0 显示：0 是在陈述一个观测结果，
     而这一刻什么都没观测到（铁律 7：证据不足时弃判） */
  const collected = snapshot !== null && snapshot.status === 'success'
  const changed = snapshot?.changed_files ?? null
  const head = snapshot?.head ?? null
  const at = snapshot === null ? null : parseUtc(snapshot.created_at)

  return [
    {
      label: '分支',
      /* 空仓库拿得到分支名、拿不到 HEAD，两件事分开判：
         只有这个值真的没有时才显示破折号 */
      value: snapshot?.branch ?? '—',
      sub: head === null ? '—' : `HEAD ${head.slice(0, 7)}`,
      compact: true,
    },
    {
      label: '工作区变更',
      /* 这个数不含未跟踪文件：它们不在版本库里，谈不上「变更」，
         单独由下一格的「未跟踪」交代（和后端 collector.ts 的口径一致——
         changed_files 不收 ?? 那类，未跟踪只由 untracked_count 给数量）。
         两处口径不一致的话，卡片会比下面那张表多出几行，界面上当场对不上 */
      value: collected ? String(changed?.length ?? 0) : '—',
      sub: collected ? changeBreakdown(changed ?? []) : '—',
    },
    {
      label: '未跟踪',
      /* 后端只存了数量、没存文件名（数据模型里就是 untracked_count 这一列），
         所以小字只能交代口径，说不出是哪些文件 */
      value: collected ? String(snapshot?.untracked_count ?? 0) : '—',
      sub: collected ? '未纳入版本库' : '—',
    },
    {
      label: '上次审查',
      /* 最近一次审查的时间，成败都算。注意它和副标题里的「上次成功审查」
         不是一回事：最近一次失败时，那个时间点并没有采到东西，
         副标题会往前找回更早的那次成功（见 lastSuccessText） */
      value: at === null ? '—' : formatClock(at),
      sub: at === null ? '—' : formatDay(at),
    },
  ]
})

/* ---------- 工作区文件 ---------- */
interface FileRow {
  /* 去掉两位状态码之后的路径。重命名/复制的那条后端已经拼成了
     "旧 -> 新"（collector.ts），原样显示——那是 git 自己的写法，
     拆成两列在别处也用不上 */
  path: string
  status: FileStatus
  /* 这个文件的增删行数。老快照没有 changed_files_stats，
     或统计里没有这个路径时为 null，界面显示「—」 */
  stat: { insertions: number; deletions: number } | null
}

/* 一条 porcelain 记录 → 表格行。"XY 路径"：前两位是状态码，
   紧随其后是一个分隔用的空格。这里按「取两位状态码、再去掉紧随其后的
   一个空格」解析，而不是固定 slice(3)：
   重命名那条是后端拼出来的（"R  旧 -> 新"），状态码和路径之间
   万一多一个空格，slice(3) 会把路径首字符一起吃掉。
   只去掉一个空格、不用 trimStart：文件名本身允许以空格开头 */
function parseFileEntry(entry: string): Omit<FileRow, 'stat'> {
  const rest = entry.slice(2)
  return {
    path: rest.startsWith(' ') ? rest.slice(1) : rest,
    status: fileStatus(entry.slice(0, 2)),
  }
}

/* 数据源是最近一条快照的 changed_files，不是所有快照：
   这张表说的是「现在的工作区」，历史快照里的变更已经不属于现在了。

   行仍然从 changed_files 出：状态码只在那份数据里，统计里没有。
   changed_files_stats 提供行数，按路径并进来；
   对不上的行（老快照没有统计、或两边的路径写法不一致）stat 为 null，
   界面上那一格显示「—」，不按 0 算 */
const fileRows = computed<FileRow[]>(() => {
  const stats = new Map((latest.value?.changed_files_stats ?? []).map((item) => [item.path, item]))

  return (latest.value?.changed_files ?? []).map((entry) => {
    const row = parseFileEntry(entry)
    const stat = stats.get(row.path)
    return {
      ...row,
      stat: stat === undefined ? null : { insertions: stat.insertions, deletions: stat.deletions },
    }
  })
})

/* 空状态文案。三种「没有行」在数据上都是空列表，含义却不同：
   还没审查过（latest 为 null）、最近一次采集失败（changed_files 为 null，
   什么都没读到）、采集成功且确实没有变更。只有最后一种能说「干净」，
   前两种顺着空数组说干净，等于把「没观测到」报成一个观测结果（铁律 7） */
const fileEmptyText = computed<string>(() => {
  const snapshot = latest.value
  if (snapshot === null) return '还没有审查记录，暂无工作区数据'
  /* changed_files 只在成功快照上有值；成功却是 null 说明数据异常，
     同样归到「没读到」，不落进「干净」那一支 */
  if (snapshot.status !== 'success' || snapshot.changed_files === null) {
    return '本次采集失败，未读到工作区状态'
  }
  return '工作区无任何变更，非常干净'
})

/* ---------- 审查历史 ---------- */
/* 采集结果用英文枚举、界面映射中文（CLAUDE.md 铁律 10），键名同时用于
   .collect--<key> 的类名后缀。写成 Record<string, string> 而不是
   Record<CollectLevel, string>：查表用的键是后端给的 status，
   而它声明成 string（见 api/snapshots.ts），前端不替后端保证只有这两个值。
   真出现第三种时下面会原样显示它，而不是因为查不到键就说成「失败」——
   把一种没见过的状态报成一次明确的失败，比显示原始值更糟 */
const collectText: Record<string, string> = {
  success: '成功',
  failed: '失败',
}

type CollectLevel = 'success' | 'failed'

/* 触发方式。reviews.trigger_type 是英文枚举，界面映射中文（CLAUDE.md 铁律 10）。
   用 Record 而不是联合类型：后端说它是 string，出现第四种取值时原样显示，
   不硬兜成「手动」。这一页的「立即审查」产生 manual，调度器产生 scheduled，
   报告页反馈重评产生 feedback */
const triggerText: Record<string, string> = {
  manual: '手动',
  scheduled: '定时',
  feedback: '重评',
}

/* 评估结论的四档颜色。ai_status 落库和接口返回都是中文
   （Agent设计规范 3.1），直接按字面量分组：
   推进中=绿，存在风险 / 停滞=红，已完成=蓝（主色），证据不足 / 评估不可用=灰。
   认不出的状态不染色，继承这一行的灰色，至少不会把一个没见过的值读成风险 */
type VerdictTone = 'success' | 'danger' | 'info' | 'muted'

const verdictTone: Record<string, VerdictTone> = {
  推进中: 'success',
  存在风险: 'danger',
  停滞: 'danger',
  已完成: 'info',
  证据不足: 'muted',
  评估不可用: 'muted',
}

/* 每条快照上最新的一份报告。reviews 列表按 id DESC 返回（插入先后即业务先后），
   同一个 snapshot_id 第一次遇到的就是最新那份。
   反馈重评不采新快照、只追加报告，所以它挂在最近那条快照上：
   列表里这条快照的「触发」会变成「重评」，评估显示重评后的结论 */
const latestReviewBySnapshot = computed(() => {
  const map = new Map<number, ReviewListItem>()
  for (const review of reviews.value) {
    if (!map.has(review.snapshot_id)) map.set(review.snapshot_id, review)
  }
  return map
})

interface ReviewRow {
  /* 快照主键：既是 v-for 的 key（时间可能重复，同一秒内连点两次审查），
     也是报告页地址 /report/:id 里的 id */
  snapshotId: number
  time: string
  /* 触发方式的中文。这条快照没有报告（M2 只落快照、没跑 AI）时是 null */
  trigger: string | null
  collect: CollectLevel
  collectText: string
  /* 最新报告 ai_status 的中文值；没有报告或报告没结论时为 null */
  verdict: string | null
  /* 评估那一列的颜色修饰，取值为 null 时不染色 */
  tone: VerdictTone | null
  /* 最新报告的 reviews.id，用来拼 /report/:id?review=；没有报告时为 null */
  reviewId: number | null
  /* 后端存的是完整 SHA，展示时截前 7 位；采集失败的那条是 null，
     给 null 而不是空串——「没有提交号」和「提交号是空的」是两回事 */
  head: string | null
}

const reviewRows = computed<ReviewRow[]>(() =>
  snapshots.value.map((snapshot) => {
    const report = latestReviewBySnapshot.value.get(snapshot.id) ?? null
    /* 有报告时用报告的时间：反馈重评发生在采集之后，这一行既然代表
       「这条快照的最新结论」，执行时间也该是这份报告产生的时刻。
       没有报告的老快照退回采集时间 */
    const at = parseUtc(report?.created_at ?? snapshot.created_at)
    return {
      snapshotId: snapshot.id,
      time: at === null ? '—' : formatMoment(at),
      trigger: report === null ? null : (triggerText[report.trigger_type] ?? report.trigger_type),
      collect: snapshot.status === 'success' ? 'success' : 'failed',
      collectText: collectText[snapshot.status] ?? snapshot.status,
      verdict: report?.ai_status ?? null,
      tone: report?.ai_status == null ? null : (verdictTone[report.ai_status] ?? null),
      reviewId: report?.id ?? null,
      head: snapshot.head === null ? null : snapshot.head.slice(0, 7),
    }
  }),
)

/* ---------- 最近提交 ---------- */
interface CommitRow {
  hash: string
  subject: string
  author: string | null
  /* 已经排好版的时间文本；旧快照没有时间就是 null */
  time: string | null
}

/* 数据源是最近一条快照的 recent_commits。拆行规则在 utils/commitLine
   （报告页「原始快照」弹窗也解析同一列，规则只留一份）；
   这里再把原始时刻文本排成界面要的样式，分成三行是因为 hash、
   提交信息、作者 · 时间的字号和颜色都不同 */
function toCommitRow(line: string): CommitRow {
  const parsed = splitCommitLine(line)
  return {
    hash: parsed.hash,
    subject: parsed.subject,
    author: parsed.author,
    time: parsed.date === null ? null : formatCommitDate(parsed.date),
  }
}

/* '2026-11-03 11:50:13 +0800' → '11月3日 11:50'（按项目时区）。
   偏移解析在 utils/datetime 的 parseGitDate（报告页「原始快照」弹窗
   也解析同一列，规则只留一份）；这里只负责排版 */
function formatCommitDate(text: string): string | null {
  const date = parseGitDate(text)
  return date === null ? null : formatMoment(date)
}

const commitRows = computed<CommitRow[]>(() =>
  (latest.value?.recent_commits ?? []).map(toCommitRow),
)

/* 窄屏下「最近提交」默认显示几条。连同这个数和它加一的关系写在这里：
   style 里那条 nth-child(n + 6) 就是它加一，改这里要一起改那边 */
const COMMIT_PREVIEW_COUNT = 5

/* 窄屏的展开状态。初值 false = 收起，只看前几条。
   大屏用不到它：那边是卡片内滚动（见 style 里的 .commit-toggle） */
const commitsExpanded = ref(false)

function toggleCommits(): void {
  commitsExpanded.value = !commitsExpanded.value
}

/* ---------- 近 14 天提交活动（本地仓库） ---------- */
/* 数据来自 GET /api/projects/:id/trends?days=14：后端按项目时区切日、
   现跑 git log 聚合。这张图画的是**提交活动**，不是进度：铁律 1 说
   Git 活动不等于业务进度，所以它不参与任何计算 */
const commitTrend = ref<CommitTrend | null>(null)
const commitTrendLoading = ref(false)
const commitTrendError = ref('')

const commitTrendHasActivity = computed(
  () =>
    commitTrend.value !== null &&
    commitTrend.value.counts.length > 0 &&
    commitTrend.value.counts.some((count) => count > 0),
)

/* 横轴左端日期，直接取后端返回的 dates[0]，重排成 M月D日；
   不前端自己推日期，跨时区会错一格 */
const commitTrendFrom = computed(() => {
  const first = commitTrend.value?.dates[0]
  if (first === undefined) return ''
  const [, month = '', day = ''] = first.split('-')
  return `${Number(month)}月${Number(day)}日`
})

async function loadCommitTrend(id: number): Promise<void> {
  commitTrendLoading.value = true
  commitTrendError.value = ''
  try {
    const result = await getCommitTrend(id, 14)
    /* 请求期间项目可能已切换，旧项目的响应不能落到新项目卡片上 */
    if (projectId.value !== id) return
    commitTrend.value = result
  } catch {
    if (projectId.value !== id) return
    commitTrend.value = null
    commitTrendError.value = '获取提交趋势失败'
  } finally {
    if (projectId.value === id) commitTrendLoading.value = false
  }
}

/* 本地项目才拉提交趋势；外部项目没有本地提交，清掉展示状态。
   isExternal 依赖项目列表和快照，任何一路后到翻转都会重新判断 */
watch(
  () => [projectId.value, isExternal.value, loading.value, projectStore.loaded] as const,
  ([id, external, isLoading, projectsLoaded]) => {
    if (external) {
      commitTrend.value = null
      commitTrendError.value = ''
      commitTrendLoading.value = false
      return
    }
    /* 等页面数据和项目列表都回来再判断接入方式：深链接首次进入时
       loading 还是 true、store.projects 还是空的，isExternal 会暂时为
       false，这时发请求会把外部项目的 /trends 打出去（后端只能回 400） */
    if (isLoading || !projectsLoaded) return
    if (!Number.isInteger(id) || id <= 0) return
    void loadCommitTrend(id)
  },
  { immediate: true },
)

/* ---------- PR 活跃度趋势（外部项目） ---------- */
/* 数据来自 GET /api/projects/:id/pr-trends（server/src/routes/projects.ts）。
   后端现拉 PR 列表再按项目时区切日，不读快照：快照只留最近 10 个 PR，
   覆盖不了 14 天窗口。 */
const prTrend = ref<PrTrendsResult | null>(null)
const prTrendLoading = ref(false)
const prTrendError = ref('')
/* true 表示错误是后端凭据解密失败（CREDENTIAL_DECRYPT_FAILED），
   需要显示「去设置页」的重新授权入口 */
const prTrendCredentialInvalid = ref(false)

/* 图表有没有东西可画：14 天全 0 和「接口返回空数组」都算没活动。
   MiniBarChart 本身能处理空数组（画一条空基线），
   但一张空基线图会被读成「数据没加载出来」，换一句文案更清楚 */
const prTrendHasActivity = computed(
  () =>
    prTrend.value !== null &&
    prTrend.value.counts.length > 0 &&
    prTrend.value.counts.some((count) => count > 0),
)

/* 给模板一个非空数组：模板里的 v-else-if 走的是 computed，
   TS 没法据此把 prTrend 收窄成非 null，这里统一兜底 */
const prTrendCounts = computed(() => prTrend.value?.counts ?? [])

/* 横轴左端的展示文案。days 已经由后端按项目时区切好，
   这里只把 'YYYY-MM-DD' 重排成 'M月D日'——不再转 Date 再按本地时区取值，
   那等于把同一个日期按第二个时区解释一遍，可能差一天 */
const prTrendFromLabel = computed(() => {
  const first = prTrend.value?.days[0]
  if (first === undefined) return ''
  const [, month = '', day = ''] = first.split('-')
  return `${Number(month)}月${Number(day)}日`
})

/* 拉 PR 趋势。失败 / 超时只把这一段换成红字，不影响页面上其他卡片——
   统计方块、审查历史都不依赖它 */
async function loadPrTrends(id: number): Promise<void> {
  prTrendLoading.value = true
  prTrendError.value = ''
  prTrendCredentialInvalid.value = false

  try {
    const result = await getProjectPrTrends(id)
    /* 请求最长可以跑 15 秒，期间地址可能已经切到另一个项目；
       A 的响应不能落到 B 的卡片上 */
    if (projectId.value !== id) return
    prTrend.value = result
  } catch (err) {
    if (projectId.value !== id) return
    prTrend.value = null
    if (err instanceof ApiError && err.code === 'CREDENTIAL_DECRYPT_FAILED') {
      prTrendError.value = '平台授权已失效，请到设置页重新保存 Token。'
      prTrendCredentialInvalid.value = true
      return
    }
    /* 其余错误（平台限流、网络等）展示后端给的原因；没有 message 时
       才退回通用文案 */
    prTrendError.value = err instanceof Error && err.message ? err.message : '拉取 PR 数据失败'
  } finally {
    if (projectId.value === id) prTrendLoading.value = false
  }
}

/* 去设置页的「平台集成」Tab 重新保存 Token */
function goPlatformSettings(): void {
  void router.push({
    name: 'settings',
    params: { id: projectId.value },
    query: { tab: 'platform' },
  })
}

/* 只在确认是外部项目后拉：本地项目这条接口会回 400，白跑一次请求。
   isExternal 依赖项目列表和快照两路数据，哪一路后到都会让它翻转，
   所以监听它本身，而不是绑在某个加载函数的末尾 */
watch(
  () => [projectId.value, isExternal.value] as const,
  ([id, external]) => {
    if (!external || !Number.isInteger(id) || id <= 0) return
    void loadPrTrends(id)
  },
  { immediate: true },
)
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

.git {
  display: flex;
  flex-direction: column;
  gap: 24px;
  width: 100%;
  /* 撑满 .content 的内容盒，两栏区才有确定高度可分。
     min-height: 0 允许视口变矮时被压缩，溢出交给 .content 统一滚动；
     不再写死 700px 保底——矮视口下那会顶破布局，侧栏和顶栏被挤着走 */
  height: 100%;
  min-height: 0;
}

/* ---------- 标题区 ---------- */
.page-header {
  display: flex;
  flex-direction: column;
  gap: 8px;
  /* 不参与伸缩，高度就是内容高度 */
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

  /* 全局 .page-title（index.scss）里的颜色写死成 #1f2329，值恰好等于
     $color-text-primary，这里改成引用变量。类名是 .page-title 而非
     .page-header-title，拼不出 &-title，只能后代嵌套。
     scoped 编译成 .page-header .page-title[data-v-x]，
     优先级高于全局那条 .page-title */
  .page-title {
    color: $color-text-primary;
  }

  /* 副标题没有全局样式，得自己写（OverviewView 也是这么做的） */
  .page-subtitle {
    margin: 0;
    font-size: 13px;
    color: $color-text-secondary;

    &-fail {
      color: $color-danger;

      &-icon {
        margin-right: 2px;
        font-size: 15px;
        vertical-align: -1px;
      }
    }

    &-reason {
      display: block;
      font-size: 12px;
      color: $color-danger;
      white-space: normal;
    }

    /* 「上次成功审查」后面那句计划文案。用主文字色把它从灰色口径里拎出来：
       它说的是当前配置，不是「上次发生了什么」 */
    &-plan {
      color: $color-text-primary;
    }
  }
}

/* ---------- 加载中 / 加载失败 ---------- */
/* 占掉统计方块和两栏区的位置。flex: 1 让它吃掉标题区之外的高度——
   视口越高，中间压着的空白越多，文字始终居中。
   min-height 用卡片那一档，免得标题区下方只剩一条窄缝 */
.page-state {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 1;
  min-height: $card-min-height;
  font-size: 13px;
  color: $color-text-secondary;

  /* 加载失败：用危险色，和「还没有数据」区分开 */
  &--error {
    color: $color-danger;
  }
}

/* ---------- 按钮 ---------- */
/* 和 OverviewView / PlanView / AddProjectView 里的 .btn 是同一套外观。
   四份重复是已知的账：抽成公共组件要动四个页面，现在先按页面各写一份，
   改样式时四处一起改 */
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  /* 不许被 flex 压缩：文字长的按钮才不会被挤变形 */
  flex: 0 0 auto;
  gap: 5px;
  height: 32px;
  padding: 0 16px;
  font-size: 13px;
  font-weight: 600;
  /* button 默认用系统 UI 字体，中文会跟页面其他文字不一致 */
  font-family: inherit;
  border-radius: 6px;
  cursor: pointer;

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

/* ---------- 统计方块 ---------- */
/* 外观和内部排布都在 StatsCard 里（三个页面共用）。
   另外 ≤768px 那一档（2×2）也在那个组件里，这一页不用再写 */

/* ---------- 两栏区 ---------- */
.two-columns {
  display: flex;
  gap: 16px;
  /* 吃掉标题区和统计方块之外的高度。
     这里刻意不写 min-height: 0（OverviewView 也留了默认的 auto）：
     写了的话两栏能被一直压到 0，卡片内容无处可去只能溢出 */
  flex: 1;
  min-height: $card-min-height;

  /* 两栏都参与 flex 分配，比例 7 : 4.5 */
  .left-column {
    display: flex;
    flex: 7;
    flex-direction: column;
    gap: 16px;
    /* 允许被右栏挤压，否则长内容会把两栏撑破 */
    min-width: 0;

    /* 左栏两张卡片平分高度。两张都是三行数据的表格，
       没有哪张该更高，给同一个 flex 值；下限交给 .two-columns 那条 min-height */
    .file-card,
    .history-card {
      flex: 1;
    }
  }

  .right-column {
    display: flex;
    flex: 4.5;
    flex-direction: column;
    gap: 16px;
    /* 参与 flex 分配后必须允许收缩，理由同左栏 */
    min-width: 0;

    .commit-card {
      flex: 1;
    }
  }
}

/* ---------- 卡片 ---------- */
/* 每张卡片 = 标题栏 + 内容区。
   内边距不挂整体、分别挂在标题栏和内容区（见 .card-header / .card-body），
   标题栏底部那条分割线才能顶到卡片左右边缘 */
.block {
  display: flex;
  flex-direction: column;
  /* 卡片自己不滚动：overflow: hidden 兜住圆角和内容，滚动交给 .card-body，
     标题栏才能钉在卡片顶部不跟着滚。这个 overflow 还有第二个作用——
     让卡片的自动最小高度变成 0（内容为 visible 时自动最小高度才等于
     内容高度），卡片才压得下去 */
  overflow: hidden;
  font-size: 13px;
  color: $color-text-secondary;
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;
}

/* ---------- 卡片标题栏 ---------- */
.card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex: 0 0 auto;
  height: 44px;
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

/* 标题栏右侧的灰色小字（「只读取文件名与统计」）。
   和 .card-action 一样不带按钮外观，但颜色是次色不是主色——
   这不是一个能点的动作 */
.card-hint {
  font-size: 12px;
  color: $color-text-secondary;
}

/* 标题栏右侧的蓝色文字按钮。不复用 .btn——那是页面级按钮，带高度、边框和圆角 */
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

/* ---------- 卡片内容区 ---------- */
.card-body {
  flex: 1;
  /* min-height: 0 不能省：不加的话自动最小高度等于内容高度，
     内容一多就把卡片顶高，overflow-y: auto 直接失效 */
  min-height: 0;
  overflow-y: auto;
}

/* 两张表格卡片改由表格自己滚（见下面 .file-table / .history-table）。
   这一层再滚一次不行：表头的 sticky 认的是最近的那个滚动容器，
   两层都设 overflow-y 时外层先滚，表头照样会跟着走掉。
   改成 flex 列是为了给表格一个确定高度的参照，表格的 flex: 1 才成立 */
.file-card .card-body,
.history-card .card-body {
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

/* ---------- 卡片内的表格（工作区文件 / 审查历史，共用外观） ---------- */
/* 不用 table，改用 CSS Grid：表头行和数据行套用同一个 --cols，
   「上下对齐」只取决于那一处，不会再出现两边各算一次宽度的情况。
   两张表只有列宽不同，其余声明合并成组选择器，免得各抄一份之后各自漂移。

   --cols 定义在容器上而不是表头/行上：自定义属性会继承，
   子元素直接写 var(--cols)，列宽就只有这一个来源。
   每一档都用 fr——按剩余空间分配，行里文字长短不改变列宽，
   表头和数据行才不会错开 */
.file-table {
  /* minmax(0, …) 不能省：fr 的默认最小值是 auto，单元格内容一长
     （比如 +12345 / -6789）就会把这一列撑宽。每个数据行都是独立的网格，
     被撑宽的那一行就和表头、和其他行错开了；
     改成最小 0 之后列宽只由 fr 比例决定 */
  --cols: minmax(0, 6fr) minmax(0, 2fr) minmax(0, 2fr);
}

.history-table {
  --cols: 2.4fr 1fr 1.4fr 2.2fr 1.4fr;
}

/* 两张表都要填满卡片内容区：三行平分的是「内容区高度减去表头」，
   不填满就没有余量可分，flex 也就无从分配。

   滚动发生在这一层，而不是外层的 .card-body（原因见下面
   .file-card .card-body 那条）。表格因此用 flex: 1 而不是 height: 100%：
   100% 是一个和内容区等高的定值，行数一多内容就溢出到盒子外面，
   表头的 sticky 又被自己的包含块（这个定高盒子）框住，滚过一屏就跟着走掉。
   flex: 1 让盒子吃掉内容区的高度，包含块覆盖全部行，表头才钉得住 */
.file-table,
.history-table {
  display: flex;
  flex-direction: column;
  flex: 1;
  /* 表格自己滚，撑不下时不许把卡片顶高 */
  min-height: 0;
  width: 100%;
  /* 表头的 sticky 就以这一层为滚动容器：表头钉住，行从它下面滑过 */
  overflow-y: auto;
}

/* 表头行：浅灰底、左对齐 + 底部贯穿整卡的分割线。
   左对齐是必须的：表头文字要和下方数据行同一列的左边缘贴齐，
   居中的话文字左右留白随列宽变化，对不上数据那一列 */
.file-table-head,
.history-table-head {
  display: grid;
  grid-template-columns: var(--cols);
  align-items: center;
  column-gap: 12px;
  /* 表头固定占 36px，不许被三行挤矮 */
  flex: 0 0 auto;
  /* 钉在表格滚动区的上沿（滚动容器就是 .file-table / .history-table）。
     top: 0 贴着它的上沿；z-index 只用来压过同表的数据行，1 就够。
     底色必须不透明：行从下面滑过，半透明的话文字会从字缝里透出来。
     用 $color-bg-th（值同 $color-bg-sidebar，都是 #f7f8fa），
     语义是「表头底色」，和侧栏撞色只是当前取值相同 */
  position: sticky;
  top: 0;
  z-index: 1;
  height: 36px;
  font-size: 12px;
  font-weight: 600;
  text-align: left;
  color: $color-text-secondary;
  background: $color-bg-th;
  border-bottom: 1px solid $color-border;
}

/* 数据行。两张表排布完全一致，只有文字颜色不同（在下面各自那条规则里） */
.file-table-row,
.history-table-row {
  display: grid;
  grid-template-columns: var(--cols);
  align-items: center;
  column-gap: 12px;
  font-size: 13px;
  border-bottom: 1px solid $color-border;
  /* flex: 1 = 1 1 0%。basis 为 0 意味着余量全由 flex-grow 决定，
     行里文字多少都不改变分行结果。
     刻意不写 min-height: 0：自动最小高度等于内容高度，正好当窄屏的兜底
     ——那时 .card-body 变成 auto 高度、没有余量可分，
     靠它把行托在文字高度上，而不是塌成 0 */
  // flex: 1;
  padding: 10px 0;
}

/* 表格左右各内缩 16px，和 .card-header 里的标题左边缘对齐。
   内边距挂在首尾单元格上、不挂表格容器：挂外层会把表头灰底和行分割线
   一起内缩，而这两条要横贯整个卡片。
   表头行也要挂：表头文字左对齐后，首格少了这 16px 就会从卡片边缘起算，
   和下方数据行错开 16px */
.file-table-head,
.file-table-row,
.history-table-head,
.history-table-row {
  > :first-child {
    padding-left: 16px;
  }

  > :last-child {
    padding-right: 16px;
  }
}

/* 两张表的最后一行都不画底边线：它下面紧挨着卡片下边框，
   再画一条会叠成双线 */
.file-table-row:last-child,
.history-table-row:last-child {
  border-bottom: none;
}

/* 工作区文件表：文件名用主色（那是这一行真正的内容） */
.file-table-row {
  color: $color-text-primary;
}

.file-name {
  /* 长路径不许把这一列顶宽、把后面两列挤没 */
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  /* 路径用等宽字体：斜杠、点、扩展名在等宽下更容易竖向对齐着扫读 */
  font-family: 'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, monospace;
  font-size: 12px;
  color: $color-text-primary;
}

/* 变更类型色块。各档底色都从已有的状态色派生（rgba 的 alpha 调淡），
   不为这一处新增色值变量——颜色来源仍然只有 variables.scss 那几个 */
.file-status {
  display: inline-block;
  padding: 2px 8px;
  font-size: 12px;
  line-height: 16px;
  border-radius: 4px;

  /* 修改用浅蓝。它是最常见的一档，用主色的淡底压住，
     不让满屏的「修改」比新增/删除还抢眼 */
  &--modified {
    color: $color-primary;
    background: rgba($color-primary, 0.08);
  }

  &--added {
    color: $color-success;
    background: rgba($color-success, 0.1);
  }

  /* 删除用危险色。和「新增」的绿是对称的两头，
     用户扫一眼就能看出工作区里是加东西还是少东西 */
  &--deleted {
    color: $color-danger;
    background: rgba($color-danger, 0.08);
  }

  /* 重命名用紫色：既不是增也不是删，和修改的蓝拉开距离。
     色值在 variables.scss 的 $color-purple */
  &--renamed {
    color: $color-purple;
    background: rgba($color-purple, 0.08);
  }

  /* 未跟踪用警告黄。真实数据里到不了这一档（后端把 ?? 过滤掉了，
     只留 untracked_count 计数），样式备着是为了接上后端时不用再改一遍 */
  &--untracked {
    color: $color-warning;
    background: rgba($color-warning, 0.1);
  }

  /* 兜底档：没认出具体动作（冲突 U、空状态码等）用中性灰，
     不借任何一个状态色——说「变更」已经是结论的下限了 */
  &--changed {
    color: $color-text-regular;
    background: $color-hover-bg;
  }
}

/* 工作区文件表的空状态。和表格一样占满卡片内容区、文字居中；
   窄屏下卡片高度由内容撑开，padding 保证这一行不会被压成一条缝 */
.file-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 1;
  padding: 24px 16px;
  font-size: 13px;
  color: $color-text-secondary;
}

/* 变更列：+X / -Y。等宽字体让数字宽度一致，多行并排时不会左右抖；
   不折行，「+1234 / -567」被挤成两行就读不出一对了 */
.file-change {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: 'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, monospace;
  font-size: 12px;
  font-variant-numeric: tabular-nums;

  /* 新增绿、删除红，和状态标签用的是同一组状态色。
     分隔符退成次色，不让斜杠和数字抢对比度 */
  &-add {
    color: $color-success;
  }

  &-del {
    color: $color-danger;
  }

  &-sep {
    color: $color-text-secondary;
  }
}

/* ---------- Pull Requests 表（外部平台） ---------- */
/* 四列：编号 / 标题 / 作者 / 状态。标题吃掉剩余宽度（minmax(0, …) 防止
   长标题把整行撑宽），其余三列按内容取固定比例 */
.pr-table {
  --cols: minmax(0, 1fr) minmax(0, 6fr) minmax(0, 2fr) minmax(0, 1.4fr);
}

.pr-number {
  font-family: 'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, monospace;
  font-size: 12px;
  color: $color-primary;
  text-decoration: none;

  &:hover {
    text-decoration: underline;
  }

  &:focus-visible {
    outline: 2px solid $color-primary;
    outline-offset: 2px;
  }
}

.pr-title,
.pr-author {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pr-title {
  color: $color-text-primary;
}

.pr-author {
  font-size: 12px;
  color: $color-text-secondary;
}

/* PR 状态色块。语义和审查结论一致：open 是主色（还在进行）、
   merged 用绿色（已落地）、closed 用中性灰（改动未被采纳，不是失败） */
.pr-status {
  display: inline-block;
  padding: 2px 8px;
  font-size: 12px;
  line-height: 16px;
  border-radius: 4px;

  &--open {
    color: $color-primary;
    background: rgba($color-primary, 0.08);
  }

  &--merged {
    color: $color-success;
    background: rgba($color-success, 0.1);
  }

  &--closed {
    color: $color-text-regular;
    background: $color-hover-bg;
  }
}

/* 右栏「数据来源」卡片：三行元信息 + 一句口径说明。
   不参与 commit-list 的滚动逻辑，内容少，直接按内容排 */
/* 行间距。display / padding 由 .commit-card .card-body 提供 */
.source-body {
  gap: 8px;
}

.source-note {
  margin: 8px 0 0;
  font-size: 12px;
  line-height: 1.5;
  color: $color-text-secondary;
}

/* ---------- PR 活跃度趋势 ---------- */
/* 钉在卡片底部：上面几行元信息靠上排，由 margin-top: auto 吃掉中间的
   剩余高度，把这一段推到卡片下沿（卡片的 flex: 1 让它撑满右栏）。
   内容多到撑满时 auto 归零，图表自然跟在说明后面、随卡片一起滚 */
.pr-activity {
  margin-top: auto;
  padding-top: 12px;
  border-top: 1px solid $color-border;
}

/* 标题左、标签右，两端对齐 */
.pr-activity-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
}

.pr-activity-title {
  /* h3 默认有 margin */
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  color: $color-text-primary;
}

/* 「仅统计最近 300 条」小标签。灰色、不抢眼：它只是提醒，
   不是状态；不用主色，免得和真实数据的强调色混在一起 */
.trend-tag {
  flex: 0 0 auto;
  padding: 1px 6px;
  font-size: 11px;
  line-height: 16px;
  color: $color-text-secondary;
  background: $color-hover-bg;
  border-radius: 4px;
}

/* 图表的加载 / 失败 / 空态。占的是图表的位置，行高接近作图区的
   一半，卡片高度由右栏决定，不会因为换了一句话就跳 */
.pr-activity-state {
  margin: 0;
  padding: 16px 0;
  font-size: 12px;
  line-height: 18px;
  text-align: center;
  color: $color-text-secondary;

  &--error {
    color: $color-danger;
  }
}

/* 凭据失效时的「去设置页」按钮：和错误文案同一段，蓝字下划线 */
.pr-activity-link {
  margin-left: 6px;
  padding: 0;
  font: inherit;
  color: $color-primary;
  background: none;
  border: none;
  text-decoration: underline;
  cursor: pointer;
}

/* 平台 + 仓库的外链。整串（标识块、文字、↗）都是点击区，
   颜色由平台修饰类给，悬停只加下划线、不换色 */
.source-link {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  /* 放进 .note-line 的 flex 行里时要能被压窄，否则长仓库名会把右栏撑破 */
  min-width: 0;
  font-size: 13px;
  /* 认不出的平台（老库脏值）先给主文字色，下面三个修饰类再覆盖 */
  color: $color-text-primary;
  text-decoration: none;

  &:hover .source-link-text {
    text-decoration: underline;
  }

  &:focus-visible {
    outline: 2px solid currentColor;
    outline-offset: 2px;
    border-radius: 4px;
  }
}

.source-link-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 外链指示。不参与收缩，仓库名再长也留着它 */
.source-link-arrow {
  flex: 0 0 auto;
  font-size: 12px;
  opacity: 0.8;
}

/* 平台标识块：18px 圆角小方块，白字。
   文字色和底色都取所在修饰类的那一个品牌色，换平台时两处一起变 */
.platform-mark {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  min-width: 18px;
  height: 18px;
  padding: 0 4px;
  font-size: 9px;
  font-weight: 700;
  line-height: 1;
  color: #fff;
  /* 认不出的平台用中性灰，修饰类再换成品牌色 */
  background: $color-text-secondary;
  border-radius: 4px;
}

.source-link--github {
  color: $color-brand-github;

  .platform-mark {
    background: $color-brand-github;
  }
}

.source-link--gitee {
  color: $color-brand-gitee;

  .platform-mark {
    background: $color-brand-gitee;
  }
}

.source-link--gitlab {
  color: $color-brand-gitlab;

  .platform-mark {
    background: $color-brand-gitlab;
  }
}

/* 审查历史表：文字列整列灰色（只有「采集」自带颜色）。
   主色留给上面那张表——这一张是历史记录，不该和当前状态抢眼 */
.history-table-row {
  color: $color-text-secondary;
}

/* 「未生成」「—」这两格的取值：比同一行其他文字再淡一档，
   一眼能看出这是「没有」而不是一个真的值。
   用 $color-text-disabled，不另配色值 */
.history-empty {
  color: $color-text-disabled;
}

/* 「评估」那一格的结论文字，同时是报告页的入口。
   默认去掉链接下划线：设计稿上它就是一行普通文字，不是蓝色链接；
   颜色由 --success / --danger / --info / --muted 四档决定，
   认不出的状态不加修饰类，继承整行的灰色 */
.history-verdict {
  color: inherit;
  text-decoration: none;

  &--success {
    color: $color-success;
  }

  &--danger {
    color: $color-danger;
  }

  /* 已完成用主色（蓝），和平稳推进的绿区分开 */
  &--info {
    color: $color-primary;
  }

  &--muted {
    color: $color-info;
  }
}

/* 圆点 + 文字标签：和 OverviewView 的 .collect 同一套几何。
   后缀直接来自 mock 数据的枚举值；颜色只在这些规则里各写一次，
   文字继承 color、圆点取 currentColor，两者不会只改了一边 */
.collect {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.collect--success {
  color: $color-success;
}

.collect--failed {
  color: $color-danger;
}

.collect-dot {
  flex: 0 0 auto;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}

/* ---------- 最近提交卡片 ---------- */
/* 内容区分两段：上半提交列表、下半活动图。
   列表 flex: 1 吃掉剩下的高度、自己滚；活动图固定高度钉在卡片底部。
   这样提交条数变多时往下滚的是列表，横轴那行日期不会跟着跑出视野 */
.commit-card .card-body {
  display: flex;
  flex-direction: column;
  padding: 12px 16px;
}

.commit-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}

/* 「展开全部 / 收起」按钮。桌面端整条不出现：大屏的列表自己滚，
   条数再多也只是拖动滚动条，没有折叠这回事。
   这里只负责藏起来，外观全在窄屏那一段里写 */
.commit-toggle {
  display: none;
}

.commit-item {
  /* 下面那条分割线要绝对定位到条目的上边缘 */
  position: relative;

  /* 条目之间的分割线。用伪元素画而不是 border-top：
     border 会把每个条目顶高 1px，滚动区的高度和条数就对不上了。
     绝对定位不占高度 */
  & + &::before {
    content: '';
    position: absolute;
    top: 0;
    right: 0;
    left: 0;
    height: 1px;
    background: $color-border;
  }

  /* 上下各留 10px，条目之间才不会贴在一起 */
  padding: 10px 0;
}

/* 第一行：圆点 + 短 hash */
.commit-hash {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 600;
  line-height: 18px;
  color: $color-text-primary;
}

/* 圆点。取时间线那个圆点的颜色：语义一样（列表里的一个标记点），
   不是状态色——这条提交没有「好坏」之分 */
.commit-dot {
  flex: 0 0 auto;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: $color-timeline-dot;
}

/* 第二行：提交信息。可能很长，单行省略——
   这条信息的右栏本来就窄，折行会把每一条撑成三四个像素行，
   一屏放不下几条 */
.commit-subject {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  line-height: 18px;
  color: $color-text-regular;
}

/* 第三行：作者 · 时间。采集格式带上这两项之后加回来的。
   旧快照没有这两项，那一行不渲染（见模板里的 v-if） */
.commit-meta {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  line-height: 18px;
  color: $color-text-secondary;
}

/* ---------- 近 14 天提交活动 ---------- */
/* 和上方列表之间 12px。margin 而不是 gap：这是卡片内容区里两段中的后一段，
   用 gap 要给整个 .card-body 加，会把内边距那部分的间距也一起改掉。
   柱子、横轴的样式都在 MiniBarChart 里，和 PR 活跃度趋势共用一份 */
.activity {
  flex: 0 0 auto;
  margin-top: 12px;
}

/* 提交趋势的加载 / 失败 / 空态：和 PR 趋势同一套排版 */
.activity-state {
  margin: 0;
  padding: 16px 0;
  font-size: 12px;
  line-height: 18px;
  text-align: center;
  color: $color-text-secondary;

  &--error {
    color: $color-danger;
  }

  &--empty {
    padding: 6px 0 0;
  }
}

/* ---------- 说明区 ---------- */
/* 竖线、内边距、行间距由 NoteTip 接管（见 components/common/NoteTip.vue），
   模板上用 --loose 保持原来 6px 的行间距、--fixed 让它不参与右栏伸缩。
   这里只剩每行自己的排版 */

/* 段落自带的上下外边距会撑开 NoteTip 的 gap，统一抹掉 */
.note-tip p {
  margin: 0;
}

/* Git / 计划两行。强标签在左、摘要值在右，同一行内 |
   align-items: center 让 emoji 图标和文字在一条线上 */
.note-line {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 13px;
  line-height: 1.4;

  strong {
    font-weight: 600;
    color: $color-text-primary;
  }

  /* 摘要值可能带分支名（「分支从 feature/xxx 切换到 main」），长度不受控。
     不给 min-width: 0 的话，它的自动最小宽度是内容宽度，会把整行撑出右栏 */
  > span:last-child {
    min-width: 0;
  }
}

/* 「立即审查」请求失败那一行。说明区整体是灰色的口径文字，
   这一行说的是刚才那次操作的结果，用危险色把它区分出来，
   不然后面的「本地只读采集…」会把它读成又一条口径说明 */
.note-line--danger {
  color: $color-danger;
}

/* 图标。Vant 图标不在这里用（说明区不是按钮也不是状态标记），
   emoji 自带颜色，给一点透明度让它退到文字后面 */
.icon {
  font-size: 12px;
  opacity: 0.8;
}

/* 有变化用主文字色，无变化用次色——扫一眼就能分清哪一行值得看 */
.text-active {
  color: $color-text-primary;
}

.text-inactive {
  color: $color-text-secondary;
}

/* ---------- 窄屏（≤ $breakpoint-lg）：放弃「两栏并排 + 卡片内滚动」 ---------- */
/* 默认是「两栏等高 + 卡片内滚动」的仪表盘形态。窄屏下两栏并排会把卡片
   压得又窄又扁，改成上下堆叠、高度由内容撑开，溢出交给 .content 统一滚动。
   .layout 始终锁在视口高度，侧栏和顶栏不跟着滚。
   这些选择器与默认规则优先级相同，靠源码顺序在后覆盖。

   ≤768px 那一段（表格改卡片、底部导航）本轮没做，见 CLAUDE.md 第六点五节 */
@media (max-width: $breakpoint-lg) {
  /* 高度交还内容：两栏堆叠后由 .content 滚动，内容高一点没关系 */
  .git {
    height: auto;
    min-height: 0;
  }

  .two-columns {
    flex: none;
    min-height: 0;
    flex-direction: column;

    .left-column,
    .right-column {
      /* 去掉 7 : 4.5 的宽度比例，各自占满整行 */
      flex: none;
      width: 100%;
    }

    /* 三张卡片去掉高度比例，改由内容撑高。
       同时撤掉 .block 的 overflow: hidden：卡片高度交给内容，不再需要裁切，
       滚动也随之不会发生在 .card-body 里（它没有确定高度，overflow-y 不生效） */
    .file-card,
    .history-card,
    .commit-card {
      flex: none;
      height: auto;
      overflow: visible;
    }
  }

  /* 表格没有确定高度，三行不再是「平分剩余空间」，各自回到内容高度。
     表格卡片的高度因此由行数撑开——这正是窄屏想要的形态 */
  .file-table-row,
  .history-table-row {
    flex: none;
    padding: 12px 0;
  }

  /* ---------- 两张表改成横向滚动 ---------- */
  /* 窄屏下卡片铺满整行，但列数没变，硬塞进去只能把字压小或者把列删掉。
     删列等于丢信息（审查历史那五列一列都去不掉），所以横向滚：
     一次多滚一下，比看不清强。

     overflow-x 挂在表格容器上、min-width 挂在表头行和数据行上——
     这两处分工不能对调。容器留着 width: 100% 当滚动窗口，
     行比它宽才有东西可滚；把 min-width 写在容器上，容器自己会被撑到
     那么宽、等于没滚，滚动会落到 .card-body 上（它的 overflow-y: auto
     按规范会把 overflow-x 也算成 auto）。那样滚是能滚，
     但滚动容器和 sticky 元素分在两处，以后再动 .card-body 就会散架 */
  .file-table,
  .history-table {
    overflow-x: auto;
    /* overflow-x 一旦不是 visible，overflow-y 按规范会自动变成 auto，
       表格会被误判成能纵向滚的容器。行高已经由上面的 padding 撑开，
       这里写明 hidden 把纵向关掉 */
    overflow-y: hidden;
  }

  /* 列宽按「最挤的那一列够不够」估，不是取整数：
     文件表 3 列，扣掉首尾各 16px 内边距和两个 12px 列间距（共 56px），
     420px 下文件列按 6fr 分到约 218px，中等长度的路径不用省略号；
     历史表 5 列，扣掉 32 + 4×12 = 80px，560px 下「执行时间」按 2.4fr
     分到约 137px，「10月16日 09:00」放得下，HEAD 那列也有 80px 装 7 位短 hash */
  .file-table-head,
  .file-table-row {
    min-width: 420px;
  }

  .history-table-head,
  .history-table-row {
    min-width: 560px;
  }

  /* PR 表 4 列（编号 / 标题 / 作者 / 状态）。标题列要留够能认出是哪个 PR，
     480px 扣掉首尾内边距和 3 个列间距后标题约 260px，比文件表的 420px 宽一档 */
  .pr-table .file-table-head,
  .pr-table .file-table-row {
    min-width: 480px;
  }

  /* 第一列钉在左边：横向滚动时它不动，滚到右边仍知道这一行说的是谁。
     行本身是网格，sticky 加在首格上即可，剩下的列照常跟着滚 */
  .file-table-head,
  .file-table-row,
  .history-table-head,
  .history-table-row {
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
  .file-table-head > :first-child,
  .history-table-head > :first-child {
    background: $color-bg-th;
  }

  .file-table-row > :first-child,
  .history-table-row > :first-child {
    background: $color-bg-page;
  }

  /* 提交列表不再需要自己滚 */
  .commit-list {
    overflow: visible;
  }

  /* 收起时只留前 5 条。第 6 条起藏起来，点「展开全部」再放出来。
     6 = script 里的 COMMIT_PREVIEW_COUNT + 1，改那个常量要一起改这里 */
  .commit-list:not(.commit-list--expanded) .commit-item:nth-child(n + 6) {
    display: none;
  }

  /* 展开后卡片变高，滚动交给 .content——列表本来就是 overflow: visible
     （上面那条），不用额外做「取消滚动限制」 */
  .commit-toggle {
    display: flex;
    align-items: center;
    justify-content: center;
    /* 不被上面的列表压扁 */
    flex: 0 0 auto;
    width: 100%;
    /* 移动端触控目标下限 44px（CLAUDE.md 第六点五节）。
       文字居中靠 align-items 和 justify-content，不用 padding */
    min-height: 44px;
    padding: 0;
    font-size: 12px;
    /* button 默认用系统 UI 字体，中文会跟页面其他文字不一致 */
    font-family: inherit;
    color: $color-primary;
    background: transparent;
    border: none;
    /* 按钮上方那条分割线。条目之间的分割线是 .commit-item 画的
       （& + &::before），最后一条没有下边线，这一条正好接在下面 */
    border-top: 1px solid $color-border;
    cursor: pointer;
  }
}
</style>

<!-- 「立即审查」的两种提示：在途时的 Loading，撞上定时任务时的纯文字提示。
     这一段不写 scoped：Vant 的 Toast 是 teleport 到 body 上的，
     scoped 选择器要求节点带本组件的 data-v 属性，弹到 body 上的那一块没有，
     永远匹配不上。类名带了 review 前缀，不会波及页面上的其他元素。
     （样式本身按需引入，见 script 顶部的 vant/es/toast/style） -->
<style lang="scss">
@use '@/styles/variables' as *;

/* 和 ReportDetailView 的自绘提示同一套外观：白底、细边框、主文字色，
   不跟 Vant 默认的深色块——这个系统里没有一处是深色浮层，
   突然弹一个黑块出来，看着像别的应用的东西。
   选择器写成 .van-toast.xxx（两个类）而不是单独的 .review-toast：
   Vant 的 .van-toast 也是单类，谁覆盖谁取决于样式注入的先后，
   那样会在打包顺序变化时悄悄失效。
   Loading 和纯文字两种形态共用这一个类，只差一个 Loading 图标 */
.van-toast.review-toast {
  /* Vant 的这几项是在 :root 上定义的 CSS 变量，类级覆盖优先级更高。
     自定义属性的值不会解析 Sass 变量，得用 Sass 的插值语法包一层 */
  --van-toast-background: #{$color-bg-page};
  --van-toast-text-color: #{$color-text-primary};
  --van-toast-loading-icon-color: #{$color-primary};

  /* 默认是 88×88 的方块，那句提示二十多个字，塞进去要折成三四行。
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
  /* 白底和白页面之间加一点投影，否则看不出这是个浮层。
     和 ReportDetailView 的提示用同一个值 */
  box-shadow: 0 4px 12px rgba($color-text-primary, 0.18);
}
</style>
