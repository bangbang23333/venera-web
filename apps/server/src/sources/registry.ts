import fs from 'node:fs';
import path from 'node:path';
import type { DB } from '../db';
import type { AppConfig } from '../config';
import { AppError, sourceError, sourceNotFound, validation } from '../errors';
import { logger } from '../logger';
import { sha256Hex, withTimeout } from '../util';
import { getGlobals, getRuntime, initVeneraRuntime, loadSourceCode, registeredSources, unregisterSource } from './runtime';
import { SourceUiBridge, sourceContext } from './ui-bridge';
import type { SourceCapabilities, SourceInfoDto, VeneraConfigSource } from './types';

export interface SourceRow {
  key: string;
  name: string;
  version: string;
  url: string;
  file_name: string;
  enabled: number;
  sort_order: number;
  imported_at: number;
  updated_at: number;
  last_error: string | null;
}

function capabilitiesOf(source: VeneraConfigSource): SourceCapabilities {
  return {
    search: Boolean(source.search?.load || source.search?.loadNext),
    explore: Array.isArray(source.explore) && source.explore.length > 0,
    account: Boolean(source.account),
    cookiesLogin: Boolean(source.account?.loginWithCookies),
    webviewLogin: Boolean(source.account?.loginWithWebview),
    settings: Boolean(source.settings && Object.keys(source.settings).length > 0),
    archive: Boolean(source.comic?.archive),
    favorite: Boolean(source.favorites),
  };
}

export class SourceRegistry {
  readonly loaded = new Map<string, VeneraConfigSource>();
  readonly errors = new Map<string, string>();
  private initDone = false;

  constructor(
    private readonly db: DB,
    private readonly cfg: AppConfig,
    private readonly uiBridge: SourceUiBridge,
  ) {}

  /** 初始化运行时并加载全部已启用源。 */
  async loadAll(): Promise<void> {
    if (!this.initDone) {
      initVeneraRuntime(this.cfg.dataDir, this.uiBridge.api());
      this.initDone = true;
    }
    fs.mkdirSync(this.cfg.sourcesDir, { recursive: true });
    const rows = this.db.prepare('SELECT * FROM sources ORDER BY sort_order, key').all() as SourceRow[];
    for (const row of rows) {
      if (!row.enabled) continue;
      try {
        await this.loadKey(row.key);
      } catch (e) {
        const message = (e as Error).message;
        this.errors.set(row.key, message);
        this.db.prepare('UPDATE sources SET last_error = ?, updated_at = ? WHERE key = ?').run(message, Date.now(), row.key);
        logger.error('source', `加载源 ${row.key} 失败: ${message}`);
      }
    }
  }

  private fileOf(key: string): string {
    return path.join(this.cfg.sourcesDir, `${key}.js`);
  }

  async loadKey(key: string): Promise<VeneraConfigSource> {
    const row = this.db.prepare('SELECT * FROM sources WHERE key = ?').get(key) as SourceRow | undefined;
    if (!row) throw sourceNotFound(key);
    const file = this.fileOf(key);
    if (!fs.existsSync(file)) throw new AppError('SOURCE_NOT_FOUND', `源脚本文件缺失: ${file}`);
    const code = fs.readFileSync(file, 'utf8');
    const source = await this.loadCode(code, key);
    this.db.prepare('UPDATE sources SET last_error = NULL, updated_at = ? WHERE key = ?').run(Date.now(), key);
    this.errors.delete(key);
    return source;
  }

  private async loadCode(code: string, expectedKey?: string): Promise<VeneraConfigSource> {
    // 先同步加载（执行 + 校验 + 注册），再单独跑 init 以便独立超时与错误处理
    const { loadVeneraConfigBySourceCode } = getRuntime();
    const globals = getGlobals();
    let source: VeneraConfigSource;
    try {
      source = loadVeneraConfigBySourceCode(code, globals, false);
    } catch (e) {
      throw new AppError('SOURCE_ERROR', `源脚本加载失败：${(e as Error).message}`);
    }
    if (expectedKey && source.key !== expectedKey) {
      throw new AppError('VALIDATION', `源 key 不一致：文件中为 ${source.key}，期望 ${expectedKey}`);
    }
    if (typeof source.init === 'function') {
      try {
        await withTimeout(() => Promise.resolve(source.init!.call(source)), this.cfg.sourceTimeoutMs, `${source.key} init`);
      } catch (e) {
        const message = (e as Error).message;
        this.errors.set(source.key, message);
        logger.warn('source', `${source.key} init 失败：${message}`);
      }
    }
    this.loaded.set(source.key, source);
    return source;
  }

  /**
   * 导入源码。返回 SourceInfoDto。
   * @param fileName 仅用于显示与落盘扩展名
   */
  async importCode(code: string, fileName: string, overwrite: boolean): Promise<SourceInfoDto> {
    if (!code || typeof code !== 'string') throw validation('源码为空');
    if (Buffer.byteLength(code, 'utf8') > this.cfg.maxUploadBytes) throw validation('源码超过大小限制');
    if (!/class\s+[A-Za-z0-9_]+\s+extends\s+ComicSource/.test(code)) {
      throw validation('不是有效的 Venera 源：缺少 `class X extends ComicSource`');
    }
    const source = await this.loadCode(code);
    const key = source.key;
    if (!/^[A-Za-z0-9_]+$/.test(key)) throw validation(`源 key 非法：${key}`);
    if (key.toLowerCase() === 'local') throw validation('key `local` 为保留字');

    const existing = this.db.prepare('SELECT * FROM sources WHERE key = ?').get(key) as SourceRow | undefined;
    if (existing && !overwrite) {
      // 新实例已注册到 globals，需要回滚到旧实例
      const previous = this.loaded.get(key);
      const registry = getGlobals().ComicSource.sources as Record<string, VeneraConfigSource>;
      if (previous) {
        registry[key] = previous;
        this.loaded.set(key, previous);
      } else {
        unregisterSource(key);
        this.loaded.delete(key);
      }
      throw new AppError('CONFLICT', `源 ${key} 已存在（使用覆盖导入以更新）`);
    }

    const safeFileName = `${key}.js`;
    const target = path.join(this.cfg.sourcesDir, safeFileName);
    if (fs.existsSync(target)) {
      fs.copyFileSync(target, `${target}.bak`);
    }
    fs.writeFileSync(target, code, 'utf8');

    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO sources(key, name, version, url, file_name, enabled, sort_order, imported_at, updated_at, last_error)
         VALUES (@key, @name, @version, @url, @file_name, 1, @sort_order, @imported_at, @updated_at, NULL)
         ON CONFLICT(key) DO UPDATE SET
           name = excluded.name, version = excluded.version, url = excluded.url,
           file_name = excluded.file_name, updated_at = excluded.updated_at`,
      )
      .run({
        key,
        name: source.name || key,
        version: source.version || '0.0.0',
        url: source.url ?? '',
        file_name: safeFileName,
        sort_order: existing?.sort_order ?? 0,
        imported_at: existing?.imported_at ?? now,
        updated_at: now,
      });

    logger.info('source', `已导入源 ${source.name}(${key}) v${source.version} ← ${fileName}`);
    return this.info(key);
  }

  deleteSource(key: string, purge: boolean): void {
    const row = this.db.prepare('SELECT * FROM sources WHERE key = ?').get(key) as SourceRow | undefined;
    if (!row) throw sourceNotFound(key);
    unregisterSource(key);
    this.loaded.delete(key);
    this.errors.delete(key);
    this.db.prepare('DELETE FROM sources WHERE key = ?').run(key);
    for (const f of [this.fileOf(key), `${this.fileOf(key)}.bak`]) {
      try {
        if (fs.existsSync(f)) fs.unlinkSync(f);
      } catch {
        /* ignore */
      }
    }
    if (purge) this.purgeRuntimeData(key);
  }

  private purgeRuntimeData(key: string): void {
    try {
      const { dbManager } = getRuntime();
      dbManager.update('DELETE FROM venera_source_data WHERE sourceKey = ?', [key]);
      dbManager.update('DELETE FROM venera_source_settings WHERE sourceKey = ?', [key]);
    } catch (e) {
      logger.warn('source', `清理运行时数据失败: ${(e as Error).message}`);
    }
  }

  setEnabled(key: string, enabled: boolean): SourceInfoDto {
    const row = this.db.prepare('SELECT * FROM sources WHERE key = ?').get(key) as SourceRow | undefined;
    if (!row) throw sourceNotFound(key);
    this.db.prepare('UPDATE sources SET enabled = ?, updated_at = ? WHERE key = ?').run(enabled ? 1 : 0, Date.now(), key);
    if (!enabled) {
      unregisterSource(key);
      this.loaded.delete(key);
    }
    return this.info(key);
  }

  async reload(key: string): Promise<SourceInfoDto> {
    await this.loadKey(key);
    return this.info(key);
  }

  list(): SourceInfoDto[] {
    const rows = this.db.prepare('SELECT * FROM sources ORDER BY sort_order, key').all() as SourceRow[];
    return rows.map((row) => this.infoFromRow(row));
  }

  private infoFromRow(row: SourceRow): SourceInfoDto {
    const source = this.loaded.get(row.key);
    return {
      key: row.key,
      name: source?.name ?? row.name,
      version: source?.version ?? row.version,
      url: source?.url ?? row.url,
      enabled: Boolean(row.enabled),
      isLogged: readIsLogged(source),
      lastError: this.errors.get(row.key) ?? row.last_error ?? null,
      capabilities: source ? capabilitiesOf(source) : emptyCapabilities(),
      importedAt: row.imported_at,
    };
  }

  info(key: string): SourceInfoDto {
    const row = this.db.prepare('SELECT * FROM sources WHERE key = ?').get(key) as SourceRow | undefined;
    if (!row) throw sourceNotFound(key);
    return this.infoFromRow(row);
  }

  has(key: string): boolean {
    return this.loaded.has(key);
  }

  /** 取已加载源；未加载则按需加载。 */
  async get(key: string): Promise<VeneraConfigSource> {
    if (key === 'local') throw new AppError('SOURCE_NOT_FOUND', 'local 不是在线源');
    const cached = this.loaded.get(key);
    if (cached) return cached;
    const row = this.db.prepare('SELECT * FROM sources WHERE key = ?').get(key) as SourceRow | undefined;
    if (!row || !row.enabled) throw sourceNotFound(key);
    return this.loadKey(key);
  }

  /** 带超时与来源上下文的源调用。 */
  async call<T>(key: string, label: string, fn: (source: VeneraConfigSource) => Promise<T> | T): Promise<T> {
    const source = await this.get(key);
    return sourceContext.run({ sourceKey: key }, async () => {
      try {
        return await withTimeout(() => Promise.resolve(fn(source)), this.cfg.sourceTimeoutMs, `${key}.${label}`);
      } catch (e) {
        if (e instanceof AppError) throw e;
        const message = (e as Error).message ?? String(e);
        logger.warn('source', `${key}.${label} 失败：${message}`);
        throw sourceError(`源 ${key} 调用 ${label} 失败：${message}`, { phase: label });
      }
    });
  }

  get loadedCount(): number {
    return this.loaded.size;
  }

  get failedCount(): number {
    return this.errors.size;
  }

  /** 供调试：脚本指纹 */
  fingerprint(key: string): string | null {
    const file = this.fileOf(key);
    if (!fs.existsSync(file)) return null;
    return sha256Hex(fs.readFileSync(file)).slice(0, 16);
  }

  registeredKeys(): string[] {
    try {
      return Object.keys(registeredSources());
    } catch {
      return [];
    }
  }
}

function readIsLogged(source: VeneraConfigSource | undefined): boolean {
  if (!source) return false;
  try {
    return Boolean(source.isLogged);
  } catch {
    return false;
  }
}

function emptyCapabilities(): SourceCapabilities {
  return {
    search: false,
    explore: false,
    account: false,
    cookiesLogin: false,
    webviewLogin: false,
    settings: false,
    archive: false,
    favorite: false,
  };
}
