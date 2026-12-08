/* 本机系统能力的前端调用层。后端实现在 server/src/routes/system.ts。

   目前只有文件夹选择：浏览器拿不到本地目录的绝对路径，这件事只能让
   后端调系统原生对话框来做。 */

import { API_ORIGIN } from './config'
import { request } from './error'

const BASE_URL = `${API_ORIGIN}/api/system`

/* 两种结果互斥：选了目录带回 path，用户取消带回 canceled。
   空路径不当作成功——后端已经把它归一成 canceled，这里只按字段判断 */
export type BrowseFolderResult = { canceled: true } | { path: string }

/* POST /api/system/browse-folder

   调用期间会一直挂着，直到用户选中或关掉系统对话框（后端上限 5 分钟）。
   后端回 403 / 409 / 501 时抛 ApiError，message 是可以直接展示的中文。

   不传请求体：后端只弹本机对话框，不需要前端提供任何路径参数，
   也就不存在把用户输入拼进命令行的问题。 */
export function browseFolder(): Promise<BrowseFolderResult> {
  return request<BrowseFolderResult>(`${BASE_URL}/browse-folder`, { method: 'POST' })
}
