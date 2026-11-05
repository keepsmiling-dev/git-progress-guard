import { describe, expect, it } from 'vitest'
import type { EvidencePack } from '../agent/types'
import {
  REDACTED_KEY,
  REDACTED_PATH,
  redactSensitiveData,
  redactString,
} from './redact'

/* 脱敏是发往模型前的唯一出口（铁律 8）。这里测的是「离开本机的东西
   长什么样」，不是规则本身怎么实现：命中与否最终都反映为占位符。 */

describe('redactString', () => {
  it('把带前缀的密钥替换成 [REDACTED_KEY]', () => {
    expect(redactString('token: sk-1234567890abcdef')).toBe(
      `token: ${REDACTED_KEY}`
    )
  })

  it('把敏感路径替换成 [REDACTED_PATH]', () => {
    expect(redactString('读取 .env 文件')).toBe(`读取 ${REDACTED_PATH} 文件`)
    expect(redactString('cat /home/user/.ssh/id_rsa')).toBe(
      `cat ${REDACTED_PATH}`
    )
  })

  it('不误伤普通正文里的「密码」二字', () => {
    const text = '重构密码模块'
    expect(redactString(text)).toBe(text)
  })
})

describe('redactSensitiveData', () => {
  it('递归清洗对象和数组里的字符串值，不动字段名和结构', () => {
    const pack = {
      meta: {
        data_scope: [],
        review_window: {
          trigger_type: 'manual',
          duration_text: 'past 1 day',
        },
      },
      project_info: {
        project_id: 1,
        name: 'sk-1234567890abcdef 项目',
        branch: 'main',
        timezone: 'Asia/Shanghai',
        local_now: '2026-11-05 12:00:00',
      },
      user_corrections: [
        {
          source_id: 'correction:1',
          task_id: 'task:16',
          content: '部署时误把 .env 里的 key 贴进了提交信息',
          created_at: '2026-11-05 11:00:00',
        },
      ],
    } as unknown as EvidencePack

    const result = redactSensitiveData(pack)

    expect(result.project_info.name).toBe(`${REDACTED_KEY} 项目`)
    expect(result.user_corrections[0]?.content).toBe(
      `部署时误把 ${REDACTED_PATH} 里的 key 贴进了提交信息`
    )
    // 结构、字段名、source_id 原样保留，白名单和前端都靠它们
    expect(result.user_corrections[0]?.source_id).toBe('correction:1')
    expect(result.user_corrections[0]?.task_id).toBe('task:16')
    expect(result.meta.review_window.trigger_type).toBe('manual')
  })

  it('返回新对象，不污染调用方手里的 pack', () => {
    const pack = {
      project_info: { name: 'sk-1234567890abcdef' },
    } as unknown as EvidencePack

    redactSensitiveData(pack)

    expect(pack.project_info.name).toBe('sk-1234567890abcdef')
  })
})
