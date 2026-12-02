import dns from 'node:dns/promises';
import net from 'node:net';
import sharp from 'sharp';
import type { ImageLoadingConfigShape, NetworkResponse } from 'venera-runtime';
import type { AppConfig } from '../config';
import { AppError, sourceError } from '../errors';
import { logger } from '../logger';
import { detectImageType, sha256Hex, sleep, toArrayBuffer } from '../util';
import type { FileCache } from './cache';
import { getRuntime } from '../sources/runtime';
import type { SourceApi } from '../sources/api';

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

function isPrivateAddress(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    const [a, b] = parts as [number, number, number, number];
    if (a === 10) return true;
    if (a === 127) return true;
    if (a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::') return true;
    if (lower.startsWith('fe80') || lower.startsWith('fc') || lower.startsWith('fd')) return true;
    if (lower.startsWith('::ffff:')) return isPrivateAddress(lower.slice(7));
    return false;
  }
  return false;
}

export class MediaService {
  constructor(
    private readonly cfg: AppConfig,
    private readonly sourceApi: SourceApi,
    private readonly imageCache: FileCache,
    private readonly thumbCache: FileCache,
  ) {}

  /** SSRF 防护：只允许 http/https，默认拒绝私网地址。 */
  private async assertPublicUrl(url: string): Promise<URL> {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new AppError('VALIDATION', `非法 URL：${url}`);
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new AppError('VALIDATION', `不支持的协议：${parsed.protocol}`);
    }
    if (this.cfg.allowPrivateFetch) return parsed;
    const host = parsed.hostname;
    if (net.isIP(host)) {
      if (isPrivateAddress(host)) throw new AppError('VALIDATION', '禁止访问内网地址');
      return parsed;
    }
    try {
      const records = await dns.lookup(host, { all: true });
      for (const r of records) {
        if (isPrivateAddress(r.address)) throw new AppError('VALIDATION', `域名解析到内网地址：${host}`);
      }
    } catch (e) {
      if (e instanceof AppError) throw e;
      // DNS 失败交给 fetch 报错
    }
    return parsed;
  }

  /** 通过 venera-runtime 的 Network 取字节（复用 Cookie / UA）。 */
  private async networkFetch(
    url: string,
    headers: Record<string, string>,
    method = 'GET',
    data?: unknown,
  ): Promise<{ status: number; bytes: Buffer; headers: Record<string, string> }> {
    const { Network } = getRuntime();
    const res: NetworkResponse<ArrayBuffer> = await Network.fetchBytes(method, url, headers, data);
    return {
      status: res.status,
      bytes: Buffer.from(res.body ?? new ArrayBuffer(0)),
      headers: res.headers ?? {},
    };
  }

  /**
   * 按源配置抓取一张图（含 onImageLoad / onResponse / modifyImage / 重试）。
   */
  async fetchImageBytes(options: {
    sourceKey: string;
    url: string;
    comicId?: string;
    chapterId?: string | null;
    thumbnail?: boolean;
    referer?: string;
  }): Promise<{ bytes: Buffer; mime: string; fromCache: boolean }> {
    const { sourceKey, url, comicId = '', chapterId = null, thumbnail = false } = options;
    const cache = thumbnail ? this.thumbCache : this.imageCache;
    const cacheKey = `img|${sourceKey}|${url}`;
    if (!thumbnail) {
      const cached = cache.get(cacheKey);
      if (cached) return { bytes: cached, mime: detectImageType(cached).mime, fromCache: true };
    }

    await this.assertPublicUrl(url);

    let config: ImageLoadingConfigShape = { url };
    try {
      config = thumbnail
        ? ((await this.sourceApi.thumbnailConfig(sourceKey, url)) as ImageLoadingConfigShape)
        : ((await this.sourceApi.imageConfig(sourceKey, url, comicId, chapterId)) as ImageLoadingConfigShape);
    } catch (e) {
      logger.warn('media', `取图配置失败(${sourceKey})：${(e as Error).message}`);
      config = { url };
    }

    let attempt = 0;
    let lastError: Error | null = null;
    while (attempt < 3) {
      attempt += 1;
      try {
        const finalUrl = config.url ? this.resolveUrl(config.url, url) : url;
        await this.assertPublicUrl(finalUrl);
        const headers: Record<string, string> = {
          'User-Agent': DEFAULT_UA,
          ...(options.referer ? { Referer: options.referer } : {}),
          ...(config.headers ?? {}),
        };
        if (!Object.keys(headers).some((h) => h.toLowerCase() === 'user-agent')) headers['User-Agent'] = DEFAULT_UA;
        const method = (config.method ?? 'GET').toUpperCase();
        const res = await this.networkFetch(finalUrl, headers, method, config.data);
        if (res.status >= 400 || res.bytes.length === 0) {
          throw new Error(`HTTP ${res.status}`);
        }
        let bytes = res.bytes;
        if (typeof config.onResponse === 'function') {
          try {
            bytes = Buffer.from(config.onResponse(toArrayBuffer(bytes)));
          } catch (e) {
            logger.warn('media', `onResponse 处理失败：${(e as Error).message}`);
          }
        }
        if (config.modifyImage) {
          try {
            const { modifyImage } = getRuntime();
            const modified = await modifyImage(toArrayBuffer(bytes), config.modifyImage);
            bytes = Buffer.from(modified);
          } catch (e) {
            logger.warn('media', `modifyImage 失败：${(e as Error).message}`);
          }
        }
        const detected = detectImageType(bytes);
        if (!thumbnail) cache.set(cacheKey, bytes);
        return { bytes, mime: detected.mime, fromCache: false };
      } catch (e) {
        lastError = e as Error;
        if (config.onLoadFailed) {
          try {
            config = { ...config, ...(config.onLoadFailed() ?? {}) };
          } catch {
            /* ignore */
          }
        }
        await sleep(200 * attempt);
      }
    }
    throw sourceError(`取图失败：${lastError?.message ?? 'unknown'}`, { url });
  }

  private resolveUrl(candidate: string, original: string): string {
    try {
      return new URL(candidate, original).toString();
    } catch {
      return candidate;
    }
  }

  /** 生成缩略图（WebP）；失败时回退原图。 */
  async thumbnail(bytes: Buffer, width: number): Promise<{ bytes: Buffer; mime: string }> {
    try {
      const out = await sharp(bytes, { animated: false, failOn: 'none' })
        .rotate()
        .resize({ width: Math.max(16, Math.min(1280, width)), withoutEnlargement: true })
        .webp({ quality: 78 })
        .toBuffer();
      return { bytes: out, mime: 'image/webp' };
    } catch (e) {
      logger.warn('media', `缩略图生成失败，回退原图：${(e as Error).message}`);
      return { bytes, mime: detectImageType(bytes).mime };
    }
  }

  /** 远程图片代理（封面/缩略图）。 */
  async proxyImage(rawUrl: string, sourceKey: string, width: number, referer?: string) {
    const thumbKey = `thumb|${sourceKey}|${rawUrl}|${width}`;
    const cached = this.thumbCache.get(thumbKey);
    if (cached) return { bytes: cached, mime: 'image/webp', etag: sha256Hex(thumbKey).slice(0, 16) };

    const original = await this.fetchImageBytes({ sourceKey, url: rawUrl, thumbnail: true, referer });
    const thumb = width > 0 ? await this.thumbnail(original.bytes, width) : original;
    if (width > 0) this.thumbCache.set(thumbKey, thumb.bytes);
    return { bytes: thumb.bytes, mime: thumb.mime, etag: sha256Hex(thumbKey).slice(0, 16) };
  }
}
