/* 里程碑接口的前端调用层：只负责发请求，不碰数据库。
   后端实现在 server/src/routes/milestones.ts，字段以它实际返回的为准，
   两边改一处要一起改。M1 后端没配代理，先写死地址 */

import { API_ORIGIN } from './config'
import { request } from './error'

/* 里程碑接口也有两条前缀，所以基准地址只写到 /api：
   列表和创建挂在项目下（/api/projects/:projectId/milestones），
   单条改删挂在 /api/milestones/:id。
   后端也是这么挂的（见 server/src/index.ts），路径跟着走 */
const BASE_URL = `${API_ORIGIN}/api`

/* 与 milestones 表列名一一对应，响应体是 snake_case（CLAUDE.md 第八节）。
   不在这里转成 camelCase：数据库、后端 SQL、JSON 已经是这一套名字。
   下面是 CreateMilestoneInput / UpdateMilestoneInput，那是请求体，
   所以是 camelCase——两套名字并存是约定，不是笔误 */
export interface Milestone {
  id: number
  project_id: number
  title: string
  due_date: string | null
  /* 值域由后端白名单保证（server/src/routes/milestones.ts 的
     MILESTONE_STATUSES，目前是三档 not_started / in_progress / done），
     前端不做运行时校验，所以这里写 string 而不是联合类型——
     写成联合类型等于替后端做保证，而后端改白名单时前端不会报错，
     只会静默对不上（同 tasks.ts 的 status） */
  status: string
  done_criteria: string | null
  /* 改成 done 的时刻（UTC），口径同 tasks.completed_at：
     只有 not done → done 这一次状态迁移会写它，撤回完成时清回 NULL。
     时间线的「已完成」梯队按它倒序排，老库里已完成但没有这一列的读出来是 null */
  completed_at: string | null
  created_at: string
  updated_at: string
}

/* 创建里程碑的请求体。title 必填（后端 POST 会校验并回 400 field=title），
   所以这里也是必填——前端能提前发现的事不用等服务端报错。
   其余字段省略时后端补默认值：status 补 not_started，
   dueDate / doneCriteria 存 NULL */
export interface CreateMilestoneInput {
  title: string
  dueDate?: string
  status?: string
  doneCriteria?: string
}

/* 更新里程碑的请求体。字段和创建时一样，但全部可选：
   PUT /api/milestones/:id 只改传进来的字段，没传的保持原值（后端用补丁式 UPDATE 实现）。
   单独写而不写成 Partial<CreateMilestoneInput>，是因为两者是两份不同的接口约定——
   PUT 将来未必跟着 POST 一起变，捆在一起改一个动两个。

   注意 project_id 不在这里，后端也不接受：里程碑不能换项目，
   传了会被静默忽略（理由见 server/src/routes/milestones.ts 的 PUT） */
export interface UpdateMilestoneInput {
  title?: string
  dueDate?: string
  status?: string
  doneCriteria?: string
}

export function getMilestones(projectId: number): Promise<Milestone[]> {
  return request<Milestone[]>(`${BASE_URL}/projects/${projectId}/milestones`)
}

export function createMilestone(
  projectId: number,
  data: CreateMilestoneInput,
): Promise<Milestone> {
  return request<Milestone>(`${BASE_URL}/projects/${projectId}/milestones`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
}

export function updateMilestone(
  id: number,
  data: UpdateMilestoneInput,
): Promise<Milestone> {
  return request<Milestone>(`${BASE_URL}/milestones/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
}

/* 返回 void 而不是后端给的 { ok: true }：
   调用方只需要知道「删掉了」，把响应体递出去，将来后端换个包的结构
   就得跟着改一遍所有调用方。失败仍然抛 ApiError（404 里程碑不存在） */
export async function deleteMilestone(id: number): Promise<void> {
  await request<{ ok: true }>(`${BASE_URL}/milestones/${id}`, {
    method: 'DELETE',
  })
}
