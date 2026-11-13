<template>
  <!-- 「变更记录」Tab：真实的 Git log 流水账。
       这一页不做业务判断，只回答「最近提交了什么、改了哪些文件」，
       所以顶部是搜索 / 作者过滤，主体是按日期分组的 Commit 时间线。

       数据来自 GET /api/projects/:projectId/commit-log：
       提交明细现采（最近 10 条），未提交变更读最新快照。 -->
  <div class="changelog-tab">
    <!-- ---------- 工具栏 ---------- -->
    <div class="toolbar">
      <div class="search-box">
        <VanIcon name="search" class="search-icon" aria-hidden="true" />
        <input
          v-model="keyword"
          type="text"
          class="search-input"
          placeholder="搜索提交信息或 Hash..."
          aria-label="搜索提交信息或 Hash"
        />
        <button
          v-if="keyword !== ''"
          type="button"
          class="search-clear"
          aria-label="清空搜索"
          @click="keyword = ''"
        >
          <VanIcon name="clear" />
        </button>
      </div>

      <div class="toolbar-actions">
        <!-- 作者下拉先用原生 select：三五个选项、没有搜索需求，
             用不到弹出层。箭头单独画，跟提交趋势那张卡同一个做法 -->
        <div class="author-picker">
          <select v-model="selectedAuthor" class="author-select" aria-label="按作者筛选">
            <option value="">所有作者</option>
            <option v-for="author in authorOptions" :key="author" :value="author">
              {{ author }}
            </option>
          </select>
          <VanIcon name="arrow-down" class="author-caret" aria-hidden="true" />
        </div>

        <button type="button" class="refresh-btn" :disabled="loading" @click="refresh">
          <VanIcon name="replay" class="refresh-icon" aria-hidden="true" />
          {{ loading ? '刷新中...' : '刷新' }}
        </button>
      </div>
    </div>

    <!-- 请求中的首屏只有一句提示；工具栏留在上面，刷新按钮此时置灰，
         避免连点重复请求 -->
    <div v-if="loading" class="tab-state">正在获取 Git 日志...</div>
    <div v-else-if="error" class="tab-state tab-state--error">
      <span>获取 Git 日志失败</span>
      <span class="tab-state-detail">{{ error }}</span>
    </div>

    <!-- ---------- 置顶：尚未提交的本地变更 ---------- -->
    <!-- 吸顶：往下翻提交时这一条一直在，回答「现在工作区干不干净」。
         没有未提交内容时换成一条绿色提示，不给展开箭头 -->
    <section
      v-if="ready && uncommitted !== null && uncommitted.total > 0"
      class="working-changes"
    >
      <button
        type="button"
        class="working-head"
        :aria-expanded="workingExpanded"
        @click="workingExpanded = !workingExpanded"
      >
        <span class="working-icon">
          <VanIcon name="edit" aria-hidden="true" />
        </span>

        <span class="working-title-wrap">
          <span class="working-title">
            尚未提交的本地变更 ({{ uncommitted.total }} 个文件)
          </span>
          <span class="working-sub">{{ workingBreakdown }}</span>
        </span>

        <VanIcon
          name="arrow-down"
          class="working-caret"
          :class="{ 'working-caret--open': workingExpanded }"
          aria-hidden="true"
        />
      </button>

      <div v-if="workingExpanded" class="working-body">
        <CommitFileList :files="workingFiles" />
      </div>
    </section>

    <!-- uncommitted 为 null：还没有快照 / 最近一次采集失败 / 快照里没有
         changed_files。这三种都是「没观测到」，不能显示成绿色「干净」 -->
    <div v-else-if="ready && uncommitted === null" class="working-unknown">
      <VanIcon name="warning-o" class="working-unknown-icon" aria-hidden="true" />
      <span>暂无未提交变更数据，先做一次审查</span>
    </div>

    <div v-else-if="ready" class="working-clean">
      <VanIcon name="passed" class="working-clean-icon" aria-hidden="true" />
      <span>工作区十分干净，没有未提交的变更</span>
    </div>

    <!-- ---------- Commit 时间线 ---------- -->
    <div v-if="ready && allRows.length === 0" class="commit-empty">
      {{ commits.length === 0 ? '还没有提交记录' : '没有匹配的提交，换个关键词或作者试试' }}
    </div>

    <div v-else-if="ready" class="commit-groups">
      <!-- 组标题按项目时区的自然日分：今天 / 昨天 / 更早（铁律 9）。
           标题自己也在轴那一列里占位，竖线因此从上一组一路连到下一组，
           不会在每个日期标题处断成几截 -->
      <section v-for="group in groups" :key="group.key" class="commit-group">
        <div class="commit-group-head">
          <div class="commit-axis">
            <span class="commit-dot commit-dot--group"></span>
          </div>
          <h3 class="commit-group-title">{{ group.label }}</h3>
        </div>

        <article v-for="commit in group.commits" :key="commit.hash" class="commit-item">
          <!-- 左侧时间轴：每行自己画一段竖线，展开后行高变了线跟着变，
               不用去量整条列表的高度 -->
          <div class="commit-axis">
            <span class="commit-dot"></span>
          </div>

          <div class="commit-content">
            <!-- 整块可点。role="button" 而不是真 button：
                 里面还要放一个「复制 Hash」的按钮，button 不能嵌套 button -->
            <div
              class="commit-head"
              role="button"
              tabindex="0"
              :aria-expanded="isExpanded(commit.hash)"
              @click="toggleCommit(commit.hash)"
              @keydown.enter.prevent="toggleCommit(commit.hash)"
              @keydown.space.prevent="toggleCommit(commit.hash)"
            >
              <span class="commit-avatar" aria-hidden="true">
                {{ avatarText(commit.author) }}
              </span>

              <div class="commit-info">
                <div class="commit-title-row">
                  <span class="commit-message" :title="commit.message">
                    {{ commit.message }}
                  </span>
                </div>

                <div class="commit-meta">
                  <span>{{ commit.author }} 提交于 {{ commitTimeText(commit.date) }}</span>

                  <span class="commit-meta-sep" aria-hidden="true">·</span>

                  <!-- 复制按钮嵌在可展开的头部里，click 必须 stop：
                       不拦的话点一下既复制又折叠，两个动作一起发生 -->
                  <button
                    type="button"
                    class="hash-copy"
                    title="复制 Hash"
                    @click.stop="copyHash(commit.hash)"
                  >
                    <span class="hash-text" :title="commit.hash">
                      {{ shortHash(commit.hash) }}
                    </span>
                    <svg class="copy-icon" viewBox="0 0 16 16" aria-hidden="true">
                      <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
                      <path d="M10.5 5.5v-2A1.5 1.5 0 0 0 9 2H3.5A1.5 1.5 0 0 0 2 3.5V9a1.5 1.5 0 0 0 1.5 1.5h2" />
                    </svg>
                  </button>
                </div>
              </div>

              <div class="commit-side">
                <span class="commit-stat-add">+{{ commit.additions }}</span>
                <span class="commit-stat-del">-{{ commit.deletions }}</span>
                <span class="commit-file-count">{{ commit.files.length }} 个文件</span>
              </div>

              <VanIcon
                name="arrow-down"
                class="commit-caret"
                :class="{ 'commit-caret--open': isExpanded(commit.hash) }"
                aria-hidden="true"
              />
            </div>

            <div v-if="isExpanded(commit.hash)" class="commit-files">
              <CommitFileList v-if="commit.files.length > 0" :files="commit.files" />
              <span v-else class="commit-files-empty">
                这次提交没有文件变更（空提交或合并提交）
              </span>
            </div>
          </div>
        </article>
      </section>
    </div>

  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Icon as VanIcon, showToast } from 'vant'
import 'vant/es/icon/style/index'
/* Toast 的样式按需引入；外观覆盖在文件末尾那段非 scoped 的 style 里
   （Toast 是 teleport 到 body 上的，scoped 选择器够不着它） */
import 'vant/es/toast/style/index'

import {
  getCommitLog,
  type CommitLogCommit,
  type CommitLogFile,
  type CommitLogUncommitted,
} from '@/api/commitLog'
import CommitFileList from '@/components/plan/CommitFileList.vue'
import {
  commitFileStatusFromGit,
  type CommitFile,
  type CommitFileStatus,
} from '@/components/plan/commitFiles'
import {
  calendarDay,
  clockText,
  dateText,
  parseUtc,
  zoneDateTime,
  type ZoneDateTime,
} from '@/utils/datetime'

/* 时间按项目时区分组和展示（铁律 9）。项目列表还没回来时是 undefined，
   退回浏览器本地时区——和 TimelineTab 同一个口径 */
const props = defineProps<{
  projectId: number
  timezone?: string
}>()

/* ---------- 数据 ---------- */
/* 接口返回的提交 + 未提交变更。两次请求之间项目换了就重取；
   immediate 同时顶替首屏加载（同 TimelineTab） */
const commits = ref<CommitLogCommit[]>([])
const uncommitted = ref<CommitLogUncommitted | null>(null)
const loading = ref(true)
const error = ref('')

/* 加载中或失败时，下面的工具栏以外的内容都不渲染。
   工具栏本身留着，刷新按钮在 loading 时置灰 */
const ready = computed<boolean>(() => !loading.value && error.value === '')

/* 一行提交在界面上的形状：日期先解析成 Date，
   文件行数汇总到外层（右侧 +X / -Y 用） */
interface CommitRow {
  hash: string
  message: string
  author: string
  /* null = git 输出的日期解析不了，归到「时间未知」组 */
  date: Date | null
  files: CommitFile[]
  additions: number
  deletions: number
}

interface CommitGroup {
  /* 项目时区里的年月日，用来分组去重；无法解析的日期用 'unknown' */
  key: string
  label: string
  commits: CommitRow[]
}

async function load(): Promise<void> {
  loading.value = true
  try {
    const data = await getCommitLog(props.projectId)
    commits.value = data.commits
    uncommitted.value = data.uncommitted
    /* 这次拉成功了，上一次的失败文案就该消失 */
    error.value = ''
  } catch (err) {
    /* 主文案在模板里固定成「获取 Git 日志失败」，
       这里保留后端 / 网络给的具体原因，作为下面那行小字 */
    error.value = err instanceof Error ? err.message : '未知错误'
  } finally {
    loading.value = false
  }
}

/* 当前项目换了就重取。immediate 顶替 onMounted 的首屏加载 */
watch(
  () => props.projectId,
  () => {
    void load()
  },
  { immediate: true },
)

/* 单字母状态码在这里翻译成界面枚举，模板里不再判字母 */
function toCommitFiles(files: CommitLogFile[]): CommitFile[] {
  return files.map((file) => ({
    path: file.path,
    status: commitFileStatusFromGit(file.status),
    insertions: file.insertions,
    deletions: file.deletions,
  }))
}

/* 未提交变更的文件。行数可能是 null（老快照没采集过），
   CommitFile 的 number | null 正好接住，到 CommitFileList 里显示「—」 */
const workingFiles = computed<CommitFile[]>(() =>
  (uncommitted.value?.files ?? []).map((file) => ({
    path: file.path,
    status: commitFileStatusFromGit(file.status),
    insertions: file.insertions,
    deletions: file.deletions,
  })),
)

/* ---------- 工具栏 ---------- */
const keyword = ref('')
const selectedAuthor = ref('')

/* 去重但保留出现顺序：第一个作者通常就是提交最多的人，放前面方便点 */
const authorOptions = computed<string[]>(() => {
  const seen: string[] = []
  for (const commit of commits.value) {
    if (!seen.includes(commit.author)) seen.push(commit.author)
  }
  return seen
})

/* ---------- 过滤、排序 ---------- */
/* 接口只给最近 10 条，一次全展示，不再分页。
   搜索和作者过滤都在内存里做，后端没有这些参数 */
function totalsOf(files: CommitFile[]): { additions: number; deletions: number } {
  let additions = 0
  let deletions = 0
  for (const file of files) {
    additions += file.insertions ?? 0
    deletions += file.deletions ?? 0
  }
  return { additions, deletions }
}

/* 过滤 + 排序 + 把文件行数汇总到外层。
   排序不依赖后端的返回顺序；date 为 null 的提交排在最后 */
const allRows = computed<CommitRow[]>(() => {
  const term = keyword.value.trim().toLowerCase()

  return commits.value
    .filter(
      (commit) => selectedAuthor.value === '' || commit.author === selectedAuthor.value,
    )
    .filter((commit) => {
      if (term === '') return true
      return (
        commit.message.toLowerCase().includes(term) ||
        commit.hash.toLowerCase().includes(term)
      )
    })
    .map((commit) => {
      const files = toCommitFiles(commit.files)
      return {
        hash: commit.hash,
        message: commit.message,
        author: commit.author,
        date: commit.date === null ? null : parseUtc(commit.date),
        files,
        ...totalsOf(files),
      }
    })
    .sort((a, b) => {
      if (a.date === null && b.date === null) return 0
      if (a.date === null) return 1
      if (b.date === null) return -1
      return b.date.getTime() - a.date.getTime()
    })
})

/* ---------- 按日分组 ---------- */
/* 今天 / 昨天 / 更早都按项目时区判（铁律 9）。
   日期解析不了的提交单独成一组，排在最后 */
const groups = computed<CommitGroup[]>(() => {
  const todayParts = zoneDateTime(new Date(), props.timezone)
  const today = calendarDay(todayParts)
  const result: CommitGroup[] = []

  for (const commit of allRows.value) {
    if (commit.date === null) {
      let unknown = result.find((item) => item.key === 'unknown')
      if (unknown === undefined) {
        unknown = { key: 'unknown', label: '时间未知', commits: [] }
        result.push(unknown)
      }
      unknown.commits.push(commit)
      continue
    }

    const local = zoneDateTime(commit.date, props.timezone)
    const key = `${local.year}-${local.month}-${local.day}`

    /* 提交已经按时间倒序，第一次遇到某天就插到末尾，
       组的先后因此天然是「今天 → 昨天 → 更早」 */
    let group = result.find((item) => item.key === key)
    if (group === undefined) {
      group = {
        key,
        label: groupLabel(local, today, todayParts.year),
        commits: [],
      }
      result.push(group)
    }
    group.commits.push(commit)
  }

  return result
})

function groupLabel(
  local: ZoneDateTime,
  todayTick: number,
  currentYear: number,
): string {
  const diff = Math.round((todayTick - calendarDay(local)) / 86_400_000)
  /* 今天 / 昨天后面带上具体日期：写在轴上的是一个日期节点，
     只说「今天」会浪费掉这一行本可以交代的信息 */
  if (diff === 0) return `今天 ${isoDate(local)}`
  if (diff === 1) return `昨天 ${isoDate(local)}`

  /* 跨年的日期补上年份，不然「1月3日」看不出是哪一年。
     同年只写月日，避免整列标题都重复今年的年份 */
  const day = `${local.month}月${local.day}日`
  const date = local.year === currentYear ? day : `${local.year}年${day}`
  return `更早 ${date}`
}

/* 「2026-11-13」。月 / 日补零，几行标题竖向对齐时位数不会参差 */
function isoDate(local: ZoneDateTime): string {
  const month = String(local.month).padStart(2, '0')
  const day = String(local.day).padStart(2, '0')
  return `${local.year}-${month}-${day}`
}

/* 提交时间。今天只写时分（组标题已经交代了日期），
   昨天带个「昨天」，更早的写月日 + 时分 */
function commitTimeText(at: Date | null): string {
  if (at === null) return '时间未知'
  const local = zoneDateTime(at, props.timezone)
  const today = calendarDay(zoneDateTime(new Date(), props.timezone))
  const diff = Math.round((today - calendarDay(local)) / 86_400_000)

  if (diff === 0) return clockText(local)
  if (diff === 1) return `昨天 ${clockText(local)}`
  return `${dateText(local)} ${clockText(local)}`
}

/* ---------- 展开 / 收起 ---------- */
const expandedHashes = ref<string[]>([])
const workingExpanded = ref(false)

function isExpanded(hash: string): boolean {
  return expandedHashes.value.includes(hash)
}

function toggleCommit(hash: string): void {
  expandedHashes.value = isExpanded(hash)
    ? expandedHashes.value.filter((item) => item !== hash)
    : [...expandedHashes.value, hash]
}

/* ---------- 工作区摘要 ---------- */
/* 「修改 3 · 新增 1 · 删除 1 · 未跟踪 2」。
   计数按展开后的文件列表数，保证和每行的状态标签一一对上：
   后端的 changed 把未跟踪也归进去了，直接拿来显示会出现
   「标题写变更 3、下面几行标未跟踪」的对不上。标题里的总数仍用后端 total */
const workingBreakdown = computed<string>(() => {
  const counts: Record<CommitFileStatus, number> = {
    modified: 0,
    added: 0,
    deleted: 0,
    renamed: 0,
    untracked: 0,
    changed: 0,
  }
  for (const file of workingFiles.value) counts[file.status] += 1

  const parts: string[] = []
  if (counts.modified > 0) parts.push(`修改 ${counts.modified}`)
  if (counts.added > 0) parts.push(`新增 ${counts.added}`)
  if (counts.deleted > 0) parts.push(`删除 ${counts.deleted}`)
  if (counts.renamed > 0) parts.push(`重命名 ${counts.renamed}`)
  if (counts.untracked > 0) parts.push(`未跟踪 ${counts.untracked}`)
  if (counts.changed > 0) parts.push(`变更 ${counts.changed}`)

  return parts.join(' · ')
})

/* ---------- 交互 ---------- */
/* 头像占位：英文名取首字母大写，中文名取第一个字。
   这里只是排版用的占位，不参与任何身份判断 */
function avatarText(author: string): string {
  const first = author.trim().charAt(0)
  return /^[a-z]$/i.test(first) ? first.toUpperCase() : first
}

/* 时间线上只显示前 7 位，完整 40 位放在 title 里；
   复制时给完整值，粘到 git show 里能直接用 */
function shortHash(hash: string): string {
  return hash.slice(0, 7)
}

/* 复制完整 Hash。navigator.clipboard 在非 HTTPS、旧浏览器里可能是 undefined，
   直接调会抛错，所以包在 try 里，失败也给一句话而不是静默无反应 */
async function copyHash(hash: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(hash)
    showToast({ message: 'Hash 已复制', className: 'hash-toast' })
  } catch {
    showToast({ message: '复制失败，请手动复制', className: 'hash-toast' })
  }
}

/* 刷新重新请求接口，并把展开状态收起来。
   搜索词和作者筛选保留——刷新后还停在同一个视角，不用重新选一遍。
   请求失败时不弹「已刷新」：错误由页面上的失败态交代 */
async function refresh(): Promise<void> {
  await load()
  if (error.value !== '') return
  expandedHashes.value = []
  workingExpanded.value = false
  showToast({ message: '已刷新', className: 'hash-toast' })
}
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

/* 同 TimelineTab：拿走 Tab 面板的剩余高度，内容多了在内部滚动，
   不把整页顶高 */
.changelog-tab {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 0 24px;
  background: $color-bg-page;
  border: none;
  border-radius: 6px;
}

/* ---------- 加载 / 失败 ---------- */
/* 和 TimelineTab 的 .tab-state 同一套：整块居中，不把工具栏顶走 */
.tab-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  flex: 1;
  padding: 48px 0;
  font-size: 13px;
  text-align: center;
  color: $color-text-secondary;
}

.tab-state--error {
  color: $color-danger;
}

/* 后端 / 网络给的具体原因，比主文案低一档，不抢视线 */
.tab-state-detail {
  max-width: 520px;
  font-size: 12px;
  line-height: 1.6;
  color: $color-text-secondary;
  overflow-wrap: anywhere;
}

/* ---------- 工具栏 ---------- */
.toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex: 0 0 auto;
  margin-bottom: 16px;
}

/* 搜索框：图标、输入框、清空按钮共用一圈边框。
   focus-within 才亮主色，输入框本身不要 outline */
.search-box {
  display: flex;
  align-items: center;
  flex: 0 1 360px;
  min-width: 200px;
  height: 34px;
  padding: 0 10px;
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;
  transition: border-color 0.15s;

  &:focus-within {
    border-color: $color-primary;
  }
}

.search-icon {
  flex: 0 0 auto;
  font-size: 14px;
  color: $color-text-secondary;
}

.search-input {
  flex: 1;
  min-width: 0;
  height: 100%;
  padding: 0 8px;
  font-size: 13px;
  font-family: inherit;
  color: $color-text-primary;
  background: transparent;
  border: none;
  outline: none;

  &::placeholder {
    color: $color-text-disabled;
  }
}

.search-clear {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  width: 20px;
  height: 20px;
  padding: 0;
  font-size: 10px;
  color: $color-text-secondary;
  background: $color-hover-bg;
  border: none;
  border-radius: 50%;
  cursor: pointer;

  &:hover {
    color: $color-text-primary;
  }
}

.toolbar-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 0 0 auto;
}

/* 原生 select 去掉系统箭头，换成 Vant 的 arrow-down（同 GitTab 的提交趋势） */
.author-picker {
  position: relative;
}

.author-select {
  height: 34px;
  padding: 0 28px 0 12px;
  font-size: 13px;
  font-family: inherit;
  color: $color-text-regular;
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;
  appearance: none;
  cursor: pointer;

  &:focus-visible {
    outline: 2px solid $color-primary;
    outline-offset: 1px;
  }
}

.author-caret {
  position: absolute;
  top: 50%;
  right: 10px;
  font-size: 10px;
  color: $color-text-secondary;
  transform: translateY(-50%);
  /* 箭头只是装饰，点击要落到底下的 select 上 */
  pointer-events: none;
}

.refresh-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 34px;
  padding: 0 14px;
  font-size: 13px;
  font-weight: 600;
  font-family: inherit;
  color: $color-text-primary;
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;
  cursor: pointer;

  &:hover {
    background: $color-hover-bg;
  }

  /* 请求中按钮只剩状态提示，不给点：连点会重复发请求 */
  &:disabled {
    color: $color-text-disabled;
    cursor: not-allowed;
    background: $color-bg-page;
  }
}

.refresh-icon {
  font-size: 13px;
  color: $color-text-secondary;
}

/* ---------- 置顶：尚未提交的本地变更 ---------- */
/* 浅黄底 + 细边框。sticky 只在这一页的滚动容器里生效，
   往下翻提交时它一直贴着顶部，随时能看到工作区是否干净 */
.working-changes {
  position: sticky;
  top: 0;
  z-index: 2;
  flex: 0 0 auto;
  margin-bottom: 8px;
  overflow: hidden;
  background: $color-warning-light;
  border: 1px solid rgba($color-warning, 0.22);
  border-radius: 6px;
}

.working-head {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 12px 14px;
  font-family: inherit;
  text-align: left;
  background: transparent;
  border: none;
  cursor: pointer;

  &:hover {
    background: rgba($color-warning, 0.06);
  }
}

.working-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  width: 28px;
  height: 28px;
  font-size: 15px;
  color: $color-warning;
  background: rgba($color-warning, 0.12);
  border-radius: 50%;
}

.working-title-wrap {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  gap: 2px;
}

.working-title {
  overflow: hidden;
  font-size: 13px;
  font-weight: 600;
  color: $color-text-primary;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.working-sub {
  font-size: 12px;
  color: $color-text-secondary;
}

.working-caret {
  flex: 0 0 auto;
  font-size: 13px;
  color: $color-text-secondary;
  transition: transform 0.2s;

  &--open {
    transform: rotate(180deg);
  }
}

/* 展开后的文件表放在白底里：浅黄底上再叠浅灰状态块，
   颜色会互相干扰，垫一层白让文件区回到和别处一样的读法 */
.working-body {
  padding: 0 14px 14px;

  :deep(.file-list) {
    padding: 8px 12px;
    background: $color-bg-page;
    border-radius: 6px;
  }
}

/* 没观测到未提交变更（没有快照 / 采集失败）：中性黄提示。
   不能显示成绿色的「干净」——那是把「不知道」说成了「没有」 */
.working-unknown {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 0 0 auto;
  margin-bottom: 8px;
  padding: 12px 14px;
  font-size: 13px;
  color: $color-warning;
  background: rgba($color-warning, 0.06);
  border: 1px solid rgba($color-warning, 0.18);
  border-radius: 6px;
}

.working-unknown-icon {
  font-size: 15px;
}

/* 工作区干净：绿色提示，不占展开箭头的位置 */
.working-clean {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 0 0 auto;
  margin-bottom: 8px;
  padding: 12px 14px;
  font-size: 13px;
  color: $color-success;
  background: rgba($color-success, 0.06);
  border: 1px solid rgba($color-success, 0.18);
  border-radius: 6px;
}

.working-clean-icon {
  font-size: 15px;
}

/* ---------- Commit 时间线 ---------- */
.commit-groups {
  flex: 0 0 auto;
}

/* 组标题也走「轴 + 内容」两列，和下面的提交行共用同一条竖线。
   竖线画在 commit-axis 上，这个容器只负责把标题放到第二列 */
.commit-group-head {
  display: grid;
  grid-template-columns: 16px minmax(0, 1fr);
  column-gap: 12px;
}

/* 组与组之间的呼吸放在标题的 padding-top 上，而不是容器的 margin：
   容器一加 margin，轴那一列就从 margin 下面才开始，竖线会断开 */
.commit-group-title {
  margin: 0;
  padding-top: 18px;
  font-size: 12px;
  font-weight: 600;
  line-height: 18px;
  color: $color-text-secondary;
}

.commit-group:first-child .commit-group-title {
  padding-top: 4px;
}

/* 组标题旁的节点是「这一天的入口」，不是一条提交：
   用主色蓝和灰的提交节点区分开，扫一眼就能找到日期分段。
   选择器写成两个类：基础 .commit-dot 在这段之后才定义，
   同优先级下会被它的灰色背景盖掉 */
.commit-dot.commit-dot--group {
  width: 10px;
  height: 10px;
  margin-top: 22px;
  background: $color-primary;
}

.commit-group:first-child .commit-dot--group {
  margin-top: 8px;
}

/* 第一组上方没有上一组，竖线从节点开始，不往标题上方多伸 */
.commit-group:first-child .commit-group-head .commit-axis::before {
  top: 8px;
}

/* 一条提交 = 左轴 + 右卡片。卡片之间的间距用容器的上下内边距，
   不用 margin / gap：grid 项会随行高拉满，轴那一列的竖线因此
   从上一张卡片一路连到下一张，中间不会断开 */
.commit-item {
  display: grid;
  grid-template-columns: 16px minmax(0, 1fr);
  column-gap: 12px;
  padding: 6px 0;
}

/* 轴：grid 项默认 stretch，高度跟着整行走；
   竖线从行的最上沿连到最下沿，下一行接着画 */
.commit-axis {
  position: relative;
  display: flex;
  justify-content: center;
}

.commit-axis::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 50%;
  width: 1px;
  transform: translateX(-50%);
  background: $color-border;
}

/* 深灰节点 + 白色描边：线在圆点上下断开，读起来是「线穿过节点」 */
.commit-dot {
  position: relative;
  z-index: 1;
  flex: 0 0 auto;
  width: 10px;
  height: 10px;
  background: $color-text-regular;
  border-radius: 50%;
  box-shadow: 0 0 0 3px $color-bg-page;
}

/* 提交行的圆点对齐卡片里的标题行：行距 6 + 卡片边框 1 + 卡片上内边距 12
   + 标题行高 20 / 2 = 29，圆点半径 5，所以往下推 24 */
.commit-item .commit-dot {
  margin-top: 24px;
}

/* 每条提交一张卡片：白底、细边框、圆角，和 TimelineTab 的里程碑卡
   同一套外观。阴影只在鼠标悬停时出现，用来提示当前指向哪一条 */
.commit-content {
  --avatar-size: 32px;
  --head-gap: 12px;

  min-width: 0;
  padding: 12px 14px;
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;
  transition: box-shadow 0.15s;
}

@media (hover: hover) {
  .commit-content:hover {
    box-shadow: 0 2px 8px rgba($color-text-primary, 0.08);
  }
}

/* 头部整块可点；键盘聚焦时给一圈主色，不然 tab 过来不知道停在哪 */
.commit-head {
  display: flex;
  align-items: flex-start;
  gap: var(--head-gap);
  cursor: pointer;

  &:focus-visible {
    outline: 2px solid $color-primary;
    outline-offset: 3px;
    border-radius: 4px;
  }
}

/* 圆形头像占位：取作者名首字。颜色统一用主色淡底，
   不按作者分配色——这一页的重点是提交内容，不是作者区分 */
.commit-avatar {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  width: var(--avatar-size);
  height: var(--avatar-size);
  margin-top: 1px;
  font-size: 13px;
  font-weight: 600;
  color: $color-primary;
  background: $color-primary-light;
  border-radius: 50%;
}

.commit-info {
  flex: 1;
  min-width: 0;
}

/* 标题一行：提交信息吃掉宽度，标签紧跟在后面；
   信息太长时省略，右侧统计不被挤走 */
.commit-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.commit-message {
  min-width: 0;
  overflow: hidden;
  font-size: 13px;
  font-weight: 600;
  line-height: 20px;
  color: $color-text-primary;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.commit-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0 6px;
  margin-top: 3px;
  font-size: 12px;
  line-height: 18px;
  color: $color-text-secondary;
}

.commit-meta-sep {
  color: $color-text-disabled;
}

/* 短 Hash + 复制图标。等宽字体让几行 Hash 的字符位置一致；
   hover 变主色，提示这一小段可以点 */
.hash-copy {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0;
  font-family: 'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, monospace;
  font-size: 12px;
  color: $color-text-regular;
  background: transparent;
  border: none;
  border-radius: 3px;
  cursor: pointer;

  &:hover {
    color: $color-primary;
  }
}

.hash-text {
  font-variant-numeric: tabular-nums;
}

.copy-icon {
  width: 12px;
  height: 12px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.2;
}

/* 右侧统计：+ / - / 文件数，全部不换行 */
.commit-side {
  display: flex;
  align-items: center;
  gap: 10px;
  flex: 0 0 auto;
  padding-top: 1px;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.commit-stat-add {
  font-weight: 600;
  color: $color-success;
}

.commit-stat-del {
  font-weight: 600;
  color: $color-danger;
}

.commit-file-count {
  color: $color-text-secondary;
}

.commit-caret {
  flex: 0 0 auto;
  margin-top: 4px;
  font-size: 13px;
  color: $color-text-secondary;
  transition: transform 0.2s;

  &--open {
    transform: rotate(180deg);
  }
}

/* 展开的文件明细：浅灰内嵌块，左边缩进到和提交信息对齐。
   出现时轻微下滑，收起直接消失——收起也做动画会拖慢连续点击 */
.commit-files {
  margin: 8px 0 0 calc(var(--avatar-size) + var(--head-gap));
  padding: 8px 12px;
  background: $color-bg-sidebar;
  border-radius: 6px;
  animation: commit-files-in 0.16s ease-out;
}

@keyframes commit-files-in {
  from {
    opacity: 0;
    transform: translateY(-3px);
  }

  to {
    opacity: 1;
    transform: none;
  }
}

/* 空提交 / 合并提交：展开后没有文件可列，给一句解释而不是一块空白 */
.commit-files-empty {
  display: block;
  font-size: 12px;
  line-height: 20px;
  color: $color-text-secondary;
}

/* ---------- 空状态 ---------- */
.commit-empty {
  padding: 48px 0;
  font-size: 13px;
  text-align: center;
  color: $color-text-secondary;
}

/* ---------- 窄屏 ---------- */
@media (max-width: $breakpoint-md) {
  .changelog-tab {
    padding: $content-padding-mobile;
  }

  /* 工具栏改成两行：搜索独占一行，过滤和刷新排下面 */
  .toolbar {
    flex-direction: column;
    align-items: stretch;
    gap: 8px;
  }

  .search-box {
    flex: none;
    width: 100%;
    min-width: 0;
    height: 44px;
  }

  .toolbar-actions {
    justify-content: space-between;
  }

  .author-select,
  .refresh-btn {
    height: 44px;
  }

  /* 轴和列间距一起收窄，竖线仍然对得准 */
  .commit-item,
  .commit-group-head {
    column-gap: 8px;
  }

  .commit-item {
    padding: 5px 0;
  }

  .commit-content {
    --avatar-size: 28px;
    --head-gap: 8px;

    padding: 11px 12px;
  }

  /* 行距 5 + 边框 1 + 上内边距 11 + 标题行高一半 10 = 27，减半径 5 */
  .commit-item .commit-dot {
    margin-top: 22px;
  }

  .commit-side {
    gap: 8px;
  }

  /* 一行放不下所有统计时，先让「X 个文件」让位：
     + / - 是这一行最值得看的数 */
  .commit-file-count {
    display: none;
  }

  /* 触控目标 ≥ 44px。负外边距把多出来的高度抵掉，
     行高不变，手指仍然点得到 */
  .hash-copy {
    min-height: 44px;
    margin: -13px -8px;
    padding: 0 8px;
  }

  /* 窄屏不缩进：本来就没多少宽度，文件表占满整行 */
  .commit-files {
    margin-left: 0;
  }
}
</style>

/* Toast 是 teleport 到 body 上的，这一段不写 scoped。
   外观和 GitView 的 review-toast 同一套：白底细边框，
   不跟 Vant 默认的深色块——系统里没有一处深色浮层。
   选择器写两个类，避免和 Vant 的 .van-toast 拼样式注入顺序 */
<style lang="scss">
@use '@/styles/variables' as *;

.van-toast.hash-toast {
  --van-toast-background: #{$color-bg-page};
  --van-toast-text-color: #{$color-text-primary};

  width: max-content;
  max-width: min(300px, calc(100vw - 48px));
  min-height: 0;
  padding: 14px 20px;
  font-size: 13px;
  line-height: 1.5;
  border: 1px solid $color-border;
  border-radius: 6px;
}
</style>
