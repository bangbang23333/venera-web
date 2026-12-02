import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../context';
import { validation } from '../errors';
import type { TaskRow } from '../download/manager';
import { asString } from '../util';

export function downloadRoutes(ctx: AppContext) {
  return async function register(app: FastifyInstance): Promise<void> {
    const toTask = (row: TaskRow) => ({
      id: row.id,
      sourceKey: row.source_key,
      comicId: row.comic_id,
      title: row.comic_title,
      cover: row.cover_url ? ctx.signer.signImage(row.cover_url, row.source_key) : null,
      rootId: row.root_id,
      status: row.status,
      chaptersTotal: row.chapters_total,
      chaptersDone: row.chapters_done,
      pagesTotal: row.pages_total,
      pagesDone: row.pages_done,
      speedBytesPerSec: ctx.downloads.speedOf(row.id),
      error: row.error,
      targetPath: row.target_rel_path,
      createdAt: row.created_at,
      startedAt: row.started_at,
      finishedAt: row.finished_at,
      updatedAt: row.updated_at,
    });

    app.get('/downloads', async () => ({ tasks: ctx.downloads.list().map(toTask) }));

    app.post('/downloads', async (req, reply) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const sourceKey = asString(body.sourceKey);
      const comicId = asString(body.comicId);
      if (!sourceKey || !comicId) throw validation('缺少 sourceKey 或 comicId');
      const chapters = Array.isArray(body.chapters) ? body.chapters.map(String) : null;
      const task = await ctx.downloads.enqueue({
        sourceKey,
        comicId,
        chapters,
        rootId: asString(body.rootId) ?? null,
      });
      reply.code(201);
      return { task: toTask(task) };
    });

    app.get('/downloads/:id', async (req) => {
      const id = Number((req.params as { id: string }).id);
      const task = ctx.downloads.row(id);
      const chapters = ctx.downloads.chapterRows(id).map((c) => ({
        chapterId: c.chapter_id,
        title: c.chapter_title,
        index: c.sort_index,
        status: c.status,
        pagesTotal: c.pages_total,
        pagesDone: c.pages_done,
        error: c.error,
      }));
      return { ...toTask(task), chapters };
    });

    app.post('/downloads/:id/pause', async (req) => {
      const id = Number((req.params as { id: string }).id);
      return { task: toTask(await ctx.downloads.pause(id)) };
    });

    app.post('/downloads/:id/resume', async (req) => {
      const id = Number((req.params as { id: string }).id);
      return { task: toTask(await ctx.downloads.resume(id)) };
    });

    app.post('/downloads/:id/retry', async (req) => {
      const id = Number((req.params as { id: string }).id);
      return { task: toTask(await ctx.downloads.retry(id)) };
    });

    app.post('/downloads/:id/cancel', async (req) => {
      const id = Number((req.params as { id: string }).id);
      return { task: toTask(await ctx.downloads.cancel(id)) };
    });

    app.post('/downloads/:id/move-to-front', async (req) => {
      const id = Number((req.params as { id: string }).id);
      return { task: toTask(ctx.downloads.moveToFront(id)) };
    });

    app.delete('/downloads/:id', async (req, reply) => {
      const id = Number((req.params as { id: string }).id);
      const query = req.query as Record<string, unknown>;
      ctx.downloads.delete(id, String(query.deleteFiles ?? '') === '1');
      return reply.code(204).send();
    });
  };
}
