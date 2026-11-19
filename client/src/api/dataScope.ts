/* AI 数据范围（FR-10）的前端调用层。
   配置是项目级的，存在 projects 表的 ai_api_mode / share_* 五列里。
   设置页卡片和报告页「数据设置」弹窗都走这一份读写逻辑，
   UI 组件（components/data-scope）不直接调接口。

   目前只保存配置：Agent 的 buildEvidencePack 还没读取这些开关，
   界面会明确标注。真正接入后再在 pack 里按类别裁剪发送内容。 */

import { getProjects, updateProject, type Project } from './projects'

/* api_mode 是英文枚举（铁律 10），界面在这里映射中文。
   第二项是 CLAUDE.md 技术栈里预留的本地模型（Ollama 适配器） */
export type AiApiMode = 'api_key' | 'ollama'

export const AI_API_MODES: ReadonlyArray<{ value: AiApiMode; label: string }> = [
  { value: 'api_key', label: '用户自备 API Key' },
  { value: 'ollama', label: '本地模型（Ollama）' },
]

/* 界面用的形状：布尔值 + 枚举，不把库里的 0 / 1 漏到组件里。
   字段名和 projects 列对齐（去掉 share_ 前缀的 api_mode 除外），
   少一层命名翻译 */
export interface AiDataScope {
  api_mode: AiApiMode
  /* 任务与里程碑 */
  share_plan: boolean
  /* Git 元数据和文件名 */
  share_git_meta: boolean
  /* 完整代码内容 */
  share_code_content: boolean
  /* 远端仓库状态 */
  share_remote_status: boolean
}

/* 和建表默认值 / 现有 Agent 行为一致：
   计划 + Git 元数据发，代码内容和远端状态不发 */
export const DEFAULT_AI_DATA_SCOPE: AiDataScope = {
  api_mode: 'api_key',
  share_plan: true,
  share_git_meta: true,
  share_code_content: false,
  share_remote_status: false,
}

/* 库里的行 → 界面形状。老后端没有这几列时拿到 undefined：
   默认开的项按「不是 0 就算开」，默认关的项按「等于 1 才算开」，
   和两边的默认值一致 */
export function toAiDataScope(project: Project): AiDataScope {
  return {
    api_mode: project.ai_api_mode === 'ollama' ? 'ollama' : 'api_key',
    share_plan: project.share_plan !== 0,
    share_git_meta: project.share_git_meta !== 0,
    share_code_content: project.share_code_content === 1,
    share_remote_status: project.share_remote_status === 1,
  }
}

/* 界面形状 → PUT 的请求体。布尔值在写库这一刻转成 0 / 1，
   和 auto_review_enabled 同一套口径。

   导出是因为设置页的「保存更改」要把它并进自己那一条 PUT（定时配置 +
   提醒阈值 + 数据范围一次提交）；分成两次请求会出现「前一半存了、
   后一半失败」的半保存状态 */
export function toAiDataScopePatch(scope: AiDataScope): Partial<Project> {
  return {
    ai_api_mode: scope.api_mode,
    share_plan: scope.share_plan ? 1 : 0,
    share_git_meta: scope.share_git_meta ? 1 : 0,
    share_code_content: scope.share_code_content ? 1 : 0,
    share_remote_status: scope.share_remote_status ? 1 : 0,
  }
}

/* 读某个项目的配置。没有 GET /api/projects/:id（M1 欠账），
   取全量再筛——和设置页 / 详情页同一套做法 */
export async function getAiDataScope(projectId: number): Promise<AiDataScope> {
  const projects = await getProjects()
  const project = projects.find((item) => item.id === projectId)

  if (project === undefined) {
    throw new Error(`项目 ${projectId} 不存在`)
  }

  return toAiDataScope(project)
}

/* 保存配置。PUT 是补丁式的，只发这五列，不碰同一行的定时配置 /
   提醒阈值。返回值是后端回写的整行映射出的最新配置，
   调用方据此刷新自己手上的状态 */
export async function saveAiDataScope(projectId: number, scope: AiDataScope): Promise<AiDataScope> {
  const updated = await updateProject(projectId, toAiDataScopePatch(scope))
  return toAiDataScope(updated)
}
