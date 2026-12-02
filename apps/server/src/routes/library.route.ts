import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../context';
import { AppError, notFound, validation } from '../errors';
import { asString, parsePaging } from '../util';

interface LibraryRow {
  id: number;
  source_key: string;
  comic_id: string;
  title: string;
  subtitle: string;
  cover: string;
  description: string;
  tags: string;
  category_id: number | null;
  sort_order: number;
  added_at: number;
  last_read_at: number | null;
}

export function libraryRoutes(ctx: AppContext) {
  return async function register(app: FastifyInstance): Promise<void> {
    const progressOf = (sourceKey: string, comicId: string) => {
      const row = ctx.db
        .prepare('SELECT chapter_id, page, total_pages FROM reading_progress WHERE source_key = ? AND comic_id = ?')
        .get(sourceKey, comicId) as { chapter_id: string | null; page: number; total_pages: number | null } | undefined;
      if (!row) return null;
      return { chapterId: row.chapter_id, page: row.page, totalPages: row.total_pages };
    };

    const toItem = (row: LibraryRow) => ({
      id: row.id,
      sourceKey: row.source_key,
      comicId: row.comic_id,
      title: row.title,
      subtitle: row.subtitle,
      cover: row.cover,
      tags: JSON.parse(row.tags || '[]') as string[],
      categoryId: row.category_id,
      sortOrder: row.sort_order,
      addedAt: row.added_at,
      lastReadAt: row.last_read_at,
      progress: progressOf(row.source_key, row.comic_id),
    });

    /* ------------------------------ 书架 ------------------------------ */

    app.get('/library', async (req) => {
      const query = req.query as Record<string, unknown>;
      const { page, pageSize } = parsePaging(query);
      const where: string[] = [];
      const params: unknown[] = [];
      const categoryId = asString(query.categoryId);
      if (categoryId === 'none') where.push('category_id IS NULL');
      else if (categoryId) {
        where.push('category_id = ?');
        params.push(Number(categoryId));
      }
      const tag = asString(query.tag);
      if (tag) {
        where.push('tags LIKE ?');
        params.push(`%${tag}%`);
      }
      if (query.q) {
        where.push('(title LIKE ? OR subtitle LIKE ?)');
        params.push(`%${query.q}%`, `%${query.q}%`);
      }
      const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const total = (ctx.db.prepare(`SELECT COUNT(*) AS c FROM library_items ${whereSql}`).get(...params) as { c: number }).c;

      let orderSql = 'ORDER BY added_at DESC';
      switch (asString(query.sort)) {
        case 'added_asc':
          orderSql = 'ORDER BY added_at ASC';
          break;
        case 'title':
          orderSql = 'ORDER BY title COLLATE NOCASE ASC';
          break;
        case 'last_read':
          orderSql = 'ORDER BY COALESCE(last_read_at, 0) DESC';
          break;
        case 'manual':
          orderSql = 'ORDER BY sort_order ASC, id ASC';
          break;
        default:
          break;
      }
      const rows = ctx.db
        .prepare(`SELECT * FROM library_items ${whereSql} ${orderSql} LIMIT ? OFFSET ?`)
        .all(...params, pageSize, (page - 1) * pageSize) as LibraryRow[];
      return { items: rows.map(toItem), page, pageSize, total };
    });

    app.post('/library', async (req, reply) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const sourceKey = asString(body.sourceKey);
      const comicId = asString(body.comicId);
      if (!sourceKey || !comicId) throw validation('缺少 sourceKey 或 comicId');

      const existing = ctx.db
        .prepare('SELECT * FROM library_items WHERE source_key = ? AND comic_id = ?')
        .get(sourceKey, comicId) as LibraryRow | undefined;
      if (existing) return { item: toItem(existing) };

      let title = asString(body.title) ?? '';
      let subtitle = asString(body.subtitle) ?? '';
      let cover = asString(body.cover) ?? '';
      let description = '';
      let tags: string[] = Array.isArray(body.tags) ? body.tags.map(String) : [];

      if (sourceKey === 'local') {
        const local = ctx.library.getComicRow(Number(comicId));
        title = local.title;
        subtitle = local.subtitle;
        cover = local.cover_rel ? `/api/media/local/${local.id}/cover?v=${local.mtime}` : '';
        tags = JSON.parse(local.tags || '[]') as string[];
      } else if (!title) {
        try {
          const info = await ctx.sourceApi.loadComic(sourceKey, comicId);
          title = info.comic.title;
          subtitle = info.comic.subtitle ?? '';
          cover = info.comic.cover;
          description = info.comic.description ?? '';
          tags = Object.values(info.comic.tags ?? {}).flat().slice(0, 20);
        } catch {
          title = comicId;
        }
      }

      const now = Date.now();
      const info = ctx.db
        .prepare(
          `INSERT INTO library_items(source_key, comic_id, title, subtitle, cover, description, tags, category_id, sort_order, added_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
        )
        .run(
          sourceKey,
          comicId,
          title || comicId,
          subtitle,
          cover,
          description,
          JSON.stringify(tags),
          body.categoryId === null || body.categoryId === undefined ? null : Number(body.categoryId),
          now,
        );
      const row = ctx.db.prepare('SELECT * FROM library_items WHERE id = ?').get(Number(info.lastInsertRowid)) as LibraryRow;
      ctx.hub.broadcast('library.changed', { reason: 'add' });
      reply.code(201);
      return { item: toItem(row) };
    });

    app.patch('/library/:id', async (req) => {
      const id = Number((req.params as { id: string }).id);
      const body = (req.body ?? {}) as Record<string, unknown>;
      const row = ctx.db.prepare('SELECT * FROM library_items WHERE id = ?').get(id) as LibraryRow | undefined;
      if (!row) throw notFound('书架条目不存在');
      const fields: string[] = [];
      const values: unknown[] = [];
      if ('categoryId' in body) {
        fields.push('category_id = ?');
        values.push(body.categoryId === null ? null : Number(body.categoryId));
      }
      if ('title' in body) {
        fields.push('title = ?');
        values.push(String(body.title ?? row.title));
      }
      if ('subtitle' in body) {
        fields.push('subtitle = ?');
        values.push(String(body.subtitle ?? ''));
      }
      if ('cover' in body) {
        fields.push('cover = ?');
        values.push(String(body.cover ?? ''));
      }
      if ('tags' in body && Array.isArray(body.tags)) {
        fields.push('tags = ?');
        values.push(JSON.stringify(body.tags.map(String)));
      }
      if ('sortOrder' in body) {
        fields.push('sort_order = ?');
        values.push(Number(body.sortOrder) || 0);
      }
      if (fields.length) {
        values.push(id);
        ctx.db.prepare(`UPDATE library_items SET ${fields.join(', ')} WHERE id = ?`).run(...values);
      }
      ctx.hub.broadcast('library.changed', { reason: 'add' });
      const updated = ctx.db.prepare('SELECT * FROM library_items WHERE id = ?').get(id) as LibraryRow;
      return { item: toItem(updated) };
    });

    app.delete('/library/:id', async (req, reply) => {
      const id = Number((req.params as { id: string }).id);
      ctx.db.prepare('DELETE FROM library_items WHERE id = ?').run(id);
      ctx.hub.broadcast('library.changed', { reason: 'remove' });
      return reply.code(204).send();
    });

    app.post('/library/reorder', async (req) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const ids = Array.isArray(body.ids) ? body.ids.map(Number) : [];
      if (!ids.length) throw validation('缺少 ids');
      const stmt = ctx.db.prepare('UPDATE library_items SET sort_order = ? WHERE id = ?');
      const tx = ctx.db.transaction(() => {
        ids.forEach((id, index) => stmt.run(index, id));
      });
      tx();
      return { ok: true };
    });

    /* ------------------------------ 分类 ------------------------------ */

    app.get('/categories', async () => {
      const rows = ctx.db
        .prepare(
          `SELECT c.*, (SELECT COUNT(*) FROM library_items li WHERE li.category_id = c.id) AS count
           FROM categories c ORDER BY c.sort_order, c.id`,
        )
        .all() as { id: number; name: string; sort_order: number; count: number }[];
      return { categories: rows.map((r) => ({ id: r.id, name: r.name, sortOrder: r.sort_order, count: r.count })) };
    });

    app.post('/categories', async (req, reply) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const name = (asString(body.name) ?? '').trim();
      if (!name) throw validation('分类名不能为空');
      try {
        const info = ctx.db
          .prepare('INSERT INTO categories(name, sort_order, created_at) VALUES (?, ?, ?)')
          .run(name, Number(body.sortOrder) || 0, Date.now());
        reply.code(201);
        return { category: { id: Number(info.lastInsertRowid), name, sortOrder: Number(body.sortOrder) || 0, count: 0 } };
      } catch {
        throw new AppError('CONFLICT', '分类名已存在');
      }
    });

    app.patch('/categories/:id', async (req) => {
      const id = Number((req.params as { id: string }).id);
      const body = (req.body ?? {}) as Record<string, unknown>;
      const row = ctx.db.prepare('SELECT * FROM categories WHERE id = ?').get(id) as
        | { id: number; name: string; sort_order: number }
        | undefined;
      if (!row) throw notFound('分类不存在');
      ctx.db
        .prepare('UPDATE categories SET name = ?, sort_order = ? WHERE id = ?')
        .run(asString(body.name) ?? row.name, body.sortOrder === undefined ? row.sort_order : Number(body.sortOrder), id);
      const updated = ctx.db.prepare('SELECT * FROM categories WHERE id = ?').get(id) as {
        id: number;
        name: string;
        sort_order: number;
      };
      return { category: { id: updated.id, name: updated.name, sortOrder: updated.sort_order, count: 0 } };
    });

    app.delete('/categories/:id', async (req, reply) => {
      const id = Number((req.params as { id: string }).id);
      const query = req.query as Record<string, unknown>;
      const mode = asString(query.mode) ?? 'detach';
      if (mode === 'withItems') {
        ctx.db.prepare('DELETE FROM library_items WHERE category_id = ?').run(id);
      }
      ctx.db.prepare('DELETE FROM categories WHERE id = ?').run(id);
      return reply.code(204).send();
    });

    /* ------------------------------ 进度 ------------------------------ */

    app.get('/progress', async (req) => {
      const query = req.query as Record<string, unknown>;
      const sourceKey = asString(query.sourceKey);
      const comicId = asString(query.comicId);
      if (!sourceKey || !comicId) throw validation('缺少 sourceKey 或 comicId');
      const row = ctx.db
        .prepare('SELECT * FROM reading_progress WHERE source_key = ? AND comic_id = ?')
        .get(sourceKey, comicId) as
        | {
            chapter_id: string | null;
            chapter_index: number | null;
            page: number;
            total_pages: number | null;
            read_chapters: string;
            updated_at: number;
          }
        | undefined;
      if (!row) return { progress: null };
      return {
        progress: {
          chapterId: row.chapter_id,
          chapterIndex: row.chapter_index,
          page: row.page,
          totalPages: row.total_pages,
          readChapters: JSON.parse(row.read_chapters || '[]') as string[],
          updatedAt: row.updated_at,
        },
      };
    });

    app.put('/progress', async (req) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const sourceKey = asString(body.sourceKey);
      const comicId = asString(body.comicId);
      if (!sourceKey || !comicId) throw validation('缺少 sourceKey 或 comicId');
      const now = Date.now();
      const existing = ctx.db
        .prepare('SELECT * FROM reading_progress WHERE source_key = ? AND comic_id = ?')
        .get(sourceKey, comicId) as
        | {
            chapter_id: string | null;
            chapter_index: number | null;
            page: number;
            total_pages: number | null;
            read_chapters: string;
            updated_at: number;
            title: string;
            subtitle: string;
            cover: string;
          }
        | undefined;

      const readChapters = new Set<string>(existing ? (JSON.parse(existing.read_chapters) as string[]) : []);
      const chapterId = body.chapterId === undefined || body.chapterId === null ? null : String(body.chapterId);
      if (body.markChapterRead && chapterId) readChapters.add(chapterId);
      if (Array.isArray(body.readChapters)) for (const c of body.readChapters) readChapters.add(String(c));

      const title = asString(body.title) ?? existing?.title ?? comicId;
      const subtitle = asString(body.subtitle) ?? existing?.subtitle ?? '';
      const cover = asString(body.cover) ?? existing?.cover ?? '';
      const page = Math.max(1, Number(body.page ?? existing?.page ?? 1) || 1);
      const totalPages = body.totalPages === undefined ? (existing?.total_pages ?? null) : Number(body.totalPages) || null;
      const chapterIndex = body.chapterIndex === undefined ? (existing?.chapter_index ?? null) : Number(body.chapterIndex);

      ctx.db
        .prepare(
          `INSERT INTO reading_progress(source_key, comic_id, title, subtitle, cover, chapter_id, chapter_index, page, total_pages, read_chapters, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(source_key, comic_id) DO UPDATE SET
             title = excluded.title, subtitle = excluded.subtitle, cover = excluded.cover,
             chapter_id = excluded.chapter_id, chapter_index = excluded.chapter_index,
             page = excluded.page, total_pages = excluded.total_pages,
             read_chapters = excluded.read_chapters, updated_at = excluded.updated_at`,
        )
        .run(
          sourceKey,
          comicId,
          title,
          subtitle,
          cover,
          chapterId,
          chapterIndex,
          page,
          totalPages,
          JSON.stringify([...readChapters]),
          now,
        );

      // 书架 last_read_at 同步
      if (sourceKey !== 'local') {
        ctx.db
          .prepare('UPDATE library_items SET last_read_at = ? WHERE source_key = ? AND comic_id = ?')
          .run(now, sourceKey, comicId);
      }
      return {
        progress: {
          chapterId,
          chapterIndex,
          page,
          totalPages,
          readChapters: [...readChapters],
          updatedAt: now,
        },
      };
    });

    app.get('/history', async (req) => {
      const query = req.query as Record<string, unknown>;
      const limit = Math.min(200, Math.max(1, Number(query.limit ?? 30) || 30));
      const cursor = asString(query.cursor);
      const params: unknown[] = [];
      let where = '';
      if (cursor) {
        where = 'WHERE updated_at < ?';
        params.push(Number(cursor));
      }
      const rows = ctx.db
        .prepare(`SELECT * FROM reading_progress ${where} ORDER BY updated_at DESC LIMIT ?`)
        .all(...params, limit) as {
        source_key: string;
        comic_id: string;
        title: string;
        subtitle: string;
        cover: string;
        chapter_id: string | null;
        chapter_index: number | null;
        page: number;
        total_pages: number | null;
        updated_at: number;
      }[];
      const items = rows.map((r) => ({
        sourceKey: r.source_key,
        comicId: r.comic_id,
        title: r.title,
        subtitle: r.subtitle,
        cover: r.cover,
        chapterId: r.chapter_id,
        chapterIndex: r.chapter_index,
        page: r.page,
        totalPages: r.total_pages,
        updatedAt: r.updated_at,
      }));
      return { items, nextCursor: items.length === limit ? items[items.length - 1]!.updatedAt : null };
    });

    app.delete('/history', async (req, reply) => {
      const query = req.query as Record<string, unknown>;
      const sourceKey = asString(query.sourceKey);
      const comicId = asString(query.comicId);
      if (!sourceKey || !comicId) throw validation('缺少 sourceKey 或 comicId');
      ctx.db.prepare('DELETE FROM reading_progress WHERE source_key = ? AND comic_id = ?').run(sourceKey, comicId);
      return reply.code(204).send();
    });

    app.delete('/history/all', async (_req, reply) => {
      ctx.db.prepare('DELETE FROM reading_progress').run();
      return reply.code(204).send();
    });
  };
}
