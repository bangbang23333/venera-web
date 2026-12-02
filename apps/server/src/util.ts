import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/* ----------------------------- 路径安全 ----------------------------- */

/** 把 root + 相对路径 解析成绝对路径，并保证不逃出 root。 */
export function resolveInside(root: string, relative: string): string {
  const rootAbs = path.resolve(root);
  const target = path.resolve(rootAbs, relative);
  if (target !== rootAbs && !target.startsWith(rootAbs + path.sep)) {
    throw new Error('PATH_OUTSIDE_ROOT');
  }
  return target;
}

export function isInside(root: string, target: string): boolean {
  const rootAbs = path.resolve(root);
  const abs = path.resolve(target);
  return abs === rootAbs || abs.startsWith(rootAbs + path.sep);
}

/** 校验已存在的路径（含符号链接解析），确保真实路径也在 root 内。 */
export function assertRealInside(root: string, target: string): string {
  const abs = resolveInside(root, path.relative(path.resolve(root), path.resolve(target)));
  let real: string;
  try {
    real = fs.realpathSync.native(abs);
  } catch {
    real = abs;
  }
  let realRoot: string;
  try {
    realRoot = fs.realpathSync.native(path.resolve(root));
  } catch {
    realRoot = path.resolve(root);
  }
  if (!isInside(realRoot, real)) throw new Error('PATH_OUTSIDE_ROOT');
  return abs;
}

export function isHiddenName(name: string): boolean {
  return name.startsWith('.') || name === 'Thumbs.db' || name === 'desktop.ini';
}

/* ------------------------- Venera 命名兼容 ------------------------- */

/**
 * 与 Venera `sanitizeFileName` 一致：
 * 去掉结尾的点 → 非法字符 [<>:"/\|?*] 换成空格 → trim → 截断到 maxLength。
 */
export function sanitizeFileName(fileName: string, maxLength = 80): string {
  let name = fileName;
  while (name.endsWith('.')) name = name.slice(0, -1);
  name = name.replace(/[<>:"/\\|?*]/g, ' ').trim();
  if (!name) throw new Error('VALIDATION');
  if (maxLength > 0 && name.length > maxLength) name = name.slice(0, maxLength);
  return name;
}

/** 与 Venera `LocalManager.getChapterDirectoryName` 一致：保留长度，非法字符换 `_`。 */
export function getChapterDirectoryName(name: string): string {
  return name.replace(/[/\\:*?"<>|]/g, '_');
}

/** 与 Venera `findValidDirectoryName` 一致：已存在且非空则追加 (1)(2)… */
export function findValidDirectoryName(parentDir: string, desired: string, reserved: Set<string> = new Set()): string {
  let name = sanitizeFileName(desired);
  const isTaken = (candidate: string): boolean => {
    if (reserved.has(candidate.toLowerCase())) return true;
    const full = path.join(parentDir, candidate);
    try {
      const st = fs.statSync(full);
      if (!st.isDirectory()) return true;
      return fs.readdirSync(full).length > 0;
    } catch {
      return false;
    }
  };
  let i = 1;
  while (isTaken(name)) {
    name = sanitizeFileName(`${desired}(${i})`);
    i += 1;
    if (i > 500) break;
  }
  return name;
}

/* ----------------------------- 自然排序 ----------------------------- */

const collator = new Intl.Collator('zh-Hans-CN', { numeric: true, sensitivity: 'base' });

export function compareNatural(a: string, b: string): number {
  return collator.compare(a, b);
}

/** 页序：先按文件名 `.` 前的整数升序，其次自然序（与 Venera getImages 语义一致）。 */
export function comparePageFiles(a: string, b: string): number {
  const na = parseLeadingNumber(a);
  const nb = parseLeadingNumber(b);
  if (na !== null && nb !== null && na !== nb) return na - nb;
  if (na !== null && nb === null) return -1;
  if (na === null && nb !== null) return 1;
  return compareNatural(a, b);
}

function parseLeadingNumber(name: string): number | null {
  const stem = name.includes('.') ? name.slice(0, name.indexOf('.')) : name;
  if (!/^\d+$/.test(stem)) return null;
  return Number(stem);
}

/* ------------------------------- 杂项 ------------------------------- */

export function sha256Hex(input: crypto.BinaryLike | string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function hmacHex(secret: string, data: string): string {
  return crypto.createHmac('sha256', secret).update(data).digest('hex');
}

export function shortHash(input: string): string {
  return sha256Hex(input).slice(0, 32);
}

export function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function newId(prefix = ''): string {
  return `${prefix}${crypto.randomUUID()}`;
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 给任意 Promise 加超时；超时抛 SOURCE_ERROR。 */
export async function withTimeout<T>(p: Promise<T> | (() => Promise<T>), ms: number, label: string): Promise<T> {
  const promise = typeof p === 'function' ? p() : p;
  if (!Number.isFinite(ms) || ms <= 0) return promise;
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(Object.assign(new Error(`${label} 超时（${ms}ms）`), { code: 'SOURCE_ERROR' })), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function toArrayBuffer(buf: Buffer): ArrayBuffer {
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
}

/** 图片魔数探测，返回 (mime, 扩展名)。 */
export function detectImageType(buf: Buffer): { mime: string; ext: string } {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { mime: 'image/jpeg', ext: 'jpg' };
  if (buf.length >= 8 && buf.toString('ascii', 1, 4) === 'PNG') return { mime: 'image/png', ext: 'png' };
  if (buf.length >= 6 && buf.toString('ascii', 0, 3) === 'GIF') return { mime: 'image/gif', ext: 'gif' };
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP')
    return { mime: 'image/webp', ext: 'webp' };
  if (buf.length >= 2 && buf[0] === 0x42 && buf[1] === 0x4d) return { mime: 'image/bmp', ext: 'bmp' };
  if (buf.length >= 4 && (buf.toString('ascii', 0, 4) === 'II*\0' || buf.toString('ascii', 0, 4) === 'MM\0*'))
    return { mime: 'image/tiff', ext: 'tiff' };
  const head = buf.toString('utf8', 0, Math.min(buf.length, 200)).trim().toLowerCase();
  if (head.startsWith('<?xml') || head.startsWith('<svg')) return { mime: 'image/svg+xml', ext: 'svg' };
  if (buf.length >= 12 && buf.toString('ascii', 4, 8) === 'ftyp' && /avif|heic|heix|mif1/.test(buf.toString('ascii', 8, 12)))
    return { mime: 'image/avif', ext: 'avif' };
  return { mime: 'application/octet-stream', ext: 'bin' };
}

export const IMAGE_EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.gif',
  '.bmp',
  '.avif',
  '.heic',
  '.jfif',
  '.tif',
  '.tiff',
  '.svg',
]);

export function isImageFile(name: string): boolean {
  return IMAGE_EXTENSIONS.has(path.extname(name).toLowerCase());
}

export const ARCHIVE_EXTENSIONS: Record<string, 'zip' | 'cbz' | '7z' | 'cb7'> = {
  '.zip': 'zip',
  '.cbz': 'cbz',
  '.7z': '7z',
  '.cb7': 'cb7',
};

export const UNSUPPORTED_ARCHIVE_EXTENSIONS = new Set(['.rar', '.cbr', '.cbt', '.pdf']);

export function archiveFormatOf(fileName: string): 'zip' | 'cbz' | '7z' | 'cb7' | null {
  return ARCHIVE_EXTENSIONS[path.extname(fileName).toLowerCase()] ?? null;
}

export function stripArchiveExtension(fileName: string): string {
  const ext = path.extname(fileName);
  return ext ? fileName.slice(0, -ext.length) : fileName;
}

export function mimeForExtension(ext: string): string {
  switch (ext.toLowerCase()) {
    case '.jpg':
    case '.jpeg':
    case '.jfif':
      return 'image/jpeg';
    case '.png':
      return 'image/png';
    case '.webp':
      return 'image/webp';
    case '.gif':
      return 'image/gif';
    case '.bmp':
      return 'image/bmp';
    case '.avif':
      return 'image/avif';
    case '.heic':
      return 'image/heic';
    case '.svg':
      return 'image/svg+xml';
    case '.html':
      return 'text/html; charset=utf-8';
    case '.json':
      return 'application/json; charset=utf-8';
    case '.js':
      return 'text/javascript; charset=utf-8';
    case '.css':
      return 'text/css; charset=utf-8';
    case '.woff2':
      return 'font/woff2';
    default:
      return 'application/octet-stream';
  }
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / 1024 ** i).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

export function parsePaging(query: Record<string, unknown>): { page: number; pageSize: number; offset: number } {
  const page = Math.max(1, Number(query.page ?? 1) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(query.pageSize ?? 40) || 40));
  return { page, pageSize, offset: (page - 1) * pageSize };
}

export function asString(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  return undefined;
}

export function asInt(value: unknown): number | undefined {
  const n = Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : undefined;
}

export function pickArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((v) => String(v));
  if (typeof value === 'string' && value.trim()) return value.split(',').map((s) => s.trim()).filter(Boolean);
  return [];
}

/** 递归统计目录字节数（不跟随符号链接）。 */
export function dirSize(dir: string): number {
  let total = 0;
  const stack = [dir];
  while (stack.length) {
    const cur = stack.pop() as string;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      const full = path.join(cur, e.name);
      try {
        if (e.isDirectory()) stack.push(full);
        else if (e.isFile()) total += fs.statSync(full).size;
      } catch {
        /* ignore */
      }
    }
  }
  return total;
}
