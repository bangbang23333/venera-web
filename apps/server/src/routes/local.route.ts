import fs from 'node:fs';
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../context';
import { validation } from '../errors';
import { asString, parsePaging } from '../util';
import type { LocalChapterRow, LocalComicRow } from '../local/scanner';

export function localRoutes(ctx: AppContext) {
  return async function register(app: FastifyInstance): Promise<void> {
    const progressFor = (comicId: number) => {
      const row = ctx.db
        .prepare('SELECT chapter_id, page, total_pages FROM reading_progress WHERE source_key = ? AND comic_id = ?')
        .get('local', String(comicId)) as { chapter_id: string | null; page: number; total_pages: number | null } | undefined;
      if (!row) return null;
      return { chapterId: row.chapter_id, page: row.page, totalPages: row.total_pages };
    };

    const toCard = (row: LocalComicRow) => {
      const chapters = ctx.library.getChapters(row.id);
      return {
        id: row.id,
        rootId: row.root_id,
        title: row.title,
        subtitle: row.subtitle,
        tags: JSON.parse(row.tags || '[]') as string[],
        cover: row.cover_rel ? `/api/media/local/${row.id}/cover?v=${row.mtime}` : '',
        hasChapters: Boolean(row.has_chapters),
        chapterCount: row.has_chapters ? chapters.length : 0,
        pageCount: row.page_count,
        kind: row.kind,
        archiveFormat: row.archive_format,
        sizeBytes: row.size_bytes,
        mtime: row.mtime,
        sourceKey: row.source_key,
        comicId: row.comic_id,
        missing: Boolean(row.missing),
        progress: progressFor(row.id),
      };
    };

    const toChapter = (row: LocalChapterRow) => ({
      key: row.chapter_key,
      title: row.title || row.chapter_key,
      index: row.sort_index,
      pageCount: row.page_count,
    });

    /* ------------------------------ 根目录 ------------------------------ */

    app.get('/local/roots', async () => ({ roots: ctx.library.listRoots(true) }));

    app.post('/local/roots', async (req, reply) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const dir = asString(body.path);
      if (!dir) throw validation('缺少 path');
      const root = ctx.library.addRoot({
        id: asString(body.id),
        label: asString(body.label),
        path: dir,
        writable: body.writable !== false,
      });
      reply.code(201);
      return { root: { id: root.id, label: root.label, path: root.path, writable: Boolean(root.writable) } };
    });

    app.patch('/local/roots/:id', async (req) => {
      const id = (req.params as { id: string }).id;
      const body = (req.body ?? {}) as Record<string, unknown>;
      const root = ctx.library.updateRoot(id, {
        label: asString(body.label),
        writable: typeof body.writable === 'boolean' ? body.writable : undefined,
        enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
      });
      return { root: { id: root.id, label: root.label, path: root.path, writable: Boolean(root.writable) } };
    });

    app.delete('/local/roots/:id', async (req, reply) => {
      const id = (req.params as { id: string }).id;
      ctx.library.removeRoot(id);
      return reply.code(204).send();
    });

    /* ------------------------------- 扫描 ------------------------------- */

    app.post('/local/scan', async (req, reply) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const rootId = asString(body.rootId) ?? ctx.library.defaultWritableRoot().id;
      const full = body.full === true;
      const job = ctx.library.startScan(rootId, full);
      reply.code(202);
      return { jobId: job.jobId };
    });

    app.get('/local/scan/:jobId', async (req) => {
      const jobId = (req.params as { jobId: string }).jobId;
      return ctx.library.getJob(jobId);
    });

    /* ------------------------------ 漫画 ------------------------------ */

    app.get('/local/comics', async (req) => {
      const query = req.query as Record<string, unknown>;
      const { page, pageSize } = parsePaging(query);
      const { rows, total } = ctx.library.listComics({
        sort: asString(query.sort) ?? 'title',
        q: asString(query.q),
        rootId: asString(query.rootId),
        page,
        pageSize,
      });
      return { items: rows.map(toCard), page, pageSize, total };
    });

    app.get('/local/comics/:id', async (req) => {
      const id = Number((req.params as { id: string }).id);
      const row = ctx.library.getComicRow(id);
      const chapters = ctx.library.getChapters(id);
      return { ...toCard(row), chapters: chapters.map(toChapter) };
    });

    app.get('/local/comics/:id/pages', async (req) => {
      const id = Number((req.params as { id: string }).id);
      const query = req.query as Record<string, unknown>;
      const row = ctx.library.getComicRow(id);
      let chapterKey: string | null = asString(query.chapter) ?? null;
      if (row.has_chapters) {
        const chapters = ctx.library.getChapters(id);
        if (!chapterKey || !chapters.some((c) => c.chapter_key === chapterKey)) {
          chapterKey = chapters[0]?.chapter_key ?? null;
        }
        if (!chapterKey) throw validation('该漫画没有可用章节');
      } else {
        chapterKey = null;
      }
      const pages = await ctx.library.pagesOf(id, chapterKey);
      return {
        chapterId: chapterKey,
        count: pages.length,
        source: 'local' as const,
        pages: pages.map((p) => ({
          index: p.index,
          src: `/api/media/local/${id}/page${
            chapterKey ? `?chapter=${encodeURIComponent(chapterKey)}&index=${p.index}` : `?index=${p.index}`
          }`,
        })),
      };
    });

    app.post('/local/comics/:id/refresh', async (req) => {
      const id = Number((req.params as { id: string }).id);
      const row = await ctx.library.rescanComicAsync(id);
      return toCard(row);
    });

    app.delete('/local/comics/:id', async (req, reply) => {
      const id = Number((req.params as { id: string }).id);
      const query = req.query as Record<string, unknown>;
      const row = ctx.library.getComicRow(id);
      const deleteFiles = String(query.deleteFiles ?? '') === '1';
      if (deleteFiles) {
        const confirm = req.headers['x-confirm-delete'];
        if (confirm !== row.title) throw validation('删除文件需要 X-Confirm-Delete 头与标题一致');
        const root = ctx.library.getRoot(row.root_id);
        const { resolveInside } = await import('../util');
        const target = resolveInside(root.path, row.rel_path);
        fs.rmSync(target, { recursive: true, force: true });
      }
      ctx.db.prepare('DELETE FROM local_comics WHERE id = ?').run(id);
      return reply.code(204).send();
    });
  };
}
