/* 计划修改记录的只读接口：任务 / 里程碑编辑弹窗里的「修改记录」折叠区用它。
   写入在 PUT 接口里完成，前端不直接写这张表。 */

import { API_ORIGIN } from './config'
import { request } from './error'

const BASE_URL = `${API_ORIGIN}/api`

export type AuditEntityType = 'task' | 'milestone'

/* 与 audit_logs 表列名一一对应，响应体是 snake_case（CLAUDE.md 第八节）。
   old_value / new_value 在库里是 TEXT，null 表示「原本没有值」或「被清空」；
   数字（weight、milestone_id）在后端已经统一转成字符串 */
export interface AuditLog {
  id: number
  project_id: number
  entity_type: AuditEntityType
  entity_id: number
  field_changed: string
  old_value: string | null
  new_value: string | null
  operator: string
  created_at: string
}

/* entityId 必填、entityType 必填；limit 交给后端默认 20 和上限 100。
   参数用 URLSearchParams 拼，省得手写 & 和 encode */
export function getAuditLogs(
  projectId: number,
  entityType: AuditEntityType,
  entityId: number,
  limit?: number,
): Promise<AuditLog[]> {
  const params = new URLSearchParams({
    entityType,
    entityId: String(entityId),
  })
  if (limit !== undefined) params.set('limit', String(limit))

  return request<AuditLog[]>(`${BASE_URL}/projects/${projectId}/audit-logs?${params.toString()}`)
}
