import { describe, expect, it } from 'vitest'
import {
  folderPickerCommand,
  isLocalOrigin,
  isLoopbackAddress,
  parsePickerOutput,
  stripTrailingSeparator,
} from './system'

describe('folderPickerCommand', () => {
  it('Windows 走 PowerShell 的 -EncodedCommand，命令行里没有可变内容', () => {
    const command = folderPickerCommand('win32')

    expect(command).not.toBeNull()
    expect(command?.command.toLowerCase()).toContain('powershell')
    expect(command?.args).toContain('-EncodedCommand')
    expect(command?.args).toContain('-STA')
  })

  it('macOS 走 osascript 的 choose folder', () => {
    const command = folderPickerCommand('darwin')

    expect(command?.command).toBe('osascript')
    expect(command?.args.join(' ')).toContain('choose folder')
  })

  it('其余平台返回 null，由路由回 501', () => {
    expect(folderPickerCommand('linux')).toBeNull()
    expect(folderPickerCommand('freebsd')).toBeNull()
  })
})

describe('parsePickerOutput', () => {
  it('Windows 从 base64 解出含中文和空格的路径', () => {
    const picked = 'C:\\Users\\张三\\My Repo'
    const stdout = `${Buffer.from(picked, 'utf8').toString('base64')}\r\n`

    expect(parsePickerOutput('win32', stdout)).toEqual({ path: picked })
  })

  it('取消哨兵和空输出都当作取消', () => {
    expect(parsePickerOutput('win32', '__CANCELED__\r\n')).toEqual({ canceled: true })
    expect(parsePickerOutput('darwin', '   \n')).toEqual({ canceled: true })
  })

  it('macOS 去掉 choose folder 自带的末尾斜杠', () => {
    expect(parsePickerOutput('darwin', '/Users/paddie/My Repo/\n')).toEqual({
      path: '/Users/paddie/My Repo',
    })
  })

  it('盘符根目录和 POSIX 根不被削成非法路径', () => {
    expect(stripTrailingSeparator('C:\\')).toBe('C:\\')
    expect(stripTrailingSeparator('C:/')).toBe('C:/')
    expect(stripTrailingSeparator('/')).toBe('/')
    expect(stripTrailingSeparator('/Users/paddie///')).toBe('/Users/paddie')
  })
})

describe('isLoopbackAddress', () => {
  it('认 IPv4 / IPv6 / IPv4-mapped 三种环回写法', () => {
    expect(isLoopbackAddress('127.0.0.1')).toBe(true)
    expect(isLoopbackAddress('::1')).toBe(true)
    expect(isLoopbackAddress('::ffff:127.0.0.1')).toBe(true)
  })

  it('局域网地址和空值都不放行', () => {
    expect(isLoopbackAddress('192.168.1.8')).toBe(false)
    expect(isLoopbackAddress(undefined)).toBe(false)
  })
})

describe('isLocalOrigin', () => {
  it('本机前端（任意端口）放行，没有 Origin 也放行', () => {
    expect(isLocalOrigin(undefined)).toBe(true)
    expect(isLocalOrigin('http://localhost:5173')).toBe(true)
    expect(isLocalOrigin('http://127.0.0.1:3000')).toBe(true)
    expect(isLocalOrigin('http://[::1]:5173')).toBe(true)
  })

  it('别的站点和畸形 Origin 不放行', () => {
    expect(isLocalOrigin('https://evil.example.com')).toBe(false)
    expect(isLocalOrigin('not a url')).toBe(false)
  })
})
