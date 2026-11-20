#!/usr/bin/env node
/* 清理 E2E 专用端口上的残留进程（前端 5273 / 测试后端 3100）。

   背景：Playwright 在 Windows 上退出时虽然会 `taskkill /T` 杀进程树，
   但测试被 Ctrl+C、IDE 强制停止或整轮异常中断时，子进程仍可能活下来。
   下一轮启动就会报「port is already used」，或者在浏览器里直接
   ERR_CONNECTION_REFUSED。每次 `npm run test:e2e` 之前先跑这个脚本，
   把占着这两个端口的进程连同子进程一起结束。

   只碰这两个 E2E 端口，不影响开发时的 5173 / 3000。
   脚本本身永远以 0 退出：清理失败也不该把测试拦住。 */

import { execFileSync } from 'node:child_process'

const PORTS = [5273, 3100]
const isWindows = process.platform === 'win32'

function run(command, args) {
  return execFileSync(command, args, {
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'ignore'],
  })
}

/* 端口 → 正在 LISTEN 的 PID 列表 */
function listeningPids(port) {
  if (isWindows) {
    /* netstat 的状态列是英文 LISTENING；本地地址形如
       127.0.0.1:5273 / 0.0.0.0:5273 / [::]:5273，按「行尾端口」匹配 */
    const output = run('netstat', ['-ano', '-p', 'tcp'])
    const pids = new Set()

    for (const line of output.split(/\r?\n/)) {
      if (!line.includes('LISTENING')) continue

      const fields = line.trim().split(/\s+/)
      const localAddress = fields[1] ?? ''
      const pid = Number(fields[fields.length - 1])

      if (!localAddress.endsWith(`:${port}`)) continue
      if (Number.isInteger(pid) && pid > 0) pids.add(pid)
    }

    return [...pids]
  }

  /* macOS / Linux。lsof 不存在的环境返回空数组，交给下一轮自然失败 */
  const output = run('lsof', ['-ti', `tcp:${port}`, '-sTCP:LISTEN'])
  return output
    .split(/\s+/)
    .map(Number)
    .filter((pid) => Number.isInteger(pid) && pid > 0)
}

function kill(pid) {
  if (isWindows) {
    /* /T 连子进程一起杀：vite / tsx 往往挂在 shell 下面 */
    execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
    })
    return
  }

  process.kill(pid, 'SIGKILL')
}

let found = 0

for (const port of PORTS) {
  let pids = []

  try {
    pids = listeningPids(port)
  } catch (error) {
    console.warn(`[e2e] 查询端口 ${port} 失败：${error.message}`)
    continue
  }

  for (const pid of pids) {
    try {
      kill(pid)
      found += 1
      console.log(`[e2e] 已结束占用端口 ${port} 的进程 PID ${pid}`)
    } catch (error) {
      console.warn(`[e2e] 结束进程 ${pid}（端口 ${port}）失败：${error.message}`)
    }
  }
}

if (found === 0) {
  console.log(`[e2e] ${PORTS.join(' / ')} 均空闲`)
} else {
  /* 给操作系统一点时间回收监听套接字，避免紧接着的启动撞上残留状态 */
  await new Promise((resolve) => setTimeout(resolve, 300))
}
