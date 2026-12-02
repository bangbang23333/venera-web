import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../context';
import { AppError, notFound, validation } from '../errors';
import { detectImageType } from '../util';

function etagFor(buf: Buffer): string {
  return `"${buf.length.toString(16)}-${buf.subarray(0, 2048).reduce((h, b) => (h * 31 + b) >>> 0, 7).toString(16)}"`;
}

export function mediaRoutes(ctx: AppContext) {
  return async function register(app: FastifyInstance): Promise<void> {
    /** 远程图片代理（签名 URL） */
    app.get('/media/image', async (req, reply) => {
      const query = req.query as Record<string, unknown>;
      const encoded = String(query.u ?? '');
      const sourceKey = String(query.s ?? '');
      const expiry = String(query.x ?? '');
      const signature = String(query.k ?? '');
      if (!encoded || !sourceKey || !expiry || !signature) throw validation('缺少签名参数');
      const verified = ctx.signer.verify(sourceKey, encoded, expiry, signature);
      if (!verified.ok || !verified.url) throw new AppError('UNAUTHORIZED', '签名无效或已过期');
      const width = Math.max(0, Math.min(1280, Number(query.w ?? 480) || 480));
      const referer = verified.url;
      const result = await ctx.media.proxyImage(verified.url, sourceKey, width, referer);
      const etag = etagFor(result.bytes);
      if (req.headers['if-none-match'] === etag) {
        return reply.code(304).send();
      }
      reply.header('ETag', etag);
      reply.header('Cache-Control', 'private, max-age=604800');
      reply.type(result.mime);
      return reply.send(result.bytes);
    });

    /** 在线章节页 */
    app.get('/media/page', async (req, reply) => {
      const query = req.query as Record<string, unknown>;
      const sourceKey = String(query.sourceKey ?? '');
      const comicId = String(query.comicId ?? '');
      const chapterIdRaw = query.chapterId === undefined ? '' : String(query.chapterId);
      const chapterId = chapterIdRaw && chapterIdRaw !== 'null' ? chapterIdRaw : null;
      const index = Number(query.index ?? 0);
      if (!sourceKey || !comicId) throw validation('缺少 sourceKey / comicId');
      if (!Number.isFinite(index) || index < 0) throw validation('index 非法');

      const images = await ctx.chapterCache.get(sourceKey, comicId, chapterId);
      const url = images[index];
      if (!url) throw notFound('页不存在');
      const fetched = await ctx.media.fetchImageBytes({
        sourceKey,
        url,
        comicId,
        chapterId,
        referer: url,
      });
      const etag = etagFor(fetched.bytes);
      if (req.headers['if-none-match'] === etag) return reply.code(304).send();
      reply.header('ETag', etag);
      reply.header('Cache-Control', 'private, max-age=86400');
      reply.type(fetched.mime);
      return reply.send(fetched.bytes);
    });

    /** 本地封面 */
    app.get('/media/local/:id/cover', async (req, reply) => {
      const id = Number((req.params as { id: string }).id);
      if (!Number.isFinite(id)) throw validation('id 非法');
      const location = await ctx.library.locateCover(id);
      if (!location) throw notFound('封面不存在');
      const bytes = await ctx.library.readPageBytes(location);
      const detected = detectImageType(bytes);
      const etag = etagFor(bytes);
      if (req.headers['if-none-match'] === etag) return reply.code(304).send();
      reply.header('ETag', etag);
      reply.header('Cache-Control', 'private, max-age=86400');
      reply.type(detected.mime);
      return reply.send(bytes);
    });

    /** 本地页 */
    app.get('/media/local/:id/page', async (req, reply) => {
      const id = Number((req.params as { id: string }).id);
      if (!Number.isFinite(id)) throw validation('id 非法');
      const query = req.query as Record<string, unknown>;
      const chapterKey = query.chapter === undefined ? null : String(query.chapter);
      const index = Number(query.index ?? 0);
      if (!Number.isFinite(index) || index < 0) throw validation('index 非法');
      const location = await ctx.library.locatePage(id, chapterKey, index);
      const bytes = await ctx.library.readPageBytes(location);
      const detected = detectImageType(bytes);
      const etag = etagFor(bytes);
      if (req.headers['if-none-match'] === etag) return reply.code(304).send();
      reply.header('ETag', etag);
      reply.header('Cache-Control', 'private, max-age=86400');
      reply.type(detected.mime);
      return reply.send(bytes);
    });
  };
}
