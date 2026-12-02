import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../context';
import { notFound, validation } from '../errors';

export function eventRoutes(ctx: AppContext) {
  return async function register(app: FastifyInstance): Promise<void> {
    app.get('/events', async (req, reply) => {
      reply.hijack();
      const res = reply.raw;
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.write('retry: 3000\n\n');
      ctx.hub.addClient(res);
      const lastId = Number(req.headers['last-event-id'] ?? 0);
      if (Number.isFinite(lastId) && lastId > 0) ctx.hub.replay(res, lastId);
      const heartbeat = setInterval(() => {
        try {
          res.write(': ping\n\n');
        } catch {
          clearInterval(heartbeat);
        }
      }, 20000);
      res.on('close', () => clearInterval(heartbeat));
    });

    /** 源 UI 应答（验证码/输入/选择框） */
    app.post('/source-ui/:requestId', async (req, reply) => {
      const requestId = (req.params as { requestId: string }).requestId;
      const body = (req.body ?? {}) as Record<string, unknown>;
      const payload: { value?: string; action?: number; canceled?: boolean } = {};
      if (typeof body.value === 'string') payload.value = body.value;
      if (typeof body.action === 'number') payload.action = body.action;
      if (body.canceled === true) payload.canceled = true;
      if (!Object.keys(payload).length) throw validation('需要 value / action / canceled 之一');
      const ok = ctx.uiBridge.respond(requestId, payload);
      if (!ok) throw notFound('该 UI 请求不存在或已超时');
      return reply.code(204).send();
    });
  };
}
