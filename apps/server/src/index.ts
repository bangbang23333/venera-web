import fs from 'node:fs';
import path from 'node:path';
import { buildApp } from './app';
import { LoginRateLimiter, resolvePasswordHash, SessionStore } from './auth';
import { ensureDirs, loadConfig } from './config';
import type { AppContext } from './context';
import { openDatabase } from './db';
import { DownloadManager } from './download/manager';
import { EventHub } from './events';
import { LocalLibrary } from './local/scanner';
import { logger } from './logger';
import { FileCache } from './media/cache';
import { MediaService } from './media/image';
import { ChapterPageCache } from './media/pages';
import { MediaSigner } from './media/sign';
import { SettingsStore } from './settings';
import { configureOutboundNetwork } from './net';
import { loadEnvFile } from './env-file';
import { SourceApi } from './sources/api';
import { SourceRegistry } from './sources/registry';
import { SourceUiBridge } from './sources/ui-bridge';

function readVersion(repoRoot: string): string {
  for (const file of [path.join(repoRoot, 'apps', 'server', 'package.json'), path.join(repoRoot, 'package.json')]) {
    try {
      const pkg = JSON.parse(fs.readFileSync(file, 'utf8')) as { version?: string };
      if (pkg.version) return pkg.version;
    } catch {
      /* ignore */
    }
  }
  return '0.1.0';
}

/**
 * 源脚本会在 init 里发起“浮动”请求，失败时可能产生未处理的 rejection。
 * 单进程服务不能因此退出，这里统一吞掉并记录。
 */
function installProcessGuards(): void {
  process.on('unhandledRejection', (reason) => {
    const message = reason instanceof Error ? `${reason.name}: ${reason.message}` : String(reason);
    logger.error('process', `未处理的 Promise 拒绝：${message}`);
  });
  process.on('uncaughtException', (err) => {
    logger.error('process', `未捕获异常：${err?.stack ?? String(err)}`);
  });
}

async function main(): Promise<void> {
  const envFile = loadEnvFile();
  const cfg = loadConfig();
  ensureDirs(cfg);
  logger.setMinLevel(cfg.logLevel as 'info' | 'warning' | 'error');
  if (envFile) logger.info('boot', `已加载环境变量文件：${envFile}`);
  installProcessGuards();
  configureOutboundNetwork();

  const version = readVersion(cfg.repoRoot);
  logger.info('boot', `venera-web v${version} 启动中（Node ${process.version}，${process.platform}）`);
  logger.info('boot', `base=${cfg.basePath} data=${cfg.dataDir} web=${cfg.webDir ?? '未构建'}`);

  const db = openDatabase(cfg.dbFile);
  const hub = new EventHub();
  const sessions = new SessionStore(db, cfg.sessionTtlMs);
  const limiter = new LoginRateLimiter();
  const uiBridge = new SourceUiBridge(hub);
  const signer = new MediaSigner(cfg.secretFile);
  const registry = new SourceRegistry(db, cfg, uiBridge);
  const sourceApi = new SourceApi(registry, signer);
  const chapterCache = new ChapterPageCache(sourceApi);
  const imageCache = new FileCache(path.join(cfg.cacheDir, 'images'), cfg.imageCacheMb * 1024 * 1024);
  const thumbCache = new FileCache(path.join(cfg.cacheDir, 'thumbs'), Math.round(cfg.imageCacheMb * 1024 * 1024 * 0.5));
  const media = new MediaService(cfg, sourceApi, imageCache, thumbCache);
  const library = new LocalLibrary(db, cfg, hub);
  library.syncRootsFromConfig();
  const settings = new SettingsStore(db, cfg.basePath);
  settings.get();
  const downloads = new DownloadManager(db, cfg, sourceApi, chapterCache, media, library, hub);
  const password = resolvePasswordHash(cfg);

  const ctx: AppContext = {
    cfg,
    db,
    hub,
    startedAt: Date.now(),
    version,
    sessions,
    limiter,
    uiBridge,
    registry,
    sourceApi,
    chapterCache,
    media,
    signer,
    imageCache,
    thumbCache,
    library,
    downloads,
    settings,
    passwordHash: password.hash,
  };

  await registry.loadAll();
  logger.info('source', `已加载源 ${registry.loadedCount} 个，失败 ${registry.failedCount} 个`);

  downloads.init();
  sessions.cleanup();

  const app = await buildApp(ctx);
  await app.listen({ host: cfg.host, port: cfg.port });
  logger.info('boot', `监听 http://${cfg.host}:${cfg.port}${cfg.basePath}`);

  const timers = [
    setInterval(() => sessions.cleanup(), 60 * 60 * 1000),
    setInterval(() => hub.pingAll(), 20000),
    setInterval(() => {
      try {
        db.pragma('wal_checkpoint(TRUNCATE)');
      } catch {
        /* ignore */
      }
    }, 60 * 60 * 1000),
  ];

  if (cfg.scanOnStart) {
    setTimeout(() => {
      try {
        const roots = library.listRoots(false).filter((r) => r.enabled);
        for (const root of roots) {
          logger.info('scan', `启动后台扫描 ${root.id} (${root.path})`);
          library.startScan(root.id, false);
        }
      } catch (e) {
        logger.warn('scan', `启动扫描失败：${(e as Error).message}`);
      }
    }, 3000);
  }

  const shutdown = async (signal: string): Promise<void> => {
    logger.info('boot', `收到 ${signal}，正在退出…`);
    for (const t of timers) clearInterval(t);
    downloads.stop();
    uiBridge.cancelAll();
    hub.closeAll();
    await app.close().catch(() => undefined);
    try {
      db.close();
    } catch {
      /* ignore */
    }
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  logger.error('boot', `启动失败：${(err as Error).stack ?? (err as Error).message}`);
  process.exit(1);
});
