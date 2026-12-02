import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupEnv, startMockSourceServer, type MockSourceServer, type TestEnv } from './helpers';

let env: TestEnv;
let mock: MockSourceServer;

function authHeaders(): Record<string, string> {
  return { cookie: env.cookie };
}

beforeAll(async () => {
  mock = await startMockSourceServer();
  env = await setupEnv();
});

afterAll(async () => {
  await mock?.close();
  await env?.close();
});

describe('认证与访问控制', () => {
  it('未登录访问 API 返回 401 UNAUTHORIZED', async () => {
    const res = await env.app.inject({ method: 'GET', url: '/reader/api/local/comics' });
    expect(res.statusCode).toBe(401);
    expect(JSON.parse(res.body).error.code).toBe('UNAUTHORIZED');
  });

  it('密码错误返回 401 INVALID_CREDENTIALS', async () => {
    const res = await env.app.inject({
      method: 'POST',
      url: '/reader/api/auth/login',
      payload: { password: 'wrong' },
    });
    expect(res.statusCode).toBe(401);
    expect(JSON.parse(res.body).error.code).toBe('INVALID_CREDENTIALS');
  });

  it('正确密码可登录并返回 Cookie', async () => {
    const res = await env.app.inject({
      method: 'POST',
      url: '/reader/api/auth/login',
      payload: { password: 'test-password' },
    });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body).ok).toBe(true);
    const setCookie = res.headers['set-cookie'];
    expect(String(setCookie)).toContain('vw_session=');
    expect(String(setCookie)).toContain('HttpOnly');
  });

  it('会话接口在已登录时返回 authenticated=true', async () => {
    const res = await env.app.inject({ method: 'GET', url: '/reader/api/auth/session', headers: authHeaders() });
    expect(JSON.parse(res.body).authenticated).toBe(true);
  });

  it('跨站写请求被 CSRF 拦截', async () => {
    const res = await env.app.inject({
      method: 'PATCH',
      url: '/reader/api/settings',
      headers: { ...authHeaders(), origin: 'https://evil.example.com' },
      payload: { reader: { preloadCount: 2 } },
    });
    expect(res.statusCode).toBe(403);
    expect(JSON.parse(res.body).error.code).toBe('CSRF');
  });

  it('healthz 无需登录', async () => {
    const res = await env.app.inject({ method: 'GET', url: '/healthz' });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body).ok).toBe(true);
  });
});

describe('本地漫画', () => {
  it('扫描出三种形态并给出正确章节数', async () => {
    const res = await env.app.inject({ method: 'GET', url: '/reader/api/local/comics?pageSize=50', headers: authHeaders() });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.total).toBe(3);
    const byTitle = new Map<string, Record<string, never>>(body.items.map((i: { title: string }) => [i.title, i as never]));
    const flat = byTitle.get('单话本') as unknown as { hasChapters: boolean; pageCount: number; kind: string };
    expect(flat.hasChapters).toBe(false);
    expect(flat.pageCount).toBe(3);
    const chaptered = byTitle.get('多话本') as unknown as { hasChapters: boolean; chapterCount: number };
    expect(chaptered.hasChapters).toBe(true);
    expect(chaptered.chapterCount).toBe(3);
    const archive = byTitle.get('归档本') as unknown as { kind: string; archiveFormat: string; pageCount: number };
    expect(archive.kind).toBe('archive');
    expect(archive.archiveFormat).toBe('cbz');
    expect(archive.pageCount).toBe(2);
  });

  it('章节按自然序（1,2,10）排列', async () => {
    const list = JSON.parse(
      (await env.app.inject({ method: 'GET', url: '/reader/api/local/comics?q=多话本', headers: authHeaders() })).body,
    );
    const id = list.items[0].id as number;
    const detail = JSON.parse(
      (await env.app.inject({ method: 'GET', url: `/reader/api/local/comics/${id}`, headers: authHeaders() })).body,
    );
    expect(detail.chapters.map((c: { key: string }) => c.key)).toEqual(['1', '2', '10']);
    expect(detail.chapters.map((c: { pageCount: number }) => c.pageCount)).toEqual([3, 2, 2]);
  });

  it('可列出页面并取到图片字节', async () => {
    const list = JSON.parse(
      (await env.app.inject({ method: 'GET', url: '/reader/api/local/comics?q=单话本', headers: authHeaders() })).body,
    );
    const id = list.items[0].id as number;
    const pages = JSON.parse(
      (await env.app.inject({ method: 'GET', url: `/reader/api/local/comics/${id}/pages`, headers: authHeaders() })).body,
    );
    expect(pages.count).toBe(3);
    expect(pages.pages[0].src).toContain(`/api/media/local/${id}/page`);
    const img = await env.app.inject({
      method: 'GET',
      url: `/reader/api/media/local/${id}/page?index=0`,
      headers: authHeaders(),
    });
    expect(img.statusCode).toBe(200);
    expect(img.headers['content-type']).toContain('image/jpeg');
  });

  it('归档漫画可读取条目', async () => {
    const list = JSON.parse(
      (await env.app.inject({ method: 'GET', url: '/reader/api/local/comics?q=归档本', headers: authHeaders() })).body,
    );
    const id = list.items[0].id as number;
    const pages = JSON.parse(
      (await env.app.inject({ method: 'GET', url: `/reader/api/local/comics/${id}/pages`, headers: authHeaders() })).body,
    );
    expect(pages.count).toBe(2);
    const img = await env.app.inject({
      method: 'GET',
      url: `/reader/api/media/local/${id}/page?index=1`,
      headers: authHeaders(),
    });
    expect(img.statusCode).toBe(200);
    expect(img.headers['content-type']).toContain('image/jpeg');
    const cover = await env.app.inject({ method: 'GET', url: `/reader/api/media/local/${id}/cover`, headers: authHeaders() });
    expect(cover.statusCode).toBe(200);
  });

  it('路径穿越与越界索引被拒绝', async () => {
    const list = JSON.parse(
      (await env.app.inject({ method: 'GET', url: '/reader/api/local/comics?q=多话本', headers: authHeaders() })).body,
    );
    const id = list.items[0].id as number;
    const traversal = await env.app.inject({
      method: 'GET',
      url: `/reader/api/media/local/${id}/page?chapter=..%2F..%2Fetc&index=0`,
      headers: authHeaders(),
    });
    expect([400, 404]).toContain(traversal.statusCode);
    const outOfRange = await env.app.inject({
      method: 'GET',
      url: `/reader/api/media/local/${id}/page?chapter=1&index=999`,
      headers: authHeaders(),
    });
    expect(outOfRange.statusCode).toBe(404);
  });
});

describe('书架 / 进度 / 设置', () => {
  it('加入书架幂等并可按分类筛选', async () => {
    const created = await env.app.inject({
      method: 'POST',
      url: '/reader/api/library',
      headers: authHeaders(),
      payload: { sourceKey: 'demo', comicId: 'c1', title: '演示漫画', tags: ['a'] },
    });
    expect(created.statusCode).toBe(201);
    const item = JSON.parse(created.body).item;
    const again = await env.app.inject({
      method: 'POST',
      url: '/reader/api/library',
      headers: authHeaders(),
      payload: { sourceKey: 'demo', comicId: 'c1' },
    });
    expect(JSON.parse(again.body).item.id).toBe(item.id);

    const cat = await env.app.inject({
      method: 'POST',
      url: '/reader/api/categories',
      headers: authHeaders(),
      payload: { name: '在看' },
    });
    expect(cat.statusCode).toBe(201);
    const categoryId = JSON.parse(cat.body).category.id;
    await env.app.inject({
      method: 'PATCH',
      url: `/reader/api/library/${item.id}`,
      headers: authHeaders(),
      payload: { categoryId },
    });
    const filtered = JSON.parse(
      (
        await env.app.inject({
          method: 'GET',
          url: `/reader/api/library?categoryId=${categoryId}`,
          headers: authHeaders(),
        })
      ).body,
    );
    expect(filtered.total).toBe(1);
    expect(filtered.items[0].categoryId).toBe(categoryId);
  });

  it('进度 upsert 合并已读章节并进入历史', async () => {
    const first = await env.app.inject({
      method: 'PUT',
      url: '/reader/api/progress',
      headers: authHeaders(),
      payload: {
        sourceKey: 'demo',
        comicId: 'c1',
        title: '演示漫画',
        chapterId: 'ch1',
        chapterIndex: 0,
        page: 2,
        totalPages: 3,
        markChapterRead: true,
      },
    });
    expect(first.statusCode).toBe(200);
    expect(JSON.parse(first.body).progress.readChapters).toContain('ch1');

    const second = await env.app.inject({
      method: 'PUT',
      url: '/reader/api/progress',
      headers: authHeaders(),
      payload: { sourceKey: 'demo', comicId: 'c1', chapterId: 'ch2', page: 1, totalPages: 3, markChapterRead: true },
    });
    const progress = JSON.parse(second.body).progress;
    expect(progress.chapterId).toBe('ch2');
    expect(progress.readChapters.sort()).toEqual(['ch1', 'ch2']);

    const history = JSON.parse(
      (await env.app.inject({ method: 'GET', url: '/reader/api/history?limit=10', headers: authHeaders() })).body,
    );
    expect(history.items[0].comicId).toBe('c1');
  });

  it('设置 PATCH 合并且不含调光项', async () => {
    const res = await env.app.inject({
      method: 'PATCH',
      url: '/reader/api/settings',
      headers: authHeaders(),
      payload: { reader: { mode: 'continuousTopToBottom' } },
    });
    expect(res.statusCode).toBe(200);
    const settings = JSON.parse(res.body);
    expect(settings.reader.mode).toBe('continuousTopToBottom');
    expect(settings.reader).not.toHaveProperty('dimLevel');
    expect(settings.basePath).toBe('/reader/');
  });
});

describe('源（venera-runtime）', () => {
  it('可导入源并列出能力', async () => {
    const imported = await env.app.inject({
      method: 'POST',
      url: '/reader/api/sources/import',
      headers: authHeaders(),
      payload: { code: mock.sourceCode, fileName: 'demo.js' },
    });
    expect(imported.statusCode).toBe(200);
    const info = JSON.parse(imported.body).source;
    expect(info.key).toBe('demo');
    expect(info.capabilities.search).toBe(true);
    expect(info.capabilities.explore).toBe(true);
    expect(fs.existsSync(path.join(env.dataDir, 'sources', 'demo.js'))).toBe(true);
  });

  it('重复导入未指定 overwrite 返回 409', async () => {
    const dup = await env.app.inject({
      method: 'POST',
      url: '/reader/api/sources/import',
      headers: authHeaders(),
      payload: { code: mock.sourceCode, fileName: 'demo.js' },
    });
    expect(dup.statusCode).toBe(409);
  });

  it('搜索返回带签名封面的卡片', async () => {
    const res = await env.app.inject({
      method: 'GET',
      url: '/reader/api/sources/demo/search?q=%E6%B5%8B%E8%AF%95',
      headers: authHeaders(),
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.comics).toHaveLength(2);
    expect(body.comics[0].title).toContain('测试');
    expect(body.comics[0].cover.startsWith('/api/media/image?')).toBe(true);
  });

  it('发现页返回分区', async () => {
    const res = await env.app.inject({
      method: 'GET',
      url: '/reader/api/sources/demo/explore/0?page=1',
      headers: authHeaders(),
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.kind).toBe('parts');
    expect(body.parts[0].title).toBe('热门更新');
    expect(body.parts[0].comics).toHaveLength(1);
  });

  it('详情返回章节，章节页返回远程图片地址', async () => {
    const comic = JSON.parse(
      (await env.app.inject({ method: 'GET', url: '/reader/api/sources/demo/comic?comicId=c1', headers: authHeaders() })).body,
    );
    expect(comic.comic.title).toBe('演示漫画');
    expect(comic.chapters.map((c: { id: string }) => c.id)).toEqual(['ch1', 'ch2']);
    expect(comic.chapters[0].read).toBe(true);

    const pages = JSON.parse(
      (
        await env.app.inject({
          method: 'GET',
          url: '/reader/api/sources/demo/comic/pages?comicId=c1&chapterId=ch1',
          headers: authHeaders(),
        })
      ).body,
    );
    expect(pages.count).toBe(3);
    expect(pages.source).toBe('remote');
    expect(pages.pages[0].src).toContain('/api/media/page?sourceKey=demo');
  });

  it('图片代理返回真实图片字节（走源 onImageLoad）', async () => {
    const res = await env.app.inject({
      method: 'GET',
      url: '/reader/api/media/page?sourceKey=demo&comicId=c1&chapterId=ch1&index=0',
      headers: authHeaders(),
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('image/jpeg');
    expect(res.rawPayload.length).toBeGreaterThan(100);
    // 第二次应命中磁盘缓存
    const again = await env.app.inject({
      method: 'GET',
      url: '/reader/api/media/page?sourceKey=demo&comicId=c1&chapterId=ch1&index=0',
      headers: authHeaders(),
    });
    expect(again.statusCode).toBe(200);
  });

  it('封面代理要求有效签名', async () => {
    const search = JSON.parse(
      (await env.app.inject({ method: 'GET', url: '/reader/api/sources/demo/search?q=x', headers: authHeaders() })).body,
    );
    const cover = search.comics[0].cover as string;
    const ok = await env.app.inject({ method: 'GET', url: `/reader/api${cover.slice('/api'.length)}`, headers: authHeaders() });
    expect(ok.statusCode).toBe(200);
    const broken = await env.app.inject({
      method: 'GET',
      url: `/reader/api${cover.slice('/api'.length)}`.replace(/&k=[^&]+/, '&k=deadbeef'),
      headers: authHeaders(),
    });
    expect(broken.statusCode).toBe(401);
  });
});

describe('下载（写入 Venera 目录结构）', () => {
  it('下载两章并落盘为 <标题>/<章节ID>/<序号>.jpg + cover.jpg', async () => {
    const created = await env.app.inject({
      method: 'POST',
      url: '/reader/api/downloads',
      headers: authHeaders(),
      payload: { sourceKey: 'demo', comicId: 'c1', chapters: ['ch1', 'ch2'], rootId: 'venera' },
    });
    expect(created.statusCode).toBe(201);
    const taskId = JSON.parse(created.body).task.id as number;

    let status = 'queued';
    for (let i = 0; i < 120; i += 1) {
      await new Promise((r) => setTimeout(r, 250));
      const task = env.ctx.downloads.row(taskId);
      status = task.status;
      if (status === 'done' || status === 'error' || status === 'canceled') break;
    }
    const task = env.ctx.downloads.row(taskId);
    expect(task.status).toBe('done');
    expect(task.chapters_done).toBe(2);
    expect(task.target_rel_path).toBe('演示漫画');

    const comicDir = path.join(env.libraryDir, '演示漫画');
    expect(fs.existsSync(path.join(comicDir, 'cover.jpg'))).toBe(true);
    const chapter1 = path.join(comicDir, 'ch1');
    expect(fs.readdirSync(chapter1).sort()).toEqual(['0.jpg', '1.jpg', '2.jpg']);
    expect(fs.readdirSync(path.join(comicDir, 'ch2')).sort()).toEqual(['0.jpg', '1.jpg', '2.jpg']);
    // 不应留下临时文件
    expect(fs.readdirSync(chapter1).some((n) => n.startsWith('.part-'))).toBe(false);
  });

  it('下载完成后漫画出现在本地索引并关联源', async () => {
    const row = env.ctx.library.findBySource('demo', 'c1');
    expect(row).not.toBeNull();
    expect(row!.title).toBe('演示漫画');
    const chapters = env.ctx.library.getChapters(row!.id);
    expect(chapters.map((c) => c.chapter_key).sort()).toEqual(['ch1', 'ch2']);
  });

  it('重复入队同一漫画返回 409 DOWNLOAD_CONFLICT 或可直接复用', async () => {
    const created = await env.app.inject({
      method: 'POST',
      url: '/reader/api/downloads',
      headers: authHeaders(),
      payload: { sourceKey: 'demo', comicId: 'c1', chapters: ['ch1'] },
    });
    // 上一次已完成，允许再次创建
    expect([201, 409]).toContain(created.statusCode);
  });
});
