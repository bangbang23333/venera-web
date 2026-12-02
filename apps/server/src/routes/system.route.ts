import fs from 'node:fs';
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../context';
import { logger } from '../logger';
import { asString } from '../util';

export function systemRoutes(ctx: AppContext) {
  return async function register(app: FastifyInstance): Promise<void> {
    app.get('/system/info', async () => {
      const local = ctx.library.stats();
      const libraryItems = (ctx.db.prepare('SELECT COUNT(*) AS c FROM library_items').get() as { c: number }).c;
      const progress = (ctx.db.prepare('SELECT COUNT(*) AS c FROM reading_progress').get() as { c: number }).c;
      let disk: { free: number; total: number } | null = null;
      try {
        const root = ctx.library.listRoots(false)[0];
        if (root) {
          const stat = fs.statfsSync(root.path);
          disk = { free: stat.bavail * stat.bsize, total: stat.blocks * stat.bsize };
        }
      } catch {
        disk = null;
      }
      return {
        version: ctx.version,
        node: process.version,
        startedAt: ctx.startedAt,
        basePath: ctx.cfg.basePath,
        dataDir: ctx.cfg.dataDir,
        webDir: ctx.cfg.webDir,
        runtime: { sourcesLoaded: ctx.registry.loadedCount, sourcesFailed: ctx.registry.failedCount },
        roots: ctx.library.listRoots(true),
        cache: {
          thumbsBytes: ctx.thumbCache.bytes(),
          imagesBytes: ctx.imageCache.bytes(),
          otherBytes: 0,
        },
        library: {
          comics: local.comics,
          chapters: local.chapters,
          libraryItems,
          progress,
        },
        disk,
      };
    });

    app.get('/settings', async () => ctx.settings.get());

    app.patch('/settings', async (req) => {
      const updated = ctx.settings.patch(req.body);
      logger.info('settings', '设置已更新');
      return updated;
    });

    app.get('/system/logs', async (req) => {
      const query = req.query as Record<string, unknown>;
      const source = asString(query.source);
      const limit = Math.min(500, Math.max(1, Number(query.limit ?? 200) || 200));
      return { lines: logger.list(source, limit) };
    });

    app.post('/system/cache/clear', async (req) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const scope = asString(body.scope) ?? 'all';
      let freed = 0;
      if (scope === 'thumbs' || scope === 'all') freed += ctx.thumbCache.clear();
      if (scope === 'images' || scope === 'all') freed += ctx.imageCache.clear();
      ctx.chapterCache.clear();
      logger.info('system', `清理缓存 scope=${scope} freed=${freed}`);
      return { freedBytes: freed };
    });

    app.get('/system/config', async () => ({
      basePath: ctx.cfg.basePath,
      dataDir: ctx.cfg.dataDir,
      webDir: ctx.cfg.webDir,
      libraryRoots: ctx.library.listRoots(true),
      veneraAppDataDir: ctx.cfg.veneraAppDataDir,
      importDirs: ctx.cfg.importDirs,
      downloadConcurrency: ctx.cfg.downloadConcurrency,
      sourceTimeoutMs: ctx.cfg.sourceTimeoutMs,
      version: ctx.version,
    }));

    app.get('/system/sources-status', async () => ({
      loaded: ctx.registry.registeredKeys(),
      failed: [...ctx.registry.errors.entries()].map(([key, error]) => ({ key, error })),
    }));
  };
}
