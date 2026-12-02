import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { dirSize } from '../util';

/** 简单的磁盘 LRU 缓存：按字节上限清理最久未使用的文件。 */
export class FileCache {
  private total: number | null = null;
  private lastAccess = new Map<string, number>();

  constructor(
    readonly dir: string,
    private readonly maxBytes: number,
  ) {
    fs.mkdirSync(dir, { recursive: true });
  }

  private pathFor(key: string): string {
    const hash = crypto.createHash('sha256').update(key).digest('hex');
    return path.join(this.dir, hash.slice(0, 2), hash);
  }

  private ensureDir(file: string): void {
    fs.mkdirSync(path.dirname(file), { recursive: true });
  }

  get(key: string): Buffer | null {
    const file = this.pathFor(key);
    try {
      const stat = fs.statSync(file);
      // 触碰 mtime 以实现近似 LRU
      const now = Date.now();
      if (now - stat.mtimeMs > 60 * 60 * 1000) {
        try {
          fs.utimesSync(file, new Date(now), new Date(now));
        } catch {
          /* ignore */
        }
      }
      this.lastAccess.set(file, now);
      return fs.readFileSync(file);
    } catch {
      return null;
    }
  }

  has(key: string): boolean {
    try {
      fs.statSync(this.pathFor(key));
      return true;
    } catch {
      return false;
    }
  }

  set(key: string, data: Buffer): void {
    const file = this.pathFor(key);
    this.ensureDir(file);
    fs.writeFileSync(file, data);
    if (this.total !== null) this.total += data.length;
    this.evictIfNeeded();
  }

  bytes(): number {
    if (this.total === null) this.total = dirSize(this.dir);
    return this.total;
  }

  private evictIfNeeded(): void {
    const total = this.bytes();
    if (total <= this.maxBytes) return;
    const files: { file: string; size: number; mtime: number }[] = [];
    const stack = [this.dir];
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
        if (e.isDirectory()) stack.push(full);
        else {
          try {
            const st = fs.statSync(full);
            files.push({ file: full, size: st.size, mtime: st.mtimeMs });
          } catch {
            /* ignore */
          }
        }
      }
    }
    files.sort((a, b) => a.mtime - b.mtime);
    let remaining = total;
    for (const f of files) {
      if (remaining <= this.maxBytes * 0.9) break;
      try {
        fs.unlinkSync(f.file);
        remaining -= f.size;
      } catch {
        /* ignore */
      }
    }
    this.total = null;
  }

  clear(): number {
    const before = this.bytes();
    fs.rmSync(this.dir, { recursive: true, force: true });
    fs.mkdirSync(this.dir, { recursive: true });
    this.total = 0;
    return before;
  }
}
