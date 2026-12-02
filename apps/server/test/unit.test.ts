import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { hashPassword, LoginRateLimiter, SessionStore, verifyPassword } from '../src/auth';
import { openDatabase } from '../src/db';
import { analyzeArchiveEntries } from '../src/local/archive';
import { MediaSigner } from '../src/media/sign';
import { DEFAULT_SETTINGS, SettingsStore } from '../src/settings';
import {
  comparePageFiles,
  detectImageType,
  findValidDirectoryName,
  getChapterDirectoryName,
  resolveInside,
  sanitizeFileName,
} from '../src/util';

describe('Venera 命名兼容', () => {
  it('sanitizeFileName 与 Venera 一致：非法字符换空格并 trim', () => {
    expect(sanitizeFileName('a/b:c*d?e"f<g>h|i')).toBe('a b c d e f g h i');
    expect(sanitizeFileName('  前后空格  ')).toBe('前后空格');
    expect(sanitizeFileName('结尾点...')).toBe('结尾点');
    const long = 'あ'.repeat(100);
    expect(sanitizeFileName(long).length).toBe(80);
  });

  it('getChapterDirectoryName 非法字符换下划线', () => {
    expect(getChapterDirectoryName('ch/1:2*3?4"5<6>7|8\\9')).toBe('ch_1_2_3_4_5_6_7_8_9');
    expect(getChapterDirectoryName('第1话')).toBe('第1话');
  });

  it('findValidDirectoryName 遇到已存在且非空目录会加 (1)', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vw-name-'));
    fs.mkdirSync(path.join(root, '漫画'));
    fs.writeFileSync(path.join(root, '漫画', 'x.jpg'), 'x');
    expect(findValidDirectoryName(root, '漫画')).toBe('漫画(1)');
    fs.mkdirSync(path.join(root, '漫画(1)'));
    expect(findValidDirectoryName(root, '漫画')).toBe('漫画(1)');
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('页序按数字升序，而非字典序', () => {
    const names = ['10.jpg', '2.jpg', '1.jpg', 'cover.jpg', '3.jpg'];
    const sorted = names.filter((n) => n !== 'cover.jpg').sort(comparePageFiles);
    expect(sorted).toEqual(['1.jpg', '2.jpg', '3.jpg', '10.jpg']);
  });
});

describe('路径安全', () => {
  it('拒绝 ../ 逃逸', () => {
    const root = path.resolve('D:/safe/root');
    expect(() => resolveInside(root, '../evil')).toThrow(/PATH_OUTSIDE_ROOT/);
    expect(() => resolveInside(root, 'a/../../evil')).toThrow(/PATH_OUTSIDE_ROOT/);
  });

  it('允许 root 内的嵌套路径', () => {
    const root = path.resolve('D:/safe/root');
    const ok = resolveInside(root, 'comic/chapter/0.jpg');
    expect(ok.startsWith(root)).toBe(true);
  });
});

describe('图片类型探测', () => {
  it('识别 jpeg / png / gif / webp', () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.from('\r\n\x1a\n', 'binary')]);
    const gif = Buffer.from('GIF89a', 'ascii');
    const webp = Buffer.concat([Buffer.from('RIFF', 'ascii'), Buffer.alloc(4), Buffer.from('WEBP', 'ascii')]);
    expect(detectImageType(jpeg)).toEqual({ mime: 'image/jpeg', ext: 'jpg' });
    expect(detectImageType(png).mime).toBe('image/png');
    expect(detectImageType(gif).mime).toBe('image/gif');
    expect(detectImageType(webp).mime).toBe('image/webp');
  });
});

describe('认证', () => {
  it('scrypt 哈希可校验且不存明文', () => {
    const hash = hashPassword('s3cret');
    expect(hash.startsWith('scrypt$')).toBe(true);
    expect(hash).not.toContain('s3cret');
    expect(verifyPassword('s3cret', hash)).toBe(true);
    expect(verifyPassword('wrong', hash)).toBe(false);
    expect(verifyPassword('s3cret', 'garbage')).toBe(false);
  });

  it('会话：创建、校验、销毁与过期', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vw-auth-'));
    const db = openDatabase(path.join(dir, 'web.db'));
    const store = new SessionStore(db, 1000);
    const { token } = store.create('1.1.1.1', 'vitest');
    const row = store.get(token);
    expect(row).not.toBeNull();
    expect(store.get('nonexistent')).toBeNull();
    store.destroy(token);
    expect(store.get(token)).toBeNull();
    const other = store.create('1.1.1.1', 'vitest');
    db.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?').run(
      Date.now() - 1,
      require('node:crypto').createHash('sha256').update(other.token).digest('hex'),
    );
    expect(store.get(other.token)).toBeNull();
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('登录限流：5 次失败后阻塞', () => {
    const limiter = new LoginRateLimiter(5, 60_000);
    const ip = '2.2.2.2';
    for (let i = 0; i < 4; i += 1) {
      limiter.recordFailure(ip);
      expect(limiter.remainingBlockMs(ip)).toBe(0);
    }
    limiter.recordFailure(ip);
    expect(limiter.remainingBlockMs(ip)).toBeGreaterThan(0);
    limiter.reset(ip);
    expect(limiter.remainingBlockMs(ip)).toBe(0);
  });
});

describe('设置合并', () => {
  it('局部 PATCH 只覆盖对应字段，且丢弃未知键', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vw-set-'));
    const db = openDatabase(path.join(dir, 'web.db'));
    const store = new SettingsStore(db, '/reader/');
    expect(store.get().reader.mode).toBe(DEFAULT_SETTINGS.reader.mode);
    const updated = store.patch({ reader: { mode: 'continuousTopToBottom', preloadCount: 6 } });
    expect(updated.reader.mode).toBe('continuousTopToBottom');
    expect(updated.reader.preloadCount).toBe(6);
    expect(updated.reader.tapToTurnPages).toBe(DEFAULT_SETTINGS.reader.tapToTurnPages);
    const ignored = store.patch({ reader: { notAKey: 1 } as never, hacker: true } as never);
    expect((ignored as unknown as Record<string, unknown>).hacker).toBeUndefined();
    // 非法值被兜底
    const clamped = store.patch({ reader: { preloadCount: 999, splitThreshold: 99 } });
    expect(clamped.reader.preloadCount).toBeLessThanOrEqual(12);
    expect(clamped.reader.splitThreshold).toBeLessThanOrEqual(4);
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('图片代理签名', () => {
  it('签发的 URL 可验证，篡改后失败，过期失败', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vw-sign-'));
    const signer = new MediaSigner(path.join(dir, 'secret.key'));
    const url = 'https://example.com/a.jpg?x=1';
    const signed = signer.signImage(url, 'demo');
    expect(signed.startsWith('/api/media/image?')).toBe(true);
    const params = new URL(signed, 'http://x').searchParams;
    const ok = signer.verify('demo', params.get('u')!, params.get('x')!, params.get('k')!);
    expect(ok.ok).toBe(true);
    expect(ok.url).toBe(url);
    expect(signer.verify('other', params.get('u')!, params.get('x')!, params.get('k')!).ok).toBe(false);
    const expired = signer.verify('demo', params.get('u')!, String(Date.now() - 1000), params.get('k')!);
    expect(expired.ok).toBe(false);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('归档结构推断', () => {
  it('平铺图片 = 单本；多目录 = 章节；单根目录剥层', () => {
    const flat = analyzeArchiveEntries([
      { name: '01.jpg', size: 1, isDir: false },
      { name: '02.jpg', size: 1, isDir: false },
    ]);
    expect(flat.groups).toHaveLength(1);
    expect(flat.groups[0]!.entries).toHaveLength(2);

    const singleRoot = analyzeArchiveEntries([
      { name: '本子/01.jpg', size: 1, isDir: false },
      { name: '本子/02.jpg', size: 1, isDir: false },
      { name: '本子/cover.jpg', size: 1, isDir: false },
    ]);
    expect(singleRoot.groups).toHaveLength(1);
    // 单根目录视为无章节，且保留完整条目名以便读取，cover.* 不计入页面
    expect(singleRoot.groups[0]!.entries.map((e) => e.name)).toEqual(['本子/01.jpg', '本子/02.jpg']);

    const multi = analyzeArchiveEntries([
      { name: 'ch1/01.jpg', size: 1, isDir: false },
      { name: 'ch2/01.jpg', size: 1, isDir: false },
    ]);
    expect(multi.groups.map((g) => g.key).sort()).toEqual(['ch1', 'ch2']);
  });
});
