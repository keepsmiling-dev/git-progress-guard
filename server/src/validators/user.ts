import { z } from 'zod'

/* PUT /api/user/profile 的入参契约。

   只用 z.object 的默认行为（未知字段直接丢弃），不写 .strict()：
   请求体里带 id 也不会报错，更不会进 SQL——更新目标在路由里固定为
   id = 1，单用户场景没有第二个用户可改。

   trim 放在校验之前：只输入空格等于没填，必须回 400，不能把空串存进库 */
export const updateUserProfileSchema = z.object({
  name: z
    .string('姓名必须是文本')
    .trim()
    .min(1, '请输入姓名')
    .max(20, '姓名最多 20 个字符'),
})

export type UpdateUserProfileInput = z.infer<typeof updateUserProfileSchema>
