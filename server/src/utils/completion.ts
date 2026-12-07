import { toNullableText } from './http'

/* 完成元信息：谁把任务 / 里程碑标成 done 的、从哪个入口标的。
   tasks.ts 和 milestones.ts 各要一份，放 utils 让两边共用——
   各写一遍的话，默认值改一个字就会出现「任务记当前用户、里程碑记空」
   这种同一动作两种记法的情况。

   这两列和 completed_at 同生共死（db.ts）：只在 not done → done
   这一次迁移里写，撤回完成时一起清 NULL。所以调用方只应该在
   becameDone 时取这份值，别的分支不要读。

   请求体里 operator / source 都是选填的：
   - operator 不传就写「当前用户」——首版本地单人使用，没有登录态，
     请求能到这儿就是这个人自己在他的机器上点的；
   - source 不传就写 'ui'——能走到 PUT 接口的只有界面操作，
     将来的定时任务 / 导入这类入口要显式传 'system'。

   source 不做白名单校验：现在只有 'ui' 一个真实来源，
   将来每加一个入口就要回来改一次路由文件，而值本身只是给人看的文本，
   写错了也不会算错任何数。这里只保证存进去的是去掉首尾空白的非空文本 */
const DEFAULT_OPERATOR = '当前用户'
const DEFAULT_COMPLETION_SOURCE = 'ui'

export interface CompletionMeta {
  completed_by: string
  completion_source: string
}

/* 操作人只有一个来源：请求体里的 operator，没传就是默认值。
   完成记录和修改记录（audit_logs）都从这里取，避免同一动作在两处
   记成不同的名字 */
export function parseOperator(body: Record<string, unknown>): string {
  return toNullableText(body.operator) ?? DEFAULT_OPERATOR
}

export function parseCompletionMeta(body: Record<string, unknown>): CompletionMeta {
  return {
    completed_by: parseOperator(body),
    completion_source: toNullableText(body.source) ?? DEFAULT_COMPLETION_SOURCE,
  }
}
