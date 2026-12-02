import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AppContext } from '../context';
import { SESSION_COOKIE } from '../auth';

/** 判断请求是否应使用 Secure Cookie（auto 模式看 X-Forwarded-Proto）。 */
export function isSecureRequest(ctx: AppContext, req: FastifyRequest): boolean {
  if (ctx.cfg.cookieSecure === true) return true;
  if (ctx.cfg.cookieSecure === false) return false;
  const proto = (req.headers['x-forwarded-proto'] as string | undefined)?.split(',')[0]?.trim();
  if (proto) return proto === 'https';
  return req.protocol === 'https';
}

export function setSessionCookie(
  reply: FastifyReply,
  ctx: AppContext,
  token: string,
  secure: boolean,
  maxAgeSeconds: number,
): void {
  reply.setCookie(SESSION_COOKIE, token, {
    path: ctx.cfg.cookiePath,
    httpOnly: true,
    sameSite: 'lax',
    secure,
    maxAge: maxAgeSeconds,
  });
}

export function clientIp(req: FastifyRequest): string {
  const forwarded = (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0]?.trim();
  return forwarded || req.ip || 'unknown';
}
