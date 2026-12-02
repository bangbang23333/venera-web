import fs from 'node:fs';
import path from 'node:path';
import { detectImageType, findValidDirectoryName, getChapterDirectoryName, resolveInside, sanitizeFileName } from '../util';

export const MARKER_FILE = '.venera-web.json';

export interface ComicMarker {
  sourceKey: string;
  comicId: string;
  title: string;
  createdAt: number;
}

/**
 * 复刻 Venera 的落盘规则：
 * - 漫画目录：sanitizeFileName(title)（80 字符截断，非法字符→空格，重名加 (n)）
 * - 章节目录：getChapterDirectoryName(chapterId)（非法字符→_）
 * - 封面：cover.<ext>
 * - 页面：<index>.<ext>（index 从 0 开始，先写 .part-<index> 再 rename）
 */
export class LibraryWriter {
  private readonly reserved = new Set<string>();

  constructor(private readonly sevenZipPath: string | null = null) {}

  resolveComicDir(rootPath: string, title: string, marker: ComicMarker): { dirName: string; fullPath: string } {
    const desired = sanitizeFileName(title, 80);
    const candidate = path.join(rootPath, desired);
    const markerPath = path.join(candidate, MARKER_FILE);

    // 已存在同目录：只有标记一致（同源同漫画）才复用
    if (fs.existsSync(candidate) && fs.existsSync(markerPath)) {
      try {
        const existing = JSON.parse(fs.readFileSync(markerPath, 'utf8')) as ComicMarker;
        if (existing.sourceKey === marker.sourceKey && existing.comicId === marker.comicId) {
          return { dirName: desired, fullPath: candidate };
        }
      } catch {
        /* 标记损坏，按重名处理 */
      }
    } else if (fs.existsSync(candidate)) {
      const entries = fs.readdirSync(candidate).filter((n) => n !== MARKER_FILE);
      if (entries.length === 0) {
        return { dirName: desired, fullPath: candidate };
      }
      // 无标记但已有内容：判断是否同一本（存在 cover.* 且章节目录名匹配即可复用）
      const markerFallback = this.sameShape(candidate, marker);
      if (markerFallback) return { dirName: desired, fullPath: candidate };
    }

    const dirName = findValidDirectoryName(rootPath, desired, this.reserved);
    const fullPath = resolveInside(rootPath, dirName);
    fs.mkdirSync(fullPath, { recursive: true });
    return { dirName, fullPath };
  }

  private sameShape(dirPath: string, _marker: ComicMarker): boolean {
    try {
      const entries = fs.readdirSync(dirPath);
      return entries.some((n) => n.toLowerCase().startsWith('cover.'));
    } catch {
      return false;
    }
  }

  reserve(dirName: string): void {
    this.reserved.add(dirName.toLowerCase());
  }

  writeMarker(comicDir: string, marker: ComicMarker): void {
    try {
      fs.writeFileSync(path.join(comicDir, MARKER_FILE), JSON.stringify(marker, null, 2), 'utf8');
    } catch {
      /* 标记失败不影响下载 */
    }
  }

  chapterDir(comicDir: string, chapterId: string | null, hasChapters: boolean): string {
    if (!hasChapters) return comicDir;
    const name = getChapterDirectoryName(chapterId ?? '');
    const dir = resolveInside(comicDir, name || '_');
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  /** 已下载的页索引（用于断点续传/去重）。 */
  existingPageIndexes(dir: string): Set<number> {
    const set = new Set<number>();
    let names: string[] = [];
    try {
      names = fs.readdirSync(dir);
    } catch {
      return set;
    }
    for (const name of names) {
      const m = /^(\d+)\.(jpg|jpeg|png|webp|gif|bmp|avif|tiff|heic)$/i.exec(name);
      if (m) set.add(Number(m[1]));
    }
    return set;
  }

  hasCover(comicDir: string): boolean {
    try {
      return fs.readdirSync(comicDir).some((n) => /^cover\.[a-z0-9]+$/i.test(n));
    } catch {
      return false;
    }
  }

  private tempPathFor(dir: string, index: number): string {
    return path.join(dir, `.part-${index}`);
  }

  /**
   * 原子写入一页：先写 `.part-<index>` 再 rename 为 `<index>.<ext>`。
   * Venera 忽略 `.` 开头的文件，因此不会被读到半成品。
   */
  writePage(dir: string, index: number, bytes: Buffer): string {
    const detected = detectImageType(bytes);
    const ext = detected.ext === 'bin' ? 'jpg' : detected.ext;
    const temp = this.tempPathFor(dir, index);
    const target = path.join(dir, `${index}.${ext}`);
    fs.writeFileSync(temp, bytes);
    if (fs.existsSync(target)) fs.unlinkSync(target);
    fs.renameSync(temp, target);
    return target;
  }

  writeCover(comicDir: string, bytes: Buffer): string {
    const detected = detectImageType(bytes);
    const ext = detected.ext === 'bin' ? 'jpg' : detected.ext;
    const target = path.join(comicDir, `cover.${ext}`);
    const temp = path.join(comicDir, '.part-cover');
    fs.writeFileSync(temp, bytes);
    if (fs.existsSync(target)) fs.unlinkSync(target);
    fs.renameSync(temp, target);
    return target;
  }

  cleanupTemp(dir: string): void {
    try {
      for (const name of fs.readdirSync(dir)) {
        if (name.startsWith('.part-')) {
          try {
            fs.unlinkSync(path.join(dir, name));
          } catch {
            /* ignore */
          }
        }
      }
    } catch {
      /* ignore */
    }
  }

  /** 删除任务目标目录（需显式确认）。 */
  removeComicDir(rootPath: string, dirName: string): void {
    const full = resolveInside(rootPath, dirName);
    fs.rmSync(full, { recursive: true, force: true });
  }
}
