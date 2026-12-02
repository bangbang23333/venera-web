import { createRequire } from 'node:module';
import path from 'node:path';

/**
 * 以「本模块文件位置」为基准解析依赖。
 *
 * 不能用 process.cwd()：发布包启动时 cwd 是解压目录根，而依赖在 <root>/app/node_modules，
 * 用 cwd 会去 <root>/node_modules 找（找不到就 MODULE_NOT_FOUND）。
 * 也不能直接用 require：在 vitest(ESM) 下 require 不可用。
 */
export function requireFromHere<T = unknown>(id: string): T {
  const base =
    typeof __filename === 'string' && __filename
      ? __filename
      : path.join(process.cwd(), 'apps', 'server', 'index.js');
  const req = createRequire(base);
  return req(id) as T;
}
