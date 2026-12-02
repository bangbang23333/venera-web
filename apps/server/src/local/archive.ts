import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import yauzl, { type Entry, type ZipFile } from 'yauzl';
import { AppError } from '../errors';
import { isImageFile } from '../util';

export interface ArchiveEntryInfo {
  name: string;
  size: number;
  isDir: boolean;
}

const listingCache = new Map<string, { key: string; entries: ArchiveEntryInfo[]; at: number }>();
const LISTING_TTL_MS = 5 * 60 * 1000;

function cacheKey(file: string): string {
  try {
    const st = fs.statSync(file);
    return `${file}|${st.size}|${Math.trunc(st.mtimeMs)}`;
  } catch {
    return file;
  }
}

/** 读取 ZIP/CBZ 的条目列表（不解压）。 */
export function listZipEntries(file: string): Promise<ArchiveEntryInfo[]> {
  const key = cacheKey(file);
  const cached = listingCache.get(file);
  if (cached && cached.key === key && Date.now() - cached.at < LISTING_TTL_MS) return Promise.resolve(cached.entries);

  return new Promise((resolve, reject) => {
    yauzl.open(file, { lazyEntries: true, decodeStrings: true }, (err, zipfile) => {
      if (err || !zipfile) {
        reject(new AppError('ARCHIVE_BROKEN', `无法打开归档：${err?.message ?? 'unknown'}`));
        return;
      }
      const entries: ArchiveEntryInfo[] = [];
      const fail = (e: Error): void => {
        try {
          zipfile.close();
        } catch {
          /* ignore */
        }
        reject(new AppError('ARCHIVE_BROKEN', `读取归档失败：${e.message}`));
      };
      zipfile.on('error', fail);
      zipfile.on('entry', (entry: Entry) => {
        entries.push({ name: entry.fileName, size: entry.uncompressedSize, isDir: entry.fileName.endsWith('/') });
        zipfile.readEntry();
      });
      zipfile.on('end', () => {
        listingCache.set(file, { key, entries, at: Date.now() });
        resolve(entries);
      });
      zipfile.readEntry();
    });
  });
}

/** 读取 ZIP 内单个条目的字节。 */
export function readZipEntry(file: string, entryName: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    yauzl.open(file, { lazyEntries: true, decodeStrings: true }, (err, zipfile) => {
      if (err || !zipfile) {
        reject(new AppError('ARCHIVE_BROKEN', `无法打开归档：${err?.message ?? 'unknown'}`));
        return;
      }
      let found = false;
      const fail = (e: Error): void => {
        try {
          zipfile.close();
        } catch {
          /* ignore */
        }
        reject(new AppError('ARCHIVE_BROKEN', `读取条目失败：${e.message}`));
      };
      zipfile.on('error', fail);
      zipfile.on('entry', (entry: Entry) => {
        if (entry.fileName !== entryName) {
          zipfile.readEntry();
          return;
        }
        found = true;
        zipfile.openReadStream(entry, (streamErr, stream) => {
          if (streamErr || !stream) {
            fail(streamErr ?? new Error('无法解压条目'));
            return;
          }
          const chunks: Buffer[] = [];
          stream.on('data', (c: Buffer) => chunks.push(c));
          stream.on('end', () => {
            try {
              zipfile.close();
            } catch {
              /* ignore */
            }
            resolve(Buffer.concat(chunks));
          });
          stream.on('error', fail);
        });
      });
      zipfile.on('end', () => {
        if (!found) reject(new AppError('NOT_FOUND', `归档中不存在条目：${entryName}`));
      });
      zipfile.readEntry();
    });
  });
}

/* ------------------------------- 7z ------------------------------- */

let sevenZipBinary: string | null | undefined;

/** 解析 7z 可执行文件：环境变量 `SEVEN_ZIP_PATH` → PATH 中的 7z/7za/7zr。 */
export function resolveSevenZip(configured: string | null): string | null {
  if (sevenZipBinary !== undefined) return sevenZipBinary;
  const candidates: string[] = [];
  if (configured) candidates.push(configured);
  const exts = process.platform === 'win32' ? ['.exe', ''] : [''];
  for (const name of ['7z', '7za', '7zr']) {
    for (const ext of exts) {
      if (process.platform === 'win32') {
        candidates.push(`C:\\Program Files\\7-Zip\\${name}${ext}`);
      }
      candidates.push(name + ext);
    }
  }
  for (const c of candidates) {
    if (c.includes(path.sep) || c.includes('/')) {
      if (fs.existsSync(c)) {
        sevenZipBinary = c;
        return c;
      }
    }
  }
  // PATH 查找由 spawn 负责；这里只判断是否可用
  sevenZipBinary = '7z';
  return sevenZipBinary;
}

function run7z(bin: string, args: string[], expectStdout = true): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { windowsHide: true });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on('data', (c: Buffer) => out.push(c));
    child.stderr.on('data', (c: Buffer) => err.push(c));
    child.on('error', (e) => reject(new AppError('UNSUPPORTED_ARCHIVE', `7z 不可用：${e.message}`)));
    child.on('close', (code) => {
      if (code !== 0) {
        reject(new AppError('ARCHIVE_BROKEN', `7z 退出码 ${code}: ${Buffer.concat(err).toString('utf8').slice(0, 300)}`));
        return;
      }
      resolve(expectStdout ? Buffer.concat(out) : Buffer.alloc(0));
    });
  });
}

export async function list7zEntries(file: string, bin: string): Promise<ArchiveEntryInfo[]> {
  const key = cacheKey(file);
  const cached = listingCache.get(file);
  if (cached && cached.key === key && Date.now() - cached.at < LISTING_TTL_MS) return cached.entries;
  const out = await run7z(bin, ['l', '-slt', '-ba', file]);
  const text = out.toString('utf8');
  const entries: ArchiveEntryInfo[] = [];
  let current: Partial<ArchiveEntryInfo> | null = null;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('Path = ')) {
      if (current && current.name) entries.push({ name: current.name, size: current.size ?? 0, isDir: Boolean(current.isDir) });
      current = { name: line.slice(7), size: 0, isDir: false };
    } else if (line.startsWith('Size = ') && current) {
      current.size = Number(line.slice(7)) || 0;
    } else if (line.startsWith('Attributes = ') && current) {
      if (/\bD\b/.test(line.slice(13))) current.isDir = true;
    }
  }
  if (current && current.name) entries.push({ name: current.name, size: current.size ?? 0, isDir: Boolean(current.isDir) });
  const filtered = entries.filter((e) => e.name !== file && !e.name.endsWith('/'));
  listingCache.set(file, { key, entries: filtered, at: Date.now() });
  return filtered;
}

export async function read7zEntry(file: string, entryName: string, bin: string): Promise<Buffer> {
  return run7z(bin, ['x', '-so', file, entryName]);
}

/* --------------------------- 统一入口 --------------------------- */

export type ArchiveKind = 'zip' | 'cbz' | '7z' | 'cb7';

export async function listArchive(file: string, kind: ArchiveKind, sevenZipPath: string | null): Promise<ArchiveEntryInfo[]> {
  if (kind === 'zip' || kind === 'cbz') return listZipEntries(file);
  const bin = resolveSevenZip(sevenZipPath);
  if (!bin) throw new AppError('UNSUPPORTED_ARCHIVE', '未找到 7z 可执行文件，无法读取 .7z/.cb7');
  return list7zEntries(file, bin);
}

export async function readArchiveEntry(
  file: string,
  kind: ArchiveKind,
  entryName: string,
  sevenZipPath: string | null,
): Promise<Buffer> {
  if (kind === 'zip' || kind === 'cbz') return readZipEntry(file, entryName);
  const bin = resolveSevenZip(sevenZipPath);
  if (!bin) throw new AppError('UNSUPPORTED_ARCHIVE', '未找到 7z 可执行文件，无法读取 .7z/.cb7');
  return read7zEntry(file, entryName, bin);
}

export interface ArchiveStructure {
  /** 章节分组；无章节时为单组（key 为空串） */
  groups: { key: string; title: string; entries: ArchiveEntryInfo[] }[];
  /** 顶层散图（用于封面） */
  topImages: ArchiveEntryInfo[];
}

/** 从条目列表推断结构：单根目录剥层、多目录=章节、平铺=单本。 */
function isCoverEntry(name: string): boolean {
  return /(^|\/)cover\.[a-z0-9]+$/i.test(name);
}

export function analyzeArchiveEntries(entries: ArchiveEntryInfo[]): ArchiveStructure {
  const images = entries.filter((e) => !e.isDir && isImageFile(e.name));
  const topImages = images.filter((e) => !e.name.includes('/'));
  const nested = images.filter((e) => e.name.includes('/'));

  if (!nested.length) {
    return { groups: [{ key: '', title: '', entries: topImages.filter((e) => !isCoverEntry(e.name)) }], topImages };
  }

  // 是否所有嵌套图都在同一个根目录下
  const roots = new Set(nested.map((e) => e.name.slice(0, e.name.indexOf('/'))));
  if (roots.size === 1) {
    const root = [...roots][0] as string;
    const deeper = nested.filter((e) => e.name.slice(root.length + 1).includes('/'));
    if (!deeper.length) {
      // 单根目录：视为无章节（保留原始条目名，读取时才不会丢前缀）
      return {
        groups: [{ key: '', title: '', entries: nested.filter((e) => !isCoverEntry(e.name)) }],
        topImages,
      };
    }
  }

  // 多目录（或根下有子目录）：按“根/子目录”当章节
  const gmap = new Map<string, ArchiveEntryInfo[]>();
  for (const e of nested) {
    const idx = e.name.indexOf('/');
    const first = e.name.slice(0, idx);
    const rest = e.name.slice(idx + 1);
    // 如果是单根并且下面还有目录，则用第二层
    const key = roots.size === 1 ? rest.slice(0, rest.indexOf('/')) : first;
    if (!key) continue;
    if (!gmap.has(key)) gmap.set(key, []);
    gmap.get(key)!.push(e);
  }
  const groups = [...gmap.entries()].map(([key, list]) => ({ key, title: key, entries: list.filter((e) => !isCoverEntry(e.name)) }));
  if (!groups.length) {
    return { groups: [{ key: '', title: '', entries: images.filter((e) => !isCoverEntry(e.name)) }], topImages };
  }
  return { groups, topImages };
}
