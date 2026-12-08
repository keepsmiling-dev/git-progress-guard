import { Router } from 'express'
import { execFile } from 'node:child_process'
import path from 'node:path'

/* 本机系统能力。目前只有一个：调起系统原生的文件夹选择对话框
   （POST /api/system/browse-folder）。

   浏览器的安全沙箱拿不到本地文件夹的绝对路径，所以「浏览」按钮必须由
   后端代劳。它是本地单人使用的工具，接口只允许环回地址访问——
   这个接口会弹出一个系统窗口，不该被局域网里的另一台机器触发。

   硬性约束（见任务要求）：
   1. 不接收任何请求体参数，要拼进命令行的内容全是常量，没有注入面；
   2. 输出统一走 UTF-8，避免中文路径在 Windows 控制台代码页上变成乱码；
   3. 只实现 Windows / macOS，其余平台回 501 让用户手动输入路径。 */

const router = Router()

const CANCEL_SENTINEL = '__CANCELED__'

/* Windows：PowerShell 5.1 的 FolderBrowserDialog。
   脚本里的中文提示和路径都通过 base64 进出，stdout 只会有 ASCII，
   不依赖控制台代码页——默认 GBK 的命令行会把中文路径写坏。

   -EncodedCommand 收 UTF-16LE 的 base64，省掉所有命令行引号转义；
   也正因为没有转义，这段脚本不可能是「用户输入拼进去」的。

   owner 是一个最小化、置顶的空白窗体，用来把对话框顶到浏览器前面：
   直接 ShowDialog() 时，从无窗口的后台进程弹出来的窗口容易藏在后面。 */
const WINDOWS_SCRIPT = `
Add-Type -AssemblyName System.Windows.Forms | Out-Null
$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.ShowInTaskbar = $false
$owner.WindowState = [System.Windows.Forms.FormWindowState]::Minimized
$owner.Show()
$dialog = New-Object System.Windows.Forms.FolderBrowserDialog
$dialog.Description = '选择 Git 仓库文件夹'
$dialog.ShowNewFolderButton = $false
$result = $dialog.ShowDialog($owner)
$owner.Dispose()
if ($result -eq [System.Windows.Forms.DialogResult]::OK) {
  [Console]::Out.Write([Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($dialog.SelectedPath)))
} else {
  [Console]::Out.Write('${CANCEL_SENTINEL}')
}
`

export interface PickerCommand {
  command: string
  args: string[]
}

/* 用完整路径调 PowerShell，免得 PATH 被改过时找不到。
   SystemRoot 一般都有；取不到时退回裸命令名。 */
function powershellPath(): string {
  const systemRoot = process.env.SystemRoot ?? process.env.windir
  if (!systemRoot) return 'powershell.exe'
  return path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
}

/* 按平台给出要执行的命令；不支持的平台返回 null。
   platform 作为参数传进来（而不是直接读 process.platform），测试才能覆盖两个分支。 */
export function folderPickerCommand(platform: NodeJS.Platform): PickerCommand | null {
  if (platform === 'win32') {
    return {
      command: powershellPath(),
      args: [
        '-NoProfile',
        '-NonInteractive',
        '-STA',
        '-EncodedCommand',
        Buffer.from(WINDOWS_SCRIPT, 'utf16le').toString('base64'),
      ],
    }
  }

  if (platform === 'darwin') {
    /* POSIX path of 会把文件夹的 POSIX 路径原样输出，末尾自带一个 "/"，
       由 stripTrailingSeparator 去掉。用户取消时 osascript 以非 0 退出，
       由调用方识别 stderr 里的 "User canceled"（-128）。 */
    return {
      command: 'osascript',
      args: ['-e', 'POSIX path of (choose folder with prompt "选择 Git 仓库文件夹")'],
    }
  }

  return null
}

/* 去掉路径末尾的分隔符（macOS 的 choose folder 会带一个）。
   盘符根目录 "C:\" / "C:/" 和 POSIX 根 "/" 必须原样保留：
   去掉之后 "C:" 和空串都不是合法路径了。 */
export function stripTrailingSeparator(value: string): string {
  if (value.length <= 1 || !/[\\/]$/.test(value)) return value
  if (/^[A-Za-z]:[\\/]$/.test(value)) return value
  return value.replace(/[\\/]+$/, '')
}

export type PickerResult = { canceled: true } | { path: string }

/* 把子进程的 stdout 翻译成接口响应。
   Windows 的 stdout 是路径的 base64（见 WINDOWS_SCRIPT），取消时是哨兵；
   macOS 直接就是路径。空输出、空路径都当作取消：对话框可能正常关掉了，
   但没拿到「选了哪个目录」这件事。 */
export function parsePickerOutput(platform: NodeJS.Platform, stdout: string): PickerResult {
  const raw = stdout.trim()
  if (!raw || raw === CANCEL_SENTINEL) return { canceled: true }

  const picked = platform === 'win32' ? Buffer.from(raw, 'base64').toString('utf8') : raw
  const value = stripTrailingSeparator(picked.trim())
  return value ? { path: value } : { canceled: true }
}

/* 环回地址判定。req.socket.remoteAddress 在 IPv4 上是 "127.0.0.1"，
   在 IPv6 上是 "::1"，双栈监听时还可能是 "::ffff:127.0.0.1"。 */
export function isLoopbackAddress(address: string | undefined): boolean {
  if (!address) return false
  const normalized = address.startsWith('::ffff:') ? address.slice(7) : address
  return normalized === '127.0.0.1' || normalized === '::1'
}

/* Origin 白名单。浏览器里任何网页都能向 localhost 发 POST，
   所以除了环回地址，还要求带 Origin 的请求必须来自本机前端
   （开发态 Vite 的 5173、交付态同源的 3000 都包含在内）。
   没有 Origin 的请求放行：curl、脚本和同源 GET 不带这个头。 */
export function isLocalOrigin(origin: string | undefined): boolean {
  if (!origin) return true
  try {
    const { hostname } = new URL(origin)
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]'
  } catch {
    return false
  }
}

interface PickerRun {
  stdout: string
  stderr: string
  code: number
  timedOut: boolean
}

/* 子进程统一用 execFile：命令和参数分开传，不经过 shell，
   参数里的空格、中文和引号都不需要转义。 */
const PICKER_TIMEOUT_MS = 5 * 60 * 1000

function runPicker(picker: PickerCommand): Promise<PickerRun> {
  return new Promise((resolve) => {
    execFile(
      picker.command,
      picker.args,
      {
        timeout: PICKER_TIMEOUT_MS,
        windowsHide: true,
        encoding: 'utf8',
        maxBuffer: 1024 * 1024,
      },
      (error, stdout, stderr) => {
        const code =
          error && typeof (error as { code?: unknown }).code === 'number'
            ? (error as { code: number }).code
            : error
              ? 1
              : 0
        resolve({
          stdout: stdout ?? '',
          stderr: stderr ?? '',
          code,
          timedOut: Boolean(error && (error as { killed?: boolean }).killed),
        })
      },
    )
  })
}

/* 同一时刻只允许一个对话框。连点、多标签页同时点都能被这道锁挡住，
   否则用户面前会叠出两个系统窗口，第一个还没法关。 */
let pickerOpen = false

/* POST /api/system/browse-folder
   成功：{ path: "C:\\Users\\xxx\\my-repo" }
   取消：{ canceled: true }
   非本机 / 并发 / 不支持的平台：403 / 409 / 501，body 是 { error }。 */
router.post('/browse-folder', async (req, res) => {
  if (!isLoopbackAddress(req.socket.remoteAddress)) {
    res.status(403).json({ error: '仅允许本机访问' })
    return
  }
  if (!isLocalOrigin(req.get('origin'))) {
    res.status(403).json({ error: '仅允许本机页面调用' })
    return
  }

  const picker = folderPickerCommand(process.platform)
  if (!picker) {
    res.status(501).json({ error: '当前系统暂不支持原生文件夹选择，请手动输入仓库路径' })
    return
  }

  if (pickerOpen) {
    res.status(409).json({ error: '文件夹选择窗口已打开，请先完成当前选择' })
    return
  }

  pickerOpen = true
  try {
    const run = await runPicker(picker)

    if (run.timedOut) {
      res.status(504).json({ error: '等待选择文件夹超时，请重试或手动输入路径' })
      return
    }

    /* macOS 取消不是 0 退出：osascript 报 "User canceled. (-128)"。
       那是用户关掉了窗口，不是失败，照常回 canceled。 */
    if (process.platform === 'darwin' && run.code !== 0) {
      if (/user canceled|-128/i.test(run.stderr)) {
        res.json({ canceled: true })
        return
      }
      console.error(
        'POST /api/system/browse-folder failed:',
        run.stderr.trim() || `osascript exited with code ${run.code}`,
      )
      res.status(500).json({ error: '调起文件夹选择器失败' })
      return
    }

    if (run.code !== 0) {
      /* 只记 stderr 的原因，不回给前端：里面是 PowerShell 的英文堆栈，
         用户看了也不知道该做什么 */
      console.error(
        'POST /api/system/browse-folder failed:',
        run.stderr.trim() || `${picker.command} exited with code ${run.code}`,
      )
      res.status(500).json({ error: '调起文件夹选择器失败' })
      return
    }

    res.json(parsePickerOutput(process.platform, run.stdout))
  } catch (err) {
    console.error(
      'POST /api/system/browse-folder failed:',
      err instanceof Error ? err.message : err,
    )
    res.status(500).json({ error: '调起文件夹选择器失败' })
  } finally {
    pickerOpen = false
  }
})

export default router
