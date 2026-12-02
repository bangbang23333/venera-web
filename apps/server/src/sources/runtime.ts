import path from 'node:path';
import { createRequire } from 'node:module';
import type { RuntimeGlobals, UIApi, VeneraConfigSource } from 'venera-runtime';
import { logger } from '../logger';

type RuntimeModule = typeof import('venera-runtime');

let runtimeModule: RuntimeModule | null = null;
let globals: RuntimeGlobals | null = null;
let runtimeDataDir: string | null = null;

/**
 * venera-runtime 在第一次使用时读取 VENERA_RUNTIME_DATA_DIR，
 * 因此必须在 require 之前设置环境变量，并只 require 一次。
 */
export function initVeneraRuntime(dataDir: string, ui: UIApi): RuntimeGlobals {
  if (globals) return globals;
  runtimeDataDir = path.join(dataDir, 'venera-runtime');
  process.env.VENERA_RUNTIME_DATA_DIR = runtimeDataDir;
  // 用 createRequire 加载 CJS 运行时，同时兼容 tsc(CJS) 与 vitest(ESM) 两种执行环境
  const nodeRequire = createRequire(path.join(process.cwd(), 'noop.js'));
  runtimeModule = nodeRequire('venera-runtime') as RuntimeModule;
  runtimeModule.initializeDatabase();
  const g = runtimeModule.createVeneraRuntime();
  g.UI = ui;
  try {
    runtimeModule.configManager.locale = 'zh_CN';
  } catch {
    /* ignore */
  }
  globals = g;
  logger.info('source', `venera-runtime ${runtimeModule.APP.version} 初始化完成，数据目录 ${runtimeDataDir}`);
  return g;
}

export function getGlobals(): RuntimeGlobals {
  if (!globals) throw new Error('venera-runtime 尚未初始化');
  return globals;
}

export function getRuntime(): RuntimeModule {
  if (!runtimeModule) throw new Error('venera-runtime 尚未初始化');
  return runtimeModule;
}

export function getRuntimeDataDir(): string {
  if (!runtimeDataDir) throw new Error('venera-runtime 尚未初始化');
  return runtimeDataDir;
}

export async function loadSourceCode(code: string): Promise<VeneraConfigSource> {
  const g = getGlobals();
  const { loadVeneraConfigBySourceCodeAsync } = getRuntime();
  return loadVeneraConfigBySourceCodeAsync(code, g, true);
}

/** 从注册表中移除（运行时无反注册 API，直接删引用）。 */
export function unregisterSource(key: string): void {
  const g = globals;
  if (!g) return;
  if (g.ComicSource.sources && key in g.ComicSource.sources) {
    delete (g.ComicSource.sources as Record<string, VeneraConfigSource>)[key];
  }
}

export function registeredSources(): Record<string, VeneraConfigSource> {
  return (getGlobals().ComicSource.sources ?? {}) as Record<string, VeneraConfigSource>;
}
