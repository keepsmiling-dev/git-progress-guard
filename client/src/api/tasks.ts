/* 任务接口的前端调用层：只负责发请求，不碰数据库。
   后端实现在 server/src/routes/tasks.ts，字段以它实际返回的为准，
   两边改一处要一起改。M1 后端没配代理，先写死地址 */

import { API_ORIGIN } from './config'
import { request } from './error'

/* 任务接口有两条不同前缀，所以基准地址只写到 /api：
   列表和创建挂在项目下（/api/projects/:projectId/tasks），
   单条改删挂在 /api/tasks/:id。
   后端也是这么挂的（见 server/src/index.ts），路径跟着走 */
const BASE_URL = `${API_ORIGIN}/api`

/* 与 tasks 表列名一一对应，响应体是 snake_case（CLAUDE.md 第八节）。
   不要在这里转成 camelCase：数据库、后端 SQL、JSON 已经是这一套名字，
   前端再转一层就多一处「对不上」的地方。
   下面是 CreateTaskInput / UpdateTaskInput，那是请求体，所以是 camelCase——
   两套名字并存是约定，不是笔误 */
export interface Task {
  id: number
  project_id: number
  /* 选填，且里程碑可以删——删里程碑时后端把这一列置 NULL
     （见 db.ts 的 ON DELETE SET NULL），所以类型是 number | null。
     不是可选属性：这一列每行都有，只是值可能是空 */
  milestone_id: number | null
  title: string
  /* 值域由后端白名单保证（server/src/routes/tasks.ts 的 TASK_STATUSES），
     前端不做运行时校验，所以这里写 string 而不是联合类型——
     写成 'not_started' | 'in_progress' | ... 等于替后端做保证，
     而后端改白名单时前端不会报错，只会静默对不上 */
  status: string
  weight: number
  due_date: string | null
  done_criteria: string | null
  assignee: string | null
  created_at: string
  updated_at: string
}

/* 创建任务的请求体。title 必填（后端 POST 会校验并回 400 field=title），
   所以这里也是必填——前端能提前发现的事不用等服务端报错。
   其余字段省略时后端补默认值：status 补 not_started、weight 补 1，
   dueDate / milestoneId / doneCriteria 存 NULL */
export interface CreateTaskInput {
  title: string
  status?: string
  weight?: number
  dueDate?: string
  /* number | null：null 表示「不关联里程碑」，后端把它存成 NULL
     （见 server/src/routes/tasks.ts 的 resolveMilestone，
     它把 null / undefined / 空串一并当「清空」处理）。
     省掉这个字段和显式传 null 在 POST 上结果一样，
     但在 PUT 上不一样——PUT 只改传进来的字段，省掉就是保持原值 */
  milestoneId?: number | null
  doneCriteria?: string
  /* 选填，空串由后端存成 NULL（同 dueDate / doneCriteria） */
  assignee?: string
}

/* 更新任务的请求体。字段和创建时一样，但全部可选：
   PUT /api/tasks/:id 只改传进来的字段，没传的保持原值（后端用补丁式 UPDATE 实现）。
   单独写而不写成 Partial<CreateTaskInput>，是因为两者是两份不同的接口约定——
   PUT 将来未必跟着 POST 一起变，捆在一起改一个动两个 */
export interface UpdateTaskInput {
  title?: string
  status?: string
  weight?: number
  dueDate?: string
  /* 理由同 CreateTaskInput 里那一处的注释。这里更需要 null：
     编辑时把下拉拨回「不关联」，只有显式传 null 才改得掉，
     省略这个字段会被后端当成「没改动」原样留着 */
  milestoneId?: number | null
  doneCriteria?: string
  /* 显式传空串才是清空；省略这个字段会被后端当成「没改动」保留原值 */
  assignee?: string
}

export function getTasks(projectId: number): Promise<Task[]> {
  return request<Task[]>(`${BASE_URL}/projects/${projectId}/tasks`)
}

export function createTask(projectId: number, data: CreateTaskInput): Promise<Task> {
  return request<Task>(`${BASE_URL}/projects/${projectId}/tasks`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
}

export function updateTask(id: number, data: UpdateTaskInput): Promise<Task> {
  return request<Task>(`${BASE_URL}/tasks/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
}

/* 返回 void 而不是后端给的 { ok: true }：
   调用方只需要知道「删掉了」，把响应体递出去，将来后端换个包的结构
   就得跟着改一遍所有调用方。失败仍然抛 ApiError（404 任务不存在） */
export async function deleteTask(id: number): Promise<void> {
  await request<{ ok: true }>(`${BASE_URL}/tasks/${id}`, { method: 'DELETE' })
}
