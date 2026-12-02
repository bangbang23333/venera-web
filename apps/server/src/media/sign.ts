import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { hmacHex, timingSafeEqualStr } from '../util';

const DEFAULT_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 天

/**
 * 图片代理签名：避免 /api/media/image 变成开放代理。
 * 形如 /api/media/image?u=<base64url>&s=<sourceKey>&x=<expiryMs>&k=<hmac>
 */
export class MediaSigner {
  private readonly secret: string;

  constructor(secretFile: string) {
    fs.mkdirSync(path.dirname(secretFile), { recursive: true });
    if (fs.existsSync(secretFile)) {
      this.secret = fs.readFileSync(secretFile, 'utf8').trim();
    } else {
      this.secret = crypto.randomBytes(32).toString('hex');
      fs.writeFileSync(secretFile, `${this.secret}\n`, { mode: 0o600 });
    }
    if (this.secret.length < 16) throw new Error('secret.key 内容过短，请删除后重启以重新生成');
  }

  private compute(sourceKey: string, encodedUrl: string, expiry: number): string {
    return hmacHex(this.secret, `${sourceKey}\n${encodedUrl}\n${expiry}`).slice(0, 32);
  }

  /** 生成根相对（`/api/...`）签名地址。 */
  signImage(rawUrl: string, sourceKey: string, ttlMs = DEFAULT_TTL_MS): string {
    if (!rawUrl) return '';
    // data: 与 svg data-url 直接透传
    if (rawUrl.startsWith('data:')) return rawUrl;
    const encoded = Buffer.from(rawUrl, 'utf8').toString('base64url');
    const expiry = Date.now() + ttlMs;
    const k = this.compute(sourceKey, encoded, expiry);
    const params = new URLSearchParams({ u: encoded, s: sourceKey, x: String(expiry), k });
    return `/api/media/image?${params.toString()}`;
  }

  verify(sourceKey: string, encodedUrl: string, expiryRaw: string, signature: string): { ok: boolean; url?: string } {
    const expiry = Number(expiryRaw);
    if (!Number.isFinite(expiry)) return { ok: false };
    if (expiry < Date.now()) return { ok: false };
    const expected = this.compute(sourceKey, encodedUrl, expiry);
    if (!timingSafeEqualStr(expected, signature)) return { ok: false };
    try {
      return { ok: true, url: Buffer.from(encodedUrl, 'base64url').toString('utf8') };
    } catch {
      return { ok: false };
    }
  }
}
