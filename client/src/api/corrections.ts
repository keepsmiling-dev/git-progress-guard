/* 纠错接口的前端调用层：只负责发请求，不碰数据库。
   后端实现在 server/src/routes/corrections.ts，字段以它实际返回的为准，
   两边改一处要一起改。M1 后端没配代理，先写死地址 */

import { API_ORIGIN } from './config'
import { request } from './error'

const BASE_URL = `${API_ORIGIN}/api/projects`

/* 与 corrections 表一一对应，响应体是 snake_case（CLAUDE.md 第八节），
   不在这里转成 camelCase——多一层翻译就多一处对不上的地方 */
export interface Correction {
  id: number
  project_id: number
  /* 选填：null 表示这条纠错是对整次评估说的，不针对某个任务
     （后端删任务时也会把它置 NULL，见 db.ts 的 ON DELETE SET NULL） */
  task_id: number | null
  /* 这条纠错是在哪份报告上提的（提交时的 reviewId）。null 表示提交时
     没带 reviewId 或那份报告已被删除——这时溯源链路只有「新报告 →
     parent_review_id」这半段，从旧报告反查不到这条反馈 */
  review_id: number | null
  content: string
  created_at: string
}

/* 请求体用 camelCase（CLAUDE.md 第八节）。
   content 必填，后端 trim 后为空会回 400 带 field="content"，前端先拦一次；
   taskId 省略时后端存 NULL——目前报告页是全局反馈，只传 content。

   reviewId 是用户正在看的那份报告：后端用它写两处——纠错行的
   corrections.review_id（这条反馈挂在哪份报告上），以及新报告的
   reviews.parent_review_id（新报告由哪份报告反馈而来），
   报告页的「返回原报告」就靠后者。报告页一定会带；
   不带就只能做一次无溯源的重评，两个字段都是 NULL */
export interface CreateCorrectionInput {
  content: string
  taskId?: number
  reviewId?: number
}

/* POST 的响应：纠错行本身 + 这次重评的结果。

   新报告的两个 id 叫 new_review_id / new_snapshot_id，不叫 review_id：
   纠错行自带的 review_id 是「被反馈的那份报告」，同名的话同一个字段
   在 GET 和 POST 里指向链路的两端，前端很容易跳反方向。
   两者为 null 表示没能重评（项目还没有快照、或评估落库出错），
   纠错仍然已经存下——两种情况要给用户不同的提示 */
export interface CorrectionResult extends Correction {
  new_review_id: number | null
  new_snapshot_id: number | null
  ai_status: string | null
}

/* 这个请求会同步等一次模型调用（后端最长 30 秒超时），
   调用方必须把按钮置于「提交中」，不要用乐观更新 */
export function createCorrection(
  projectId: number,
  data: CreateCorrectionInput,
): Promise<CorrectionResult> {
  return request<CorrectionResult>(`${BASE_URL}/${projectId}/corrections`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
}
