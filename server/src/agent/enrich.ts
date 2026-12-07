import type { Evaluation } from './schema'
import type { EvidencePack, PlanMilestone, PlanTask } from './types'

/* 补充大模型输出
   计算任务截止天数、查找任务负责人等等工作 */

const OVERDUE = '已逾期'
const TODAY = '今天内'

// 审查报告 -> 待处理 -> 建议操作的时间提示
function timeHint(daysLeft: number | null): string | null {
  if (daysLeft === null) return null
  if (daysLeft < 0) return OVERDUE
  if (daysLeft === 0) return TODAY
  return `${daysLeft}天内`
}

// 补充建议操作
export function enrichActionItems(evaluation: Evaluation, pack: EvidencePack): Evaluation {
  /* share_plan = 0 时计划区块是 null：没有任务可补负责人/时间，
     照常返回原建议，不猜 */
  const tasks = new Map<string, PlanTask>(
    (pack.plan_snapshot?.tasks ?? []).map((task) => [task.source_id, task]),
  )
  const milestones = new Map<string, PlanMilestone>(
    (pack.plan_snapshot?.milestones ?? []).map((milestone) => [milestone.source_id, milestone]),
  )

  return {
    ...evaluation,
    action_items: evaluation.action_items.map((item) => {
      if (item.target_id !== null) {
        const task = tasks.get(item.target_id)
        if (task !== undefined) {
          return {
            ...item,
            assignee: task.assignee,
            time_hint: timeHint(task.days_left),
          }
        }

        const milestone = milestones.get(item.target_id)
        if (milestone !== undefined) {
          return {
            ...item,
            assignee: null,
            time_hint: timeHint(milestone.days_left),
          }
        }
      }

      /* 指向快照 / 提交、target_id 为 null，或对象已不在本轮 pack 里：
         查不到就留空，不猜 */
      return { ...item, assignee: null, time_hint: null }
    }),
  }
}
