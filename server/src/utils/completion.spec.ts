import { describe, expect, it, vi } from 'vitest'

/* completion.ts 自身不碰库，但它依赖的 utils/http.ts 在模块加载时就
   prepare 了一条项目查询。不 mock 的话，import 阶段会直接打开
   server/data.db——这正是 Memory 里记的那类事故，测试不能碰真实库。
   这里所有查询都不会被调用，哑语句足够。 */
vi.mock('../db', () => ({
  db: {
    prepare: () => ({ get: () => undefined, all: () => [] }),
  },
}))

import { parseCompletionMeta, parseOperator } from './completion'

/* 完成元信息只应该在 not done → done 那一次迁移里读（见 db.ts 的三列同生共死）。
   这里钉住默认值和清洗规则：请求体是用户输入，空白、非字符串都不能原样落库。 */

describe('parseCompletionMeta', () => {
  it('不传 operator / source 时用首版本地单人的默认值', () => {
    expect(parseCompletionMeta({})).toEqual({
      completed_by: '当前用户',
      completion_source: 'ui',
    })
  })

  it('去掉首尾空白后落库', () => {
    expect(parseCompletionMeta({ operator: '  Alice  ', source: '  system  ' })).toEqual({
      completed_by: 'Alice',
      completion_source: 'system',
    })
  })

  it('空白串按「没填」处理，退回默认值', () => {
    expect(parseCompletionMeta({ operator: '   ', source: '\t' })).toEqual({
      completed_by: '当前用户',
      completion_source: 'ui',
    })
  })

  it('非字符串按「没填」处理，不把对象 / 数字塞进文本列', () => {
    expect(parseCompletionMeta({ operator: 42, source: { name: 'ui' } })).toEqual({
      completed_by: '当前用户',
      completion_source: 'ui',
    })
  })

  it('source 不做白名单校验，只保证是非空文本', () => {
    /* 将来的定时任务 / 导入入口会显式传 'system' 之类的值；
       这里只清洗，不拦截，避免每加一个入口就回来改一次 */
    expect(parseCompletionMeta({ source: 'import' }).completion_source).toBe('import')
  })
})

describe('parseOperator', () => {
  it('完成记录和修改记录共用同一份操作人默认值', () => {
    expect(parseOperator({})).toBe('当前用户')
    expect(parseOperator({ operator: '  Alice  ' })).toBe('Alice')
    expect(parseOperator({ operator: 42 })).toBe('当前用户')
  })
})
