import type { FastifyInstance } from 'fastify';
import { AppError } from '../errors';
import { SESSION_COOKIE, verifyPassword } from '../auth';
import type { AppContext } from '../context';
import { logger } from '../logger';
import { asString } from '../util';
import { sleep } from '../util';
import { isSecureRequest, setSessionCookie } from './helpers';

export function authRoutes(ctx: AppContext) {
  return async function register(app: FastifyInstance): Promise<void> {
    app.post('/auth/login', async (req, reply) => {
      const ip = req.ip || 'unknown';
      const blocked = ctx.limiter.remainingBlockMs(ip);
      if (blocked > 0) {
        reply.header('Retry-After', String(Math.ceil(blocked / 1000)));
        throw new AppError('RATE_LIMITED', '登录失败次数过多，请稍后再试');
      }
      const body = (req.body ?? {}) as Record<string, unknown>;
      const password = asString(body.password) ?? '';
      if (!password) throw new AppError('INVALID_CREDENTIALS', '密码错误');
      const ok = verifyPassword(password, ctx.passwordHash);
      if (!ok) {
        ctx.limiter.recordFailure(ip);
        await sleep(300);
        logger.warn('auth', `登录失败 ip=${ip}`);
        throw new AppError('INVALID_CREDENTIALS', '密码错误');
      }
      ctx.limiter.reset(ip);
      const remember = body.remember !== false;
      const ttl = remember ? ctx.cfg.sessionTtlMs : 24 * 60 * 60 * 1000;
      const session = ctx.sessions.create(ip, req.headers['user-agent'] ?? null);
      setSessionCookie(reply, ctx, session.token, isSecureRequest(ctx, req), Math.floor(ttl / 1000));
      logger.info('auth', `登录成功 ip=${ip}`);
      return { ok: true, expiresAt: remember ? session.expiresAt : Date.now() + ttl };
    });

    app.post('/auth/logout', async (req, reply) => {
      ctx.sessions.destroy(req.cookies[SESSION_COOKIE]);
      reply.clearCookie(SESSION_COOKIE, { path: ctx.cfg.cookiePath });
      return reply.code(204).send();
    });

    app.post('/auth/logout-all', async (req, reply) => {
      ctx.sessions.destroyAll();
      reply.clearCookie(SESSION_COOKIE, { path: ctx.cfg.cookiePath });
      return reply.code(204).send();
    });

    app.get('/auth/session', async (req) => {
      const row = ctx.sessions.get(req.cookies[SESSION_COOKIE]);
      if (!row) return { authenticated: false, basePath: ctx.cfg.basePath };
      const expiresAt = ctx.sessions.touch(row);
      return { authenticated: true, expiresAt, basePath: ctx.cfg.basePath };
    });

    app.get('/auth/csrf-check', async () => ({ ok: true }));
  };
}
