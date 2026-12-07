import { db } from '../db'

/* 计划修改记录（FR-02）：任务和里程碑每次字段真的变化时落一行。
   只记录，不参与完成率、提醒和 AI 评估——它是「这行数据是怎么变成现在这样」
   的流水账，不是业务状态。

   一行只记一个字段，而不是一次 PUT 记一行：
   - 前端展示时可以直接按字段说「状态：进行中 → 已完成」；
   - JSON 塞一整份前后快照，查某个字段的历史要全表扫并解析 JSON；
   - 字段是有限的几个，行数不会失控。 */

export type AuditEntityType = 'task' | 'milestone'

export interface AuditChange {
  field: string
  oldValue: unknown
  newValue: unknown
}

export interface AuditLogInput {
  projectId: number
  entityType: AuditEntityType
  entityId: number
  operator: string
  changes: AuditChange[]
}

const insertAuditLog = db.prepare(`
  INSERT INTO audit_logs (project_id, entity_type, entity_id, field_changed, old_value, new_value, operator)
  VALUES (@projectId, @entityType, @entityId, @field, @oldValue, @newValue, @operator)
`)

/* SQLite 的 TEXT 列会自动把数字转成文本，但 null 和空串必须分开：
   null 表示「没有值」（比如还没填截止日期），空串是用户可能真的输入过的东西。
   这里只转有值的，undefined 也按 null 处理——调用方传进来的都是列值，
   undefined 只可能来自写错列名，不该被静默写成字符串 "undefined" */
function toAuditText(value: unknown): string | null {
  if (value === null || value === undefined) return null
  return String(value)
}

/* 调用方负责只传「值真的变了」的字段，并把它和 UPDATE 放在同一个事务里：
   单独写日志或单独写业务列，都会留下对不上的一半。 */
export function recordAuditLogs(input: AuditLogInput): void {
  for (const change of input.changes) {
    insertAuditLog.run({
      projectId: input.projectId,
      entityType: input.entityType,
      entityId: input.entityId,
      field: change.field,
      oldValue: toAuditText(change.oldValue),
      newValue: toAuditText(change.newValue),
      operator: input.operator,
    })
  }
}
