/* Vant 的 Toast 是函数式调用，页面直接 import 用。
   这里单独包一层只是为了测试：vitest 的 vi.mock 拦不住 node_modules 里的包，
   拦本地模块没问题，页面统一从这儿取，测试就能照常断言「先关 Loading 再弹提示」。 */
export { showLoadingToast, showToast } from 'vant'
