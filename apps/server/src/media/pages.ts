import type { SourceApi } from '../sources/api';

interface CachedChapter {
  images: string[];
  at: number;
}

/** 绔犺妭鍥剧墖 URL 鍒楄〃鍐呭瓨缂撳瓨锛堥粯璁?10 鍒嗛挓锛夈€?*/
export class ChapterPageCache {
  private map = new Map<string, CachedChapter>();

  constructor(
    private readonly sourceApi: SourceApi,
    private readonly ttlMs = 10 * 60 * 1000,
    private readonly maxEntries = 500,
  ) {}

  private key(sourceKey: string, comicId: string, chapterId: string | null): string {
    return `${sourceKey}|${comicId}|${chapterId ?? ""}`;
  }

  peek(sourceKey: string, comicId: string, chapterId: string | null): string[] | null {
    const entry = this.map.get(this.key(sourceKey, comicId, chapterId));
    if (!entry) return null;
    if (Date.now() - entry.at > this.ttlMs) {
      this.map.delete(this.key(sourceKey, comicId, chapterId));
      return null;
    }
    return entry.images;
  }

  async get(sourceKey: string, comicId: string, chapterId: string | null, force = false): Promise<string[]> {
    if (!force) {
      const hit = this.peek(sourceKey, comicId, chapterId);
      if (hit) return hit;
    }
    const images = await this.sourceApi.loadEp(sourceKey, comicId, chapterId);
    this.map.set(this.key(sourceKey, comicId, chapterId), { images, at: Date.now() });
    if (this.map.size > this.maxEntries) {
      const oldest = [...this.map.entries()].sort((a, b) => a[1].at - b[1].at)[0];
      if (oldest) this.map.delete(oldest[0]);
    }
    return images;
  }

  invalidate(sourceKey: string, comicId: string, chapterId: string | null): void {
    this.map.delete(this.key(sourceKey, comicId, chapterId));
  }

  clear(): void {
    this.map.clear();
  }
}
