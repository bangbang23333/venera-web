import fs from 'node:fs';
import path from 'node:path';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import type { AppContext } from './context';
import { AppError, errorBody, toAppError } from './errors';
import { logger } from './logger';
import { SESSION_COOKIE } from './auth';
import { authRoutes } from './routes/auth.route';
import { downloadRoutes } from './routes/downloads.route';
import { eventRoutes } from './routes/events.route';
import { libraryRoutes } from './routes/library.route';
import { localRoutes } from './routes/local.route';
import { mediaRoutes } from './routes/media.route';
import { sourceRoutes } from './routes/sources.route';
import { systemRoutes } from './routes/system.route';

const PUBLIC_API = new Set(['/auth/login', '/auth/session', '/auth/logout']);

function wantsHtml(req: FastifyRequest): boolean {
  return (req.headers.accept ?? '').includes('text/html');
}

function looksLikeAsset(pathname: string): boolean {
  return /\.(?:js|mjs|css|map|png|jpe?g|gif|webp|svg|ico|avif|woff2?|ttf|webmanifest|json|txt|xml)$/i.test(pathname);
}

function checkOrigin(req: FastifyRequest): void {
  const origin = req.headers.origin;
  const referer = req.headers.referer;
  const host = req.headers.host;
  if (!host) return;
  const allowed = (value: string | undefined): boolean => {
    if (!value) return false;
    try {
      return new URL(value).host === host;
    } catch {
      return false;
    }
  };
  if (origin && !allowed(origin)) throw new AppError('CSRF', '来源校验失败');
  if (!origin && referer && !allowed(referer)) throw new AppError('CSRF', '来源校验失败');
}

export async function buildApp(ctx: AppContext): Promise<FastifyInstance> {
  const app = Fastify({
    logger: false,
    trustProxy: ctx.cfg.trustProxy,
    bodyLimit: 64 * 1024 * 1024,
  });

  await app.register(cookie);
  await app.register(multipart, {
    limits: { fileSize: ctx.cfg.maxUploadBytes, files: 1 },
  });

  /* ---------------- 错误与 404 处理（必须在注册路由之前） ---------------- */

  app.setErrorHandler((err, req, reply) => {
    const appError = toAppError(err);
    if (appError.code === 'INTERNAL') {
      logger.error('http', `${req.method} ${req.raw.url} -> ${appError.message}`);
    } else if (appError.status >= 500) {
      logger.warn('http', `${req.method} ${req.raw.url} -> ${appError.code}: ${appError.message}`);
    }
    if (appError.headers) {
      for (const [k, v] of Object.entries(appError.headers)) reply.header(k, v);
    }
    reply.code(appError.status);
    return reply.send(errorBody(appError.code, appError.message, appError.details));
  });

  app.setNotFoundHandler((req, reply) => {
    const raw = req.raw.url ?? '/';
    const pathname = raw.split('?')[0] ?? '/';
    const base = ctx.cfg.basePath;
    if (req.method === 'GET' && (pathname === base || pathname.startsWith(base)) && wantsHtml(req) && ctx.cfg.webDir) {
      const indexPath = path.join(ctx.cfg.webDir, 'index.html');
      if (fs.existsSync(indexPath)) {
        reply.header('Cache-Control', 'no-cache');
        reply.type('text/html; charset=utf-8');
        return reply.send(fs.createReadStream(indexPath));
      }
    }
    reply.code(404);
    return reply.send(errorBody('NOT_FOUND', `未找到：${pathname}`));
  });

  /* --------------------------- 认证 / CSRF --------------------------- */

  app.addHook('onRequest', async (req, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'same-origin');
    reply.header('X-Frame-Options', 'DENY');

    const url = req.raw.url ?? '/';
    const qIndex = url.indexOf('?');
    let pathname = qIndex >= 0 ? url.slice(0, qIndex) : url;
    try {
      pathname = decodeURIComponent(pathname);
    } catch {
      /* 保留原样 */
    }
    const base = ctx.cfg.baseNoSlash;
    let isApi = false;
    let apiPath = pathname;
    if (pathname === '/api' || pathname.startsWith('/api/')) {
      isApi = true;
      apiPath = pathname.slice('/api'.length) || '/';
    } else if (base && (pathname === `${base}/api` || pathname.startsWith(`${base}/api/`))) {
      isApi = true;
      apiPath = pathname.slice(base.length + '/api'.length) || '/';
    }

    if (isApi) {
      if (PUBLIC_API.has(apiPath) || apiPath.startsWith('/auth/')) return;
      const session = ctx.sessions.get(req.cookies[SESSION_COOKIE]);
      if (!session) throw new AppError('UNAUTHORIZED', 'Login required');
      ctx.sessions.touch(session);
      if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) checkOrigin(req);
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') return;
    if (!wantsHtml(req)) return;
    if (looksLikeAsset(pathname) || pathname.endsWith('/sw.js')) return;
    // 登录页本身不拦（否则会无限重定向）
    const loginPath = `${ctx.cfg.basePath}login`;
    if (pathname === loginPath || pathname === loginPath.replace(/\/$/, '')) return;
    const session = ctx.sessions.get(req.cookies[SESSION_COOKIE]);
    if (session) {
      ctx.sessions.touch(session);
      return;
    }
    const next = encodeURIComponent(pathname + (qIndex >= 0 ? url.slice(qIndex) : ''));
    return reply.redirect(`${ctx.cfg.basePath}login?next=${next}`, 302);
  });

  /* ------------------------------- 路由 ------------------------------- */

  const routes = [authRoutes, systemRoutes, sourceRoutes, mediaRoutes, localRoutes, libraryRoutes, downloadRoutes, eventRoutes];
  const prefixes = ['/api'];
  if (ctx.cfg.baseNoSlash) prefixes.push(`${ctx.cfg.baseNoSlash}/api`);
  for (const prefix of prefixes) {
    for (const factory of routes) {
      await app.register(factory(ctx), { prefix });
    }
  }

  app.get('/healthz', async (_req, reply) => {
    try {
      ctx.db.prepare('SELECT 1 AS ok').get();
      return { ok: true, uptime: Math.round(process.uptime()), version: ctx.version };
    } catch (e) {
      reply.code(503);
      return { ok: false, error: (e as Error).message };
    }
  });

  /* ------------------------------ 静态资源 ------------------------------ */

  if (ctx.cfg.webDir) {
    const webDir = ctx.cfg.webDir;
    const basePathFile = path.join(webDir, 'base-path.txt');
    if (fs.existsSync(basePathFile)) {
      const builtBase = fs.readFileSync(basePathFile, 'utf8').trim();
      if (builtBase !== ctx.cfg.basePath) {
        throw new Error(
          `前端构建 base(${builtBase}) 与服务端 PUBLIC_BASE_PATH(${ctx.cfg.basePath}) 不一致，请用一致的 VITE_BASE_PATH 重新构建`,
        );
      }
    } else {
      logger.warn('app', `前端产物缺少 base-path.txt（${basePathFile}），跳过 base 自检`);
    }

    await app.register(fastifyStatic, {
      root: webDir,
      prefix: ctx.cfg.basePath,
      index: ['index.html'],
      cacheControl: false,
      setHeaders: (res, filePath) => {
        if (filePath.includes(`${path.sep}assets${path.sep}`)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        } else {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    });
    logger.info('app', `静态资源：${ctx.cfg.basePath} ← ${webDir}`);
  } else {
    logger.warn('app', '未找到前端构建产物（apps/web/dist），仅提供 API');
  }

  if (ctx.cfg.baseNoSlash) {
    app.get(ctx.cfg.baseNoSlash, async (_req, reply) => reply.redirect(ctx.cfg.basePath, 301));
    app.get('/', async (_req, reply) => reply.redirect(ctx.cfg.basePath, 302));
  }

  return app;
}
