/* 后端地址。M1 没配代理，前后端各起一个进程，前端直接请求这个源。

   client/src/api/ 下的请求都从这里拼路径，不各自写死。
   写两份的话，换地址（接代理、改端口、换机器）时只改一处不报错，
   另一处照常编译照常跑，只是永远连不上——排查时先怀疑后端挂了，
   方向就歪了 */

/* E2E 时由 Playwright 注入 VITE_API_ORIGIN，指向独立端口上的测试后端；
   开发态没有代理，仍连本地后端 3000；
   生产构建由后端同源托管，用相对路径，换端口或换机器访问都不用改配置 */
const injectedOrigin = import.meta.env.VITE_API_ORIGIN
export const API_ORIGIN = injectedOrigin ?? (import.meta.env.DEV ? 'http://localhost:3000' : '')
