import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../context';
import { AppError, notFound, validation } from '../errors';
import { logger } from '../logger';
import { asString, isInside, pickArray } from '../util';

interface LocalChapterLink {
  localComicId: number;
  chapterKeys: Set<string>;
  hasChapters: boolean;
}

const CONFIGS_INDEX_URL =
  process.env.VENERA_CONFIGS_INDEX ??
  'https://cdn.jsdelivr.net/gh/venera-app/venera-configs@latest/index.json';
const CONFIGS_MIRRORS = [
  'https://gh-proxy.com/https://raw.githubusercontent.com/venera-app/venera-configs/main/index.json',
  'https://raw.githubusercontent.com/venera-app/venera-configs/main/index.json',
];
const CONFIGS_FILE_BASE = [
  'https://cdn.jsdelivr.net/gh/venera-app/venera-configs@latest/',
  'https://gh-proxy.com/https://raw.githubusercontent.com/venera-app/venera-configs/main/',
  'https://raw.githubusercontent.com/venera-app/venera-configs/main/',
];

async function fetchText(urls: string[]): Promise<{ text: string; url: string }> {
  let lastError = 'unknown';
  for (const url of urls) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'venera-web' } });
      if (!res.ok) {
        lastError = `HTTP ${res.status}`;
        continue;
      }
      return { text: await res.text(), url };
    } catch (e) {
      lastError = (e as Error).message;
    }
  }
  throw new AppError('SOURCE_ERROR', `拉取源目录失败：${lastError}`);
}

export function sourceRoutes(ctx: AppContext) {
  return async function register(app: FastifyInstance): Promise<void> {
    const localLink = (sourceKey: string, comicId: string): LocalChapterLink | null => {
      const row = ctx.library.findBySource(sourceKey, comicId);
      if (!row) return null;
      const chapters = ctx.library.getChapters(row.id);
      return {
        localComicId: row.id,
        chapterKeys: new Set(chapters.map((c) => c.chapter_key)),
        hasChapters: Boolean(row.has_chapters),
      };
    };

    app.get('/sources', async () => ({ sources: ctx.registry.list() }));

    app.post('/sources/import', async (req, reply) => {
      const overwrite = String((req.query as Record<string, unknown>).overwrite ?? '') === '1';
      let code: string | null = null;
      let fileName = 'source.js';
      if (req.isMultipart()) {
        const file = await req.file({ limits: { fileSize: ctx.cfg.maxUploadBytes } });
        if (!file) throw validation('缺少文件字段 file');
        fileName = file.filename || fileName;
        const chunks: Buffer[] = [];
        for await (const chunk of file.file) chunks.push(chunk as Buffer);
        code = Buffer.concat(chunks).toString('utf8');
      } else {
        const body = (req.body ?? {}) as Record<string, unknown>;
        code = asString(body.code) ?? null;
        fileName = asString(body.fileName) ?? fileName;
      }
      if (!code) throw validation('缺少源码');
      if (!fileName.toLowerCase().endsWith('.js')) throw validation('只接受 .js 源文件');
      const info = await ctx.registry.importCode(code, fileName, overwrite);
      reply.code(200);
      return { source: info };
    });

    app.post('/sources/import-from-dir', async (req) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const dirInput = asString(body.path) ?? ctx.cfg.veneraAppDataDir;
      if (!dirInput) throw validation('缺少 path');
      const dir = path.resolve(dirInput);
      const allowed = ctx.cfg.importDirs.length
        ? ctx.cfg.importDirs
        : ctx.cfg.veneraAppDataDir
          ? [path.resolve(ctx.cfg.veneraAppDataDir)]
          : [];
      if (!allowed.some((a) => isInside(a, dir))) throw new AppError('PATH_OUTSIDE_ROOT', '目录不在允许的导入白名单内');
      if (!fs.existsSync(dir)) throw notFound(`目录不存在：${dir}`);
      const imported: string[] = [];
      const failed: { file: string; error: string }[] = [];
      for (const entry of fs.readdirSync(dir)) {
        if (!entry.toLowerCase().endsWith('.js')) continue;
        const full = path.join(dir, entry);
        try {
          const code = fs.readFileSync(full, 'utf8');
          const info = await ctx.registry.importCode(code, entry, true);
          imported.push(info.key);
        } catch (e) {
          failed.push({ file: entry, error: (e as Error).message });
        }
      }
      return { imported, failed };
    });

    /* ---------------------- 在线目录（venera-configs） ---------------------- */

    app.get('/sources/catalog', async () => {
      const { text, url } = await fetchText([CONFIGS_INDEX_URL, ...CONFIGS_MIRRORS]);
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        throw new AppError('SOURCE_ERROR', '源目录不是合法 JSON');
      }
      const entries = Array.isArray(parsed) ? parsed : [];
      const installed = new Map(ctx.registry.list().map((s) => [s.key, s]));
      return {
        source: url,
        entries: entries.map((e: Record<string, unknown>) => ({
          name: String(e.name ?? ''),
          key: String(e.key ?? ''),
          version: String(e.version ?? ''),
          fileName: String(e.fileName ?? e.file_name ?? ''),
          description: e.description ? String(e.description) : undefined,
          installed: installed.has(String(e.key ?? '')),
          installedVersion: installed.get(String(e.key ?? ''))?.version ?? null,
        })),
      };
    });

    app.post('/sources/catalog/install', async (req) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const fileName = asString(body.fileName);
      const overwrite = body.overwrite !== false;
      if (!fileName || !/^[A-Za-z0-9_.-]+\.js$/.test(fileName)) throw validation('非法 fileName');
      const urls = CONFIGS_FILE_BASE.map((base) => `${base}${fileName}`);
      const { text } = await fetchText(urls);
      const info = await ctx.registry.importCode(text, fileName, overwrite);
      logger.info('source', `从在线目录安装源 ${info.key}`);
      return { source: info };
    });

    /* ------------------------------ 单源 ------------------------------ */

    app.get('/sources/:key', async (req) => {
      const key = (req.params as { key: string }).key;
      const info = ctx.registry.info(key);
      const detail = {
        ...info,
        account: { registerWebsite: null as string | null, cookieFields: null as string[] | null, hasWebviewLogin: false },
        explorePages: [] as { index: number; title: string; type: string }[],
        searchOptions: [] as unknown[],
        settingsSchema: null as unknown,
      };
      try {
        detail.account = await ctx.sourceApi.accountInfo(key);
      } catch (e) {
        logger.warn('source', `读取账户信息失败 ${key}: ${(e as Error).message}`);
      }
      try {
        detail.explorePages = await ctx.sourceApi.explorePages(key);
      } catch {
        detail.explorePages = [];
      }
      try {
        detail.searchOptions = await ctx.sourceApi.searchOptions(key);
      } catch {
        detail.searchOptions = [];
      }
      try {
        detail.settingsSchema = await ctx.sourceApi.settingsSchema(key);
      } catch {
        detail.settingsSchema = null;
      }
      return detail;
    });

    app.patch('/sources/:key', async (req) => {
      const key = (req.params as { key: string }).key;
      const body = (req.body ?? {}) as Record<string, unknown>;
      if (typeof body.enabled === 'boolean') {
        const info = ctx.registry.setEnabled(key, body.enabled);
        if (body.enabled) {
          try {
            await ctx.registry.get(key);
          } catch (e) {
            logger.warn('source', `启用后加载失败 ${key}: ${(e as Error).message}`);
          }
        }
        return { source: ctx.registry.info(info.key) };
      }
      return { source: ctx.registry.info(key) };
    });

    app.delete('/sources/:key', async (req, reply) => {
      const key = (req.params as { key: string }).key;
      const purge = String((req.query as Record<string, unknown>).purge ?? '') === '1';
      ctx.registry.deleteSource(key, purge);
      return reply.code(204).send();
    });

    app.post('/sources/:key/reload', async (req) => {
      const key = (req.params as { key: string }).key;
      const info = await ctx.registry.reload(key);
      return { source: info };
    });

    /* ------------------------------ 内容 ------------------------------ */

    app.get('/sources/:key/explore', async (req) => {
      const key = (req.params as { key: string }).key;
      const pages = await ctx.sourceApi.explorePages(key);
      return { pages };
    });

    app.get('/sources/:key/explore/:index', async (req) => {
      const key = (req.params as { key: string; index: string }).key;
      const index = Number((req.params as { index: string }).index);
      const query = req.query as Record<string, unknown>;
      const page = query.page === undefined ? 1 : Number(query.page);
      const next = asString(query.next) ?? null;
      if (!Number.isFinite(index) || index < 0) throw validation('index 非法');
      return ctx.sourceApi.loadExplore(key, index, Number.isFinite(page) ? page : 1, next);
    });

    app.get('/sources/:key/search', async (req) => {
      const key = (req.params as { key: string }).key;
      const query = req.query as Record<string, unknown>;
      const keyword = asString(query.q) ?? '';
      const page = Math.max(1, Number(query.page ?? 1) || 1);
      const optionRaw = pickArray(query.option).concat(pickArray(query.options));
      const options = optionRaw.map((v) => v.replace(/^[^:]+:/, ''));
      const next = asString(query.next) ?? null;
      if (!keyword.trim()) throw validation('搜索关键词不能为空');
      return ctx.sourceApi.search(key, keyword, options, page, next);
    });

    app.get('/sources/:key/comic', async (req) => {
      const key = (req.params as { key: string }).key;
      const query = req.query as Record<string, unknown>;
      const comicId = asString(query.comicId);
      if (!comicId) throw validation('缺少 comicId');
      const info = await ctx.sourceApi.loadComic(key, comicId);
      const link = localLink(key, comicId);
      const progressRow = ctx.db
        .prepare('SELECT * FROM reading_progress WHERE source_key = ? AND comic_id = ?')
        .get(key, comicId) as
        | { chapter_id: string | null; chapter_index: number | null; page: number; total_pages: number | null; read_chapters: string; updated_at: number }
        | undefined;
      const readChapters = new Set<string>(progressRow ? (JSON.parse(progressRow.read_chapters) as string[]) : []);
      const libraryRow = ctx.db
        .prepare('SELECT id FROM library_items WHERE source_key = ? AND comic_id = ?')
        .get(key, comicId) as { id: number } | undefined;

      const chapters = info.chapters.map((c) => ({
        ...c,
        downloaded: link ? (link.hasChapters ? link.chapterKeys.has(c.id) : false) : false,
        localComicId: link?.localComicId ?? null,
        localChapterKey: link?.chapterKeys.has(c.id) ? c.id : null,
        read: readChapters.has(c.id),
      }));

      return {
        comic: info.comic,
        chapters,
        inLibrary: Boolean(libraryRow),
        libraryItemId: libraryRow?.id ?? null,
        progress: progressRow
          ? {
              chapterId: progressRow.chapter_id,
              chapterIndex: progressRow.chapter_index,
              page: progressRow.page,
              totalPages: progressRow.total_pages,
              readChapters: [...readChapters],
              updatedAt: progressRow.updated_at,
            }
          : null,
      };
    });

    app.get('/sources/:key/comic/pages', async (req) => {
      const key = (req.params as { key: string }).key;
      const query = req.query as Record<string, unknown>;
      const comicId = asString(query.comicId);
      if (!comicId) throw validation('缺少 comicId');
      const chapterIdRaw = asString(query.chapterId);
      const chapterId = chapterIdRaw && chapterIdRaw !== 'null' ? chapterIdRaw : null;
      const force = String(query.refresh ?? '') === '1';

      // 优先本地已下载
      const link = localLink(key, comicId);
      if (link && chapterId && link.chapterKeys.has(chapterId)) {
        const pageCount = ctx.library.chapterPageCount(link.localComicId, chapterId) ?? 0;
        if (pageCount > 0) {
          return {
            chapterId,
            count: pageCount,
            source: 'local' as const,
            pages: Array.from({ length: pageCount }, (_, index) => ({
              index,
              src: `/api/media/local/${link.localComicId}/page?chapter=${encodeURIComponent(chapterId)}&index=${index}`,
            })),
          };
        }
      }

      const images = await ctx.chapterCache.get(key, comicId, chapterId, force);
      return {
        chapterId,
        count: images.length,
        source: 'remote' as const,
        pages: images.map((_, index) => ({
          index,
          src: `/api/media/page?sourceKey=${encodeURIComponent(key)}&comicId=${encodeURIComponent(comicId)}${
            chapterId ? `&chapterId=${encodeURIComponent(chapterId)}` : ''
          }&index=${index}`,
        })),
      };
    });

    app.get('/sources/:key/comic/thumbnails', async (req) => {
      const key = (req.params as { key: string }).key;
      const query = req.query as Record<string, unknown>;
      const comicId = asString(query.comicId);
      if (!comicId) throw validation('缺少 comicId');
      return ctx.sourceApi.loadThumbnails(key, comicId, asString(query.next) ?? null);
    });

    /* ------------------------------ 账户 ------------------------------ */

    app.post('/sources/:key/account/login', async (req) => {
      const key = (req.params as { key: string }).key;
      const body = (req.body ?? {}) as Record<string, unknown>;
      const account = asString(body.account) ?? '';
      const password = asString(body.password) ?? '';
      if (!account || !password) throw validation('缺少账号或密码');
      await ctx.sourceApi.loginWithPassword(key, account, password);
      return { ok: true, source: ctx.registry.info(key) };
    });

    app.post('/sources/:key/account/cookies', async (req, reply) => {
      const key = (req.params as { key: string }).key;
      const body = (req.body ?? {}) as Record<string, unknown>;
      const values = Array.isArray(body.values) ? body.values.map(String) : [];
      if (!values.length) throw validation('缺少 Cookie 值');
      const ok = await ctx.sourceApi.loginWithCookies(key, values);
      reply.code(ok ? 200 : 400);
      return { ok, source: ctx.registry.info(key) };
    });

    app.post('/sources/:key/account/logout', async (req, reply) => {
      const key = (req.params as { key: string }).key;
      await ctx.sourceApi.logout(key);
      return reply.code(204).send();
    });
  };
}
