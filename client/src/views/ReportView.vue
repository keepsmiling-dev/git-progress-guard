<template>
  <!-- 审查历史列表页（/report）。数据来自 client/src/api/snapshots.ts，
       取项目最近 50 条快照；点某一行跳到 /report/:id 看单次报告。
       M2 还没有 reviews 表数据，这里列的是「快照」，报告详情仍是占位 -->

  <div class="reports">
    <!-- ---------- 标题区 ---------- -->
    <header class="page-header">
      <h1 class="page-title">审查历史</h1>
      <p class="page-subtitle">
        <template v-if="loading">正在加载审查记录...</template>
        <template v-else-if="error">审查记录暂时不可用。</template>
        <template v-else>Atlas 工作台 · 本地只读采集 · 最近 {{ rows.length }} 条</template>
      </p>
    </header>

    <!-- ---------- 列表 ---------- -->
    <section class="block list-card">
      <!-- 三态互斥：加载中 / 加载失败 / 空。都占列表的位置，
           不把标题区一起换掉——「审查历史」这个标题跟接口无关 -->
      <div v-if="loading" class="list-state">加载中...</div>
      <div v-else-if="error" class="list-state list-state--error">{{ error }}</div>
      <div v-else-if="rows.length === 0" class="list-state">还没有审查记录</div>

      <ul v-else class="report-list">
        <!-- 整行是一个 RouterLink，不只在末尾放个小箭头：
             触控目标因此覆盖整行（≥ 44px），窄屏上也点得中。
             分隔线挂在 li 上，不挂在链接上，否则 hover 底色会盖住线 -->
        <li v-for="row in rows" :key="row.id" class="report-row">
          <RouterLink
            :to="{ name: 'report-detail', params: { id: row.id } }"
            class="report-link"
            :aria-label="`查看 ${row.time} 的审查报告 #${row.id}`"
          >
            <!-- 左半：时间 + 触发方式。触发方式用灰色小字，不抢时间的注意力 -->
            <span class="report-when">
              <span class="report-time">{{ row.time }}</span>
              <span class="report-sep">·</span>
              <span class="report-trigger">{{ row.trigger }}</span>
            </span>

            <!-- 右半：采集状态 + 结论占位 + 箭头。
                 状态和结论先打包成 flags，窄屏换行时箭头才能留在最右 -->
            <span class="report-meta">
              <span class="report-flags">
                <span class="report-status" :class="`report-status--${row.level}`">
                  <span class="report-dot"></span>
                  {{ row.statusText }}
                </span>

                <!-- 采集失败的那条不会跑评估，所以这一格只在成功时出现：
                     给失败的行挂「结论待生成」等于承诺一件不会发生的事 -->
                <span v-if="row.level === 'success'" class="report-verdict">
                  结论待生成
                </span>
              </span>

              <!-- Vant 的 arrow 是右向尖括号图标，颜色继承父级，这里显式给次色 -->
              <van-icon name="arrow" class="report-chevron" />
            </span>
          </RouterLink>
        </li>
      </ul>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { Icon as VanIcon } from 'vant'
import 'vant/es/icon/style/index'
import { getSnapshots, type Snapshot } from '@/api/snapshots'

/* ---------- 当前项目 ---------- */
/* M1 只跑单项目：页面写死项目 1，和 Git 审查页（GitView 的 PROJECT_ID）、
   项目计划页保持一致。等左侧栏仓库列表接上 GET /api/projects，
   这里改成按选中项目取 */
const PROJECT_ID = 1

/* 列表条数。50 条足够覆盖这一屏的扫视需求，也不至于一次拉太多 */
const LIST_LIMIT = 50

/* ---------- 状态 ---------- */
const snapshots = ref<Snapshot[]>([])
/* 初值 true：请求在 onMounted 里发，挂载后到数据回来之前会先渲染一次，
   初值给 false 的话那一次会闪一下「还没有审查记录」 */
const loading = ref(true)
const error = ref('')

async function load(): Promise<void> {
  loading.value = true
  try {
    snapshots.value = await getSnapshots(PROJECT_ID, LIST_LIMIT)
    error.value = ''
  } catch (err) {
    /* 后端返回 { error } 时 request 抛 ApiError（中文原文），
       fetch 本身失败（后端没起）抛 TypeError，统一取 message 当界面文案 */
    error.value = err instanceof Error ? err.message : String(err)
  } finally {
    /* 放在 finally：成功和失败都要收掉加载态 */
    loading.value = false
  }
}

onMounted(() => {
  void load()
})

/* ---------- 列表行 ---------- */
/* 采集结果是英文枚举、界面映射中文（CLAUDE.md 铁律 10）。
   用 Record<string, string> 而不是联合类型：status 由后端声明为 string，
   前端不替它保证只有这两个值。出现第三种时原样显示，不硬说成「失败」 */
const STATUS_TEXT: Record<string, string> = {
  success: '采集成功',
  failed: '采集失败',
}

/* class 后缀只认这两个值，其余落到 --unknown（中性灰），
   避免后端加状态时前端把它染成红色 */
function statusLevel(status: string): 'success' | 'failed' | 'unknown' {
  if (status === 'success' || status === 'failed') return status
  return 'unknown'
}

/* 触发方式。snapshots 表没有这一列，trigger_type 在 reviews 表上，
   而 M2 还不写 reviews（见 CLAUDE.md）。先统一显示「定时」占位，
   M3 接上 reviews.trigger_type 后改成按快照 id 关联取真实值——
   届时要同时处理「查不到」的情况，不能继续兜成「定时」：
   Git 审查页的「立即审查」产生的就是手动记录，标成定时会和用户刚做的事矛盾 */
const TRIGGER_TEXT = '定时'

interface ReportRow {
  /* 快照主键。时间可能重复（同一秒内连点两次审查），只能拿 id 当 key */
  id: number
  time: string
  trigger: string
  level: 'success' | 'failed' | 'unknown'
  statusText: string
}

/* 后端已经按时间倒序返回（见 routes/snapshots.ts），这里不再排一次：
   两处都排，改排序口径时只改一处不会报错，两份顺序会悄悄分叉 */
const rows = computed<ReportRow[]>(() =>
  snapshots.value.map((snapshot) => {
    const at = parseUtc(snapshot.created_at)
    return {
      id: snapshot.id,
      time: at === null ? '—' : formatListTime(at),
      trigger: TRIGGER_TEXT,
      level: statusLevel(snapshot.status),
      statusText: STATUS_TEXT[snapshot.status] ?? snapshot.status,
    }
  }),
)

/* ---------- 时间显示 ---------- */
/* 后端存 UTC，SQLite 的 datetime('now') 输出 "2026-10-12 01:23:45"：
   中间是空格、不带时区标记，new Date() 会按本地时间解析。
   换成 T 并补 Z 之后才是明确的 UTC 时刻（铁律 9），
   再由下面的函数按浏览器时区换算——项目时区要等取到 projects 记录再换 */
function parseUtc(createdAt: string): Date | null {
  const ms = Date.parse(`${createdAt.replace(' ', 'T')}Z`)
  return Number.isNaN(ms) ? null : new Date(ms)
}

/* 列表里的时刻：今天 / 昨天 / "10-20 14:30"。
   只到分钟：列表是拿来扫视的，秒没有意义，
   也正好让同一秒内的两条记录不至于长得一模一样。

   按**自然日**算差值而不是按 24 小时：昨晚 23:00 到今天 09:00 只差 10 小时，
   但那确实是「昨天」（和 GitView 的 formatDay 同一套口径） */
function formatListTime(date: Date): string {
  const now = new Date()
  const dayStart = (d: Date) =>
    new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  /* 四舍五入而不是向下取整：夏令时那两天一天 23 小时、一天 25 小时，
     整除会算成 0.96 天或 1.04 天 */
  const days = Math.round((dayStart(now) - dayStart(date)) / 86_400_000)

  const hh = String(date.getHours()).padStart(2, '0')
  const min = String(date.getMinutes()).padStart(2, '0')
  const clock = `${hh}:${min}`

  if (days === 0) return `今天 ${clock}`
  if (days === 1) return `昨天 ${clock}`

  const mm = String(date.getMonth() + 1).padStart(2, '0')
  const dd = String(date.getDate()).padStart(2, '0')
  return `${mm}-${dd} ${clock}`
}
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

.reports {
  display: flex;
  flex-direction: column;
  gap: 24px;
  width: 100%;
}

/* ---------- 标题区 ---------- */
/* 全局 .page-title（index.scss）的颜色写死成 #1f2329，这里改成引用变量，
   和 OverviewView / GitView 一致 */
.page-title {
  color: $color-text-primary;
}

.page-subtitle {
  margin: 8px 0 0;
  font-size: 13px;
  color: $color-text-secondary;
}

/* ---------- 列表卡片 ---------- */
.block {
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;
}

.list-card {
  /* 圆角处裁掉行的 hover 底色和最后一条的下边线 */
  overflow: hidden;
}

/* ---------- 加载中 / 加载失败 / 空 ---------- */
.list-state {
  padding: 48px 16px;
  font-size: 13px;
  text-align: center;
  color: $color-text-secondary;

  &--error {
    color: $color-danger;
  }
}

/* ---------- 列表 ---------- */
.report-list {
  margin: 0;
  padding: 0;
  list-style: none;
}

/* 行与行之间的分隔线挂在 li 上：链接铺满整行，线要是画在链接上，
   hover 底色会把线盖住，行距看起来忽宽忽窄 */
.report-row + .report-row {
  border-top: 1px solid $color-border;
}

/* 整行可点。两列：左边「时间 · 触发」，右边「状态 + 结论 + 箭头」。
   左右分组而不是四五个独立列：结论占位只在成功时出现，
   独立列会让失败行的箭头左移、和上面几行对不齐 */
.report-link {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 16px;
  /* 高度 56px 保证触控目标 ≥ 44px（CLAUDE.md 第六点五节） */
  min-height: 56px;
  padding: 0 16px;
  color: $color-text-primary;
  text-decoration: none;

  &:hover {
    background: $color-hover-bg;
  }
}

/* 左半：时间和触发方式排一行，超出时整体省略，
   不许把右半的状态挤出卡片 */
.report-when {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
}

/* 时刻：等宽数字，扫视时各行的小时和分钟能上下对齐 */
.report-time {
  font-size: 14px;
  font-variant-numeric: tabular-nums;
}

/* 时间和触发方式之间的中点。最浅一档，只当分隔符，不参与阅读 */
.report-sep {
  color: $color-text-disabled;
}

/* 触发方式：次色小字。它是补充信息，字号比时间小一档 */
.report-trigger {
  overflow: hidden;
  font-size: 13px;
  color: $color-text-secondary;
  text-overflow: ellipsis;
}

/* 右半：状态、结论、箭头固定在一组里，行与行之间各自上下对齐 */
.report-meta,
.report-flags {
  display: inline-flex;
  align-items: center;
  gap: 12px;
}

/* 采集状态：圆点 + 文字，和 GitView 的 .collect 同一套几何；
   颜色只在这些规则里各写一次，文字继承 color、圆点取 currentColor */
.report-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  white-space: nowrap;

  &--success {
    color: $color-success;
  }

  &--failed {
    color: $color-danger;
  }

  &--unknown {
    color: $color-text-secondary;
  }
}

.report-dot {
  flex: 0 0 auto;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}

/* M3 结论的占位标签。浅灰底 + 次色字，和证据区的灰标签同一套观感：
   这一格现在还没有内容，不能让它看起来像一个真的结论 */
.report-verdict {
  padding: 2px 8px;
  font-size: 12px;
  line-height: 16px;
  color: $color-text-secondary;
  white-space: nowrap;
  background: $color-bg-sidebar;
  border-radius: 4px;
}

/* 右侧箭头。Vant 图标自带固定字号，这里跟着这一行的字号走 */
.report-chevron {
  font-size: 14px;
  color: $color-text-disabled;
}

/* ---------- 移动端（≤ $breakpoint-md） ---------- */
@media (max-width: $breakpoint-md) {
  .reports {
    gap: 16px;
  }

  /* 窄屏一行放不下「时间 · 触发」+「状态 + 结论 + 箭头」：
     拆成上下两行，第一行时间，第二行状态和结论，箭头仍钉在最右。
     换行而不是省略——触发方式和结论占位各只有两三个字，
     省掉任何一个都比多占一行更损失信息。
     左右内边距保持 16px，和 .content 的页面内边距对齐 */
  .report-link {
    grid-template-columns: minmax(0, 1fr);
    row-gap: 4px;
    padding: 10px 16px;
  }

  .report-time {
    font-size: 13px;
  }

  /* 第二行铺满整行：状态和结论在左，箭头靠右 */
  .report-meta {
    display: flex;
    justify-content: space-between;
    width: 100%;
    gap: 8px;
  }

  .report-flags {
    gap: 8px;
  }
}
</style>
