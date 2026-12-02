import crypto from 'node:crypto';
import fs from 'node:fs';
import type { DB } from './db';
import type { AppConfig } from './config';
import { logger } from './logger';
import { sha256Hex, timingSafeEqualStr } from './util';

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LEN = 32;

export const SESSION_COOKIE = 'vw_session';

export function hashPassword(password: string, params = { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P }): string {
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(password, salt, KEY_LEN, {
    N: params.N,
    r: params.r,
    p: params.p,
    maxmem: 256 * 1024 * 1024,
  });
  return `scrypt$${params.N}$${params.r}$${params.p}$${salt.toString('base64')}$${derived.toString('base64')}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  try {
    const parts = stored.split('$');
    if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
    const N = Number(parts[1]);
    const r = Number(parts[2]);
    const p = Number(parts[3]);
    const salt = Buffer.from(parts[4], 'base64');
    const expected = Buffer.from(parts[5], 'base64');
    const derived = crypto.scryptSync(password, salt, expected.length, {
      N,
      r,
      p,
      maxmem: 256 * 1024 * 1024,
    });
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

/**
 * 解析启动密码：优先 AUTH_PASSWORD_HASH(_FILE)；其次 AUTH_PASSWORD（开发便利）；
 * 都没有则生成随机密码写入 DATA_DIR/initial-password.txt。
 */
export function resolvePasswordHash(cfg: AppConfig): { hash: string; generated: boolean } {
  let stored: string | null = null;
  if (cfg.authPasswordHashFile) {
    try {
      stored = fs.readFileSync(cfg.authPasswordHashFile, 'utf8').trim();
    } catch (e) {
      logger.error('auth', `读取 AUTH_PASSWORD_HASH_FILE 失败: ${(e as Error).message}`);
    }
  }
  if (!stored && cfg.authPasswordHash) stored = cfg.authPasswordHash.trim();

  if (stored && stored.startsWith('scrypt$')) return { hash: stored, generated: false };
  if (stored) {
    // 允许直接给明文（等价于 AUTH_PASSWORD）
    logger.warn('auth', 'AUTH_PASSWORD_HASH 不是 scrypt 格式，按明文处理');
    return { hash: hashPassword(stored), generated: false };
  }

  if (cfg.authPasswordPlain) return { hash: hashPassword(cfg.authPasswordPlain), generated: false };

  const random = crypto.randomBytes(9).toString('base64url');
  const file = `${cfg.dataDir}/initial-password.txt`;
  fs.mkdirSync(cfg.dataDir, { recursive: true });
  fs.writeFileSync(file, `${random}\n`, { encoding: 'utf8' });
  logger.warn('auth', `未配置密码，已生成随机密码并写入 ${file}`);
  return { hash: hashPassword(random), generated: true };
}

/* ------------------------------- 会话 ------------------------------- */

export interface SessionRow {
  token_hash: string;
  created_at: number;
  last_used_at: number;
  expires_at: number;
  ip: string | null;
  user_agent: string | null;
}

export class SessionStore {
  constructor(
    private readonly db: DB,
    private readonly ttlMs: number,
  ) {}

  create(ip: string | null, userAgent: string | null): { token: string; expiresAt: number } {
    const token = crypto.randomBytes(32).toString('base64url');
    const now = Date.now();
    const expiresAt = now + this.ttlMs;
    this.db
      .prepare(
        'INSERT INTO sessions(token_hash, created_at, last_used_at, expires_at, ip, user_agent) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(sha256Hex(token), now, now, expiresAt, ip, userAgent);
    return { token, expiresAt };
  }

  get(token: string | undefined): SessionRow | null {
    if (!token) return null;
    const hash = sha256Hex(token);
    const row = this.db.prepare('SELECT * FROM sessions WHERE token_hash = ?').get(hash) as SessionRow | undefined;
    if (!row) return null;
    if (row.expires_at <= Date.now()) {
      this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hash);
      return null;
    }
    return row;
  }

  /** 滑动续期：剩余不足 7 天时刷新。 */
  touch(row: SessionRow): number {
    const remain = row.expires_at - Date.now();
    if (remain > 7 * 24 * 60 * 60 * 1000) return row.expires_at;
    const expiresAt = Date.now() + this.ttlMs;
    this.db
      .prepare('UPDATE sessions SET last_used_at = ?, expires_at = ? WHERE token_hash = ?')
      .run(Date.now(), expiresAt, row.token_hash);
    return expiresAt;
  }

  destroy(token: string | undefined): void {
    if (!token) return;
    this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256Hex(token));
  }

  destroyAll(): void {
    this.db.prepare('DELETE FROM sessions').run();
  }

  cleanup(): void {
    const res = this.db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Date.now());
    if (res.changes > 0) logger.info('auth', `清理过期会话 ${res.changes} 条`);
  }
}

/* ----------------------------- 登录限流 ----------------------------- */

interface Bucket {
  failures: number;
  firstFailureAt: number;
  blockedUntil: number;
}

export class LoginRateLimiter {
  private buckets = new Map<string, Bucket>();

  constructor(
    private readonly maxFailures = 5,
    private readonly windowMs = 15 * 60 * 1000,
  ) {}

  remainingBlockMs(ip: string): number {
    const b = this.buckets.get(ip);
    if (!b) return 0;
    const now = Date.now();
    if (b.blockedUntil > now) return b.blockedUntil - now;
    if (now - b.firstFailureAt > this.windowMs) this.buckets.delete(ip);
    return 0;
  }

  recordFailure(ip: string): void {
    const now = Date.now();
    const b = this.buckets.get(ip);
    if (!b || now - b.firstFailureAt > this.windowMs) {
      this.buckets.set(ip, { failures: 1, firstFailureAt: now, blockedUntil: 0 });
      return;
    }
    b.failures += 1;
    if (b.failures >= this.maxFailures) {
      b.blockedUntil = now + this.windowMs;
    }
  }

  reset(ip: string): void {
    this.buckets.delete(ip);
  }
}

export function constantTimeEquals(a: string, b: string): boolean {
  return timingSafeEqualStr(a, b);
}
