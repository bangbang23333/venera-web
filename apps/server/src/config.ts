import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface LibraryRootConfig {
  id: string;
  label: string;
  path: string;
  writable: boolean;
  enabled?: boolean;
}

export interface AppConfig {
  nodeEnv: string;
  host: string;
  port: number;
  /** 浏览器可见前缀，始终以 `/` 结尾，例如 `/reader/` */
  basePath: string;
  /** 去尾斜杠的 base，例如 `/reader`；根路径时为 '' */
  baseNoSlash: string;
  dataDir: string;
  webDir: string | null;
  dbFile: string;
  sourcesDir: string;
  cacheDir: string;
  secretFile: string;
  authPasswordHash: string | null;
  authPasswordPlain: string | null;
  authPasswordHashFile: string | null;
  sessionTtlMs: number;
  cookieSecure: 'auto' | true | false;
  cookiePath: string;
  libraryRoots: LibraryRootConfig[];
  downloadRootId: string;
  veneraAppDataDir: string | null;
  importDirs: string[];
  imageCacheMb: number;
  downloadConcurrency: number;
  sourceTimeoutMs: number;
  allowPrivateFetch: boolean;
  trustProxy: boolean;
  logLevel: string;
  maxUploadBytes: number;
  /** 启动时后台扫描本地库 */
  scanOnStart: boolean;
  /** 单章图片并发上限 */
  requestTimeoutMs: number;
  sevenZipPath: string | null;
  /** 允许写入的最大解压字节（7z 等） */
  archiveMaxBytes: number;
  repoRoot: string;
}

function envStr(name: string, fallback = ''): string {
  const v = process.env[name];
  return v === undefined || v === '' ? fallback : v;
}

function envInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

function envBool(name: string, fallback: boolean): boolean {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(raw.toLowerCase());
}

function normalizeBasePath(raw: string): { basePath: string; baseNoSlash: string } {
  let v = (raw || '/reader/').trim();
  if (!v.startsWith('/')) v = `/${v}`;
  if (!v.endsWith('/')) v = `${v}/`;
  // 折叠多余斜杠
  v = v.replace(/\/{2,}/g, '/');
  const noSlash = v === '/' ? '' : v.replace(/\/$/, '');
  return { basePath: v, baseNoSlash: noSlash };
}

function resolveRepoRoot(): string {
  // dist/index.js -> apps/server/dist ; 开发时 src/index.ts -> apps/server/src
  const here = __dirname;
  const candidates = [
    path.resolve(here, '..', '..', '..'), // apps/server 向上两级
    path.resolve(here, '..', '..', '..', '..'),
    process.cwd(),
  ];
  for (const c of candidates) {
    if (fs.existsSync(path.join(c, 'package.json'))) {
      try {
        const pkg = JSON.parse(fs.readFileSync(path.join(c, 'package.json'), 'utf8')) as {
          workspaces?: unknown;
          name?: string;
        };
        if (pkg.workspaces || /venera-web/.test(pkg.name ?? '')) return c;
      } catch {
        /* ignore */
      }
    }
  }
  return process.cwd();
}

function detectWebDir(repoRoot: string): string | null {
  const candidates = [
    envStr('WEB_DIR'),
    // 发布包布局：<release>/app/server/dist → <release>/app/web/dist
    path.resolve(__dirname, '..', 'web', 'dist'),
    // 仓库布局：<repo>/apps/server/dist → <repo>/apps/web/dist
    path.join(repoRoot, 'apps', 'web', 'dist'),
    path.resolve(__dirname, '..', '..', 'web', 'dist'),
    path.resolve(process.cwd(), 'apps', 'web', 'dist'),
    path.resolve(process.cwd(), 'web', 'dist'),
  ].filter(Boolean) as string[];
  for (const c of candidates) {
    if (fs.existsSync(path.join(c, 'index.html'))) return path.resolve(c);
  }
  return null;
}

function parseRoots(repoRoot: string): LibraryRootConfig[] {
  const raw = process.env.LIBRARY_ROOTS;
  if (!raw || !raw.trim()) {
    // 默认：Windows 上的 Venera 同步目录（若存在）
    const fallback = path.join('Z:', 'www', 'share', 'personal_file', 'sync', 'manga', 'venera_download');
    if (process.platform === 'win32' && fs.existsSync(fallback)) {
      return [{ id: 'venera', label: 'Venera 下载', path: fallback, writable: true, enabled: true }];
    }
    return [{ id: 'venera', label: 'Venera 下载', path: path.join(repoRoot, 'library'), writable: true, enabled: true }];
  }
  try {
    const parsed = JSON.parse(raw) as LibraryRootConfig[];
    if (!Array.isArray(parsed)) throw new Error('LIBRARY_ROOTS must be an array');
    return parsed
      .filter((r) => r && typeof r.path === 'string' && r.path.trim())
      .map((r, i) => ({
        id: (r.id && String(r.id).replace(/[^A-Za-z0-9_-]/g, '')) || `root${i + 1}`,
        label: r.label || path.basename(r.path) || `root${i + 1}`,
        path: path.resolve(r.path),
        writable: r.writable !== false,
        enabled: r.enabled !== false,
      }));
  } catch (e) {
    console.error('[config] LIBRARY_ROOTS 解析失败，使用默认值：', (e as Error).message);
    return [];
  }
}

export function loadConfig(): AppConfig {
  const repoRoot = resolveRepoRoot();
  const dataDir = path.resolve(envStr('DATA_DIR', path.join(repoRoot, 'data')));
  const { basePath, baseNoSlash } = normalizeBasePath(envStr('PUBLIC_BASE_PATH', '/reader/'));
  const cookieSecureRaw = envStr('COOKIE_SECURE', 'auto').toLowerCase();
  const cookieSecure: 'auto' | true | false =
    cookieSecureRaw === 'auto' ? 'auto' : cookieSecureRaw === 'false' || cookieSecureRaw === '0' ? false : true;

  const cookiePathRaw = envStr('COOKIE_PATH', '/');
  const cookiePath = cookiePathRaw.startsWith('/') ? cookiePathRaw : `/${cookiePathRaw}`;

  const webDir = detectWebDir(repoRoot);

  return {
    nodeEnv: envStr('NODE_ENV', 'production'),
    host: envStr('HOST', '0.0.0.0'),
    port: envInt('PORT', 3000),
    basePath,
    baseNoSlash,
    dataDir,
    webDir,
    dbFile: path.join(dataDir, 'web.db'),
    sourcesDir: path.join(dataDir, 'sources'),
    cacheDir: path.join(dataDir, 'cache'),
    secretFile: path.join(dataDir, 'secret.key'),
    authPasswordHash: envStr('AUTH_PASSWORD_HASH') || null,
    authPasswordPlain: envStr('AUTH_PASSWORD') || null,
    authPasswordHashFile: envStr('AUTH_PASSWORD_HASH_FILE') || null,
    sessionTtlMs: envInt('SESSION_TTL_DAYS', 30) * 24 * 60 * 60 * 1000,
    cookieSecure,
    cookiePath,
    libraryRoots: parseRoots(repoRoot),
    downloadRootId: envStr('DOWNLOAD_ROOT_ID', 'venera'),
    veneraAppDataDir: envStr('VENERA_APPDATA_DIR') || null,
    importDirs: envStr('IMPORT_DIRS')
      .split(path.delimiter)
      .map((s) => s.trim())
      .filter(Boolean)
      .map((p) => path.resolve(p)),
    imageCacheMb: envInt('IMAGE_CACHE_MB', 2048),
    downloadConcurrency: Math.min(8, Math.max(1, envInt('DOWNLOAD_CONCURRENCY', 4))),
    sourceTimeoutMs: envInt('SOURCE_TIMEOUT_MS', 30000),
    allowPrivateFetch: envBool('ALLOW_PRIVATE_FETCH', false),
    trustProxy: envBool('TRUST_PROXY', true),
    logLevel: envStr('LOG_LEVEL', 'info'),
    maxUploadBytes: envInt('MAX_UPLOAD_BYTES', 5 * 1024 * 1024),
    scanOnStart: envBool('SCAN_ON_START', true),
    requestTimeoutMs: envInt('REQUEST_TIMEOUT_MS', 60000),
    sevenZipPath: envStr('SEVEN_ZIP_PATH') || null,
    archiveMaxBytes: envInt('ARCHIVE_MAX_MB', 1024) * 1024 * 1024,
    repoRoot,
  };
}

export function ensureDirs(cfg: AppConfig): void {
  for (const dir of [
    cfg.dataDir,
    cfg.sourcesDir,
    cfg.cacheDir,
    path.join(cfg.cacheDir, 'thumbs'),
    path.join(cfg.cacheDir, 'images'),
    path.join(cfg.cacheDir, 'archives'),
  ]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export function osInfo(): { platform: string; release: string; cpus: number; totalMem: number } {
  return {
    platform: os.platform(),
    release: os.release(),
    cpus: os.cpus().length,
    totalMem: os.totalmem(),
  };
}
