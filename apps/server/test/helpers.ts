import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app';
import { LoginRateLimiter, SessionStore } from '../src/auth';
import { loadConfig } from '../src/config';
import type { AppContext } from '../src/context';
import { openDatabase } from '../src/db';
import { DownloadManager } from '../src/download/manager';
import { EventHub } from '../src/events';
import { LocalLibrary } from '../src/local/scanner';
import { FileCache } from '../src/media/cache';
import { MediaService } from '../src/media/image';
import { ChapterPageCache } from '../src/media/pages';
import { MediaSigner } from '../src/media/sign';
import { SettingsStore } from '../src/settings';
import { SourceApi } from '../src/sources/api';
import { SourceRegistry } from '../src/sources/registry';
import { SourceUiBridge } from '../src/sources/ui-bridge';
import { ensureDirs } from '../src/config';
import { hashPassword } from '../src/auth';

export interface TestEnv {
  ctx: AppContext;
  app: FastifyInstance;
  root: string;
  libraryDir: string;
  dataDir: string;
  cookie: string;
  close: () => Promise<void>;
}

/** 生成一张小尺寸真实 JPEG（用于夹具与假源）。 */
export async function makeJpeg(color = '#3366cc'): Promise<Buffer> {
  return sharp({ create: { width: 48, height: 72, channels: 3, background: color } })
    .jpeg({ quality: 70 })
    .toBuffer();
}

export async function makePng(color = '#cc3366'): Promise<Buffer> {
  return sharp({ create: { width: 40, height: 40, channels: 3, background: color } }).png().toBuffer();
}

/**
 * 搭建完整的测试环境：临时数据目录 + 临时漫画根目录 + 已登录 app。
 */
export async function setupEnv(options: { fixtureLibrary?: boolean } = {}): Promise<TestEnv> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vw-test-'));
  const dataDir = path.join(root, 'data');
  const libraryDir = path.join(root, 'library');
  fs.mkdirSync(libraryDir, { recursive: true });

  process.env.DATA_DIR = dataDir;
  process.env.PUBLIC_BASE_PATH = '/reader/';
  process.env.AUTH_PASSWORD = 'test-password';
  process.env.COOKIE_SECURE = 'false';
  process.env.LIBRARY_ROOTS = JSON.stringify([{ id: 'venera', label: '测试库', path: libraryDir, writable: true }]);
  process.env.ALLOW_PRIVATE_FETCH = '1';
  process.env.SCAN_ON_START = '0';
  process.env.IMPORT_DIRS = path.join(root, 'imports');
  process.env.LOG_LEVEL = 'error';

  const cfg = loadConfig();
  ensureDirs(cfg);
  const db = openDatabase(cfg.dbFile);
  const hub = new EventHub();
  const sessions = new SessionStore(db, cfg.sessionTtlMs);
  const limiter = new LoginRateLimiter();
  const uiBridge = new SourceUiBridge(hub);
  const signer = new MediaSigner(cfg.secretFile);
  const registry = new SourceRegistry(db, cfg, uiBridge);
  const sourceApi = new SourceApi(registry, signer);
  const chapterCache = new ChapterPageCache(sourceApi);
  const imageCache = new FileCache(path.join(cfg.cacheDir, 'images'), cfg.imageCacheMb * 1024 * 1024);
  const thumbCache = new FileCache(path.join(cfg.cacheDir, 'thumbs'), 64 * 1024 * 1024);
  const media = new MediaService(cfg, sourceApi, imageCache, thumbCache);
  const library = new LocalLibrary(db, cfg, hub);
  library.syncRootsFromConfig();
  const settings = new SettingsStore(db, cfg.basePath);
  const downloads = new DownloadManager(db, cfg, sourceApi, chapterCache, media, library, hub);

  const ctx: AppContext = {
    cfg,
    db,
    hub,
    startedAt: Date.now(),
    version: 'test',
    sessions,
    limiter,
    uiBridge,
    registry,
    sourceApi,
    chapterCache,
    media,
    signer,
    imageCache,
    thumbCache,
    library,
    downloads,
    settings,
    passwordHash: hashPassword('test-password'),
  };

  await registry.loadAll();
  const app = await buildApp(ctx);
  await app.ready();

  const session = sessions.create('127.0.0.1', 'vitest');
  const cookie = `vw_session=${session.token}`;

  if (options.fixtureLibrary !== false) {
    await createFixtureLibrary(libraryDir);
    await library.scanNow('venera', true);
  }

  return {
    ctx,
    app,
    root,
    libraryDir,
    dataDir,
    cookie,
    close: async () => {
      downloads.stop();
      uiBridge.cancelAll();
      hub.closeAll();
      await app.close();
      try {
        db.close();
      } catch {
        /* ignore */
      }
      try {
        fs.rmSync(root, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
    },
  };
}

/** 构造三种形态的本地漫画：无章节、带章节、cbz 归档。 */
export async function createFixtureLibrary(libraryDir: string): Promise<void> {
  // 1) 无章节型
  const flat = path.join(libraryDir, '单话本');
  fs.mkdirSync(flat, { recursive: true });
  fs.writeFileSync(path.join(flat, 'cover.jpg'), await makeJpeg('#111111'));
  for (let i = 0; i < 3; i += 1) {
    fs.writeFileSync(path.join(flat, `${i}.jpg`), await makeJpeg('#222222'));
  }

  // 2) 带章节型
  const chaptered = path.join(libraryDir, '多话本');
  fs.mkdirSync(chaptered, { recursive: true });
  fs.writeFileSync(path.join(chaptered, 'cover.png'), await makePng('#333333'));
  for (const [key, count] of [
    ['1', 3],
    ['2', 2],
    ['10', 2],
  ] as [string, number][]) {
    const dir = path.join(chaptered, key);
    fs.mkdirSync(dir, { recursive: true });
    for (let i = 0; i < count; i += 1) {
      fs.writeFileSync(path.join(dir, `${i}.jpg`), await makeJpeg('#444444'));
    }
  }

  // 3) cbz 归档（单根目录）
  const fflate = require('fflate') as typeof import('fflate');
  const entries: Record<string, Uint8Array> = {};
  const jpeg = await makeJpeg('#555555');
  entries['本子/001.jpg'] = new Uint8Array(jpeg);
  entries['本子/002.jpg'] = new Uint8Array(jpeg);
  entries['本子/cover.jpg'] = new Uint8Array(jpeg);
  const zipped = fflate.zipSync(entries, { level: 0 });
  fs.writeFileSync(path.join(libraryDir, '归档本.cbz'), Buffer.from(zipped));
}

/** 一个本地假源 + 图片服务器，用来验证 venera-runtime 的完整取图链路。 */
export interface MockSourceServer {
  base: string;
  sourceCode: string;
  requests: string[];
  close: () => Promise<void>;
}

export async function startMockSourceServer(): Promise<MockSourceServer> {
  const jpeg = await makeJpeg('#778899');
  const requests: string[] = [];
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    requests.push(`${req.method} ${url.pathname}${url.search}`);
    if (url.pathname === '/api/search') {
      const q = url.searchParams.get('q') ?? '';
      const comics = [
        { id: 'c1', title: `${q} 搜索结果一`, cover: `${base}/img/cover1.jpg`, tags: ['标签A'] },
        { id: 'c2', title: `${q} 搜索结果二`, cover: `${base}/img/cover2.jpg`, tags: [] },
      ];
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ comics, maxPage: 1 }));
      return;
    }
    if (url.pathname === '/api/explore') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          parts: [
            { title: '热门更新', comics: [{ id: 'c1', title: '探索漫画', cover: `${base}/img/cover1.jpg` }] },
          ],
        }),
      );
      return;
    }
    if (url.pathname === '/api/comic') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          title: '演示漫画',
          cover: `${base}/img/cover1.jpg`,
          description: '这是用于测试的演示漫画',
          chapters: { ch1: '第1话', ch2: '第2话' },
        }),
      );
      return;
    }
    if (url.pathname === '/api/ep') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ images: [`${base}/img/p0.jpg`, `${base}/img/p1.jpg`, `${base}/img/p2.jpg`] }));
      return;
    }
    if (url.pathname.startsWith('/img/')) {
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': String(jpeg.length) });
      res.end(jpeg);
      return;
    }
    res.writeHead(404);
    res.end('not found');
  });

  let base = '';
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      base = `http://127.0.0.1:${port}`;
      resolve();
    });
  });

  const sourceCode = `
class DemoSource extends ComicSource {
  key = 'demo';
  name = '演示源';
  version = '1.0.0';
  url = '${base}';

  search = {
    optionList: [{ label: '排序', type: 'select', options: ['最新', '最热'], default: '最新' }],
    load: async (keyword, options, page) => {
      const res = await Network.get('${base}/api/search?q=' + encodeURIComponent(keyword) + '&page=' + page);
      if (res.status !== 200) throw new Error('bad status ' + res.status);
      const data = JSON.parse(res.body);
      return { comics: data.comics.map((c) => new Comic(c)), maxPage: data.maxPage };
    },
  };

  explore = [
    {
      title: '演示发现',
      type: 'singlePageWithMultiPart',
      load: async (page) => {
        const res = await Network.get('${base}/api/explore?page=' + page);
        const data = JSON.parse(res.body);
        return data.parts.map((p) => ({ title: p.title, comics: p.comics.map((c) => new Comic(c)) }));
      },
    },
  ];

  comic = {
    loadInfo: async (id) => {
      const res = await Network.get('${base}/api/comic?id=' + encodeURIComponent(id));
      const data = JSON.parse(res.body);
      return new ComicDetails({
        title: data.title,
        cover: data.cover,
        description: data.description,
        tags: { '作者': ['测试作者'] },
        chapters: data.chapters,
      });
    },
    loadEp: async (comicId, epId) => {
      const res = await Network.get('${base}/api/ep?cid=' + comicId + '&eid=' + (epId || ''));
      const data = JSON.parse(res.body);
      return { images: data.images };
    },
    onImageLoad: async (url) => {
      return new ImageLoadingConfig({ url, headers: { 'X-Demo-Source': 'demo' } });
    },
  };
}
`;

  return {
    base,
    sourceCode,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}
