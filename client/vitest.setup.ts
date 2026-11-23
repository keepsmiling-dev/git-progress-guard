// vitest.setup.ts
// 修复 Node >=23 的全局 localStorage 空壳问题

// 1. 使用交叉类型 + 类型断言，告诉 TS 我们挂载了 jsdom 属性
const jsdomHost = globalThis as typeof globalThis & {
  jsdom?: {
    window?: Record<string, unknown>;
  };
};

const jsdomWindow = jsdomHost.jsdom?.window;

if (jsdomWindow) {
  for (const key of ["localStorage", "sessionStorage"] as const) {
    // 2. 这里的 globalThis 同样需要使用 as unknown as Record 断言
    // 以避免 TS 认为 typeof globalThis 不能当作普通字典访问
    const testGlobal = globalThis as unknown as Record<string, unknown>;

    if (testGlobal[key] !== jsdomWindow[key]) {
      Object.defineProperty(globalThis, key, {
        get: () => jsdomWindow[key],
        configurable: true,
      });
    }
  }
}