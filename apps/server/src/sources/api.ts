import type { ComicChapters, ComicDetailsShape, ComicShape, ExploreLoadResult, VeneraConfigSource } from 'venera-runtime';
import { sourceUnsupported } from '../errors';
import type { MediaSigner } from '../media/sign';
import { compareNatural } from '../util';
import type { SourceRegistry } from './registry';
import type {
  ChapterDto,
  ComicCardDto,
  ComicInfoDto,
  ComicListDto,
  ExploreDto,
  SearchOptionDto,
  SettingsSchemaDto,
} from './types';

function absoluteUrl(url: string | undefined | null, base?: string): string {
  if (!url) return '';
  const u = url.trim();
  if (!u) return '';
  if (u.startsWith('data:')) return u;
  if (u.startsWith('//')) return `https:${u}`;
  if (/^https?:\/\//i.test(u)) return u;
  if (u.startsWith('/') && base) {
    try {
      return new URL(u, base).toString();
    } catch {
      return u;
    }
  }
  return u;
}

function toStringArray(value: unknown): string[] | undefined {
  if (!value) return undefined;
  if (Array.isArray(value)) return value.map((v) => String(v)).filter(Boolean);
  return undefined;
}

function isPlainRecord(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Map);
}

export class SourceApi {
  constructor(
    private readonly registry: SourceRegistry,
    private readonly signer: MediaSigner,
  ) {}

  private baseUrl(source: VeneraConfigSource): string | undefined {
    return source.url || undefined;
  }

  makeCard(sourceKey: string, raw: ComicShape, base?: string): ComicCardDto {
    const coverRaw = absoluteUrl(raw?.cover, base);
    return {
      sourceKey,
      id: String(raw?.id ?? ''),
      title: String(raw?.title ?? '未命名'),
      subtitle: raw?.subtitle ?? raw?.subTitle ?? undefined,
      cover: coverRaw ? this.signer.signImage(coverRaw, sourceKey) : '',
      tags: toStringArray(raw?.tags),
      maxPage: raw?.maxPage ?? undefined,
    };
  }

  private mapCards(sourceKey: string, list: unknown, base?: string): ComicCardDto[] {
    if (!Array.isArray(list)) return [];
    return list
      .filter((c): c is ComicShape => Boolean(c) && typeof c === 'object')
      .map((c) => this.makeCard(sourceKey, c, base));
  }

  /* ----------------------------- 发现页 ----------------------------- */

  async explorePages(key: string): Promise<{ index: number; title: string; type: string }[]> {
    return this.registry.call(key, 'explore.pages', (source) => {
      const pages = Array.isArray(source.explore) ? source.explore : [];
      if (!pages.length) throw sourceUnsupported('发现页');
      return pages.map((p, index) => ({
        index,
        title: p.title ?? `发现 ${index + 1}`,
        type: p.type ?? 'singlePageWithMultiPart',
      }));
    });
  }

  async get(key: string): Promise<VeneraConfigSource> {
    return this.registry.get(key);
  }

  async loadExplore(key: string, index: number, page: number | null, next: string | null): Promise<ExploreDto> {
    return this.registry.call(key, 'explore.load', async (source) => {
      const pages = Array.isArray(source.explore) ? source.explore : [];
      const target = pages[index];
      if (!target) throw sourceUnsupported('该发现页');
      const base = this.baseUrl(source);
      let result: ExploreLoadResult | { comics: ComicShape[]; next?: string | null };

      if (next && target.loadNext) {
        result = await target.loadNext(next);
        return {
          kind: 'comics',
          comics: this.mapCards(key, (result as { comics?: unknown })?.comics, base),
          maxPage: null,
          next: (result as { next?: string | null })?.next ?? null,
        };
      }
      if (!target.load) throw sourceUnsupported('该发现页的加载方法');
      if (target.type === 'multiPageComicList' && target.loadNext && page === null) {
        result = await target.loadNext(null);
        return {
          kind: 'comics',
          comics: this.mapCards(key, (result as { comics?: unknown })?.comics, base),
          maxPage: null,
          next: (result as { next?: string | null })?.next ?? null,
        };
      }
      result = await target.load(page);
      return this.normalizeExplore(key, result, base);
    });
  }

  private normalizeExplore(sourceKey: string, result: ExploreLoadResult, base?: string): ExploreDto {
    if (!result) return { kind: 'comics', comics: [], maxPage: 1, next: null };
    if (Array.isArray(result)) {
      const parts = (result as { title?: string; comics?: unknown }[]).map((p, i) => ({
        title: p?.title ?? `第 ${i + 1} 组`,
        comics: this.mapCards(sourceKey, p?.comics, base),
      }));
      return { kind: 'parts', parts };
    }
    const obj = result as { data?: unknown; comics?: unknown; maxPage?: number; next?: string | null; title?: string };
    if (Array.isArray(obj.data)) {
      const parts = obj.data.map((item, i) => {
        if (Array.isArray(item)) {
          return { title: obj.title ?? `第 ${i + 1} 组`, comics: this.mapCards(sourceKey, item, base) };
        }
        const part = item as { title?: string; comics?: unknown };
        return { title: part?.title ?? `第 ${i + 1} 组`, comics: this.mapCards(sourceKey, part?.comics, base) };
      });
      return { kind: 'parts', parts };
    }
    if (Array.isArray(obj.comics)) {
      return {
        kind: 'comics',
        comics: this.mapCards(sourceKey, obj.comics, base),
        maxPage: obj.maxPage ?? null,
        next: obj.next ?? null,
      };
    }
    const entries = Object.entries(obj as Record<string, unknown>).filter(([, v]) => Array.isArray(v));
    if (entries.length) {
      return {
        kind: 'parts',
        parts: entries.map(([title, comics]) => ({ title, comics: this.mapCards(sourceKey, comics, base) })),
      };
    }
    return { kind: 'comics', comics: [], maxPage: null, next: null };
  }

  /* ------------------------------ 搜索 ------------------------------ */

  async searchOptions(key: string): Promise<SearchOptionDto[]> {
    return this.registry.call(key, 'search.options', (source) => {
      const list = source.search?.optionList;
      if (!Array.isArray(list)) return [];
      return list.map((opt) => ({
        label: opt.label ?? '选项',
        type: opt.type ?? 'select',
        options: Array.isArray(opt.options) ? opt.options.map(String) : [],
        default: (opt.default ?? null) as string | string[] | null,
      }));
    });
  }

  async search(key: string, keyword: string, options: string[], page: number, next: string | null): Promise<ComicListDto> {
    return this.registry.call(key, 'search', async (source) => {
      const base = this.baseUrl(source);
      if (next && source.search?.loadNext) {
        const res = await source.search.loadNext(keyword, options, next);
        return { comics: this.mapCards(key, res?.comics, base), maxPage: null, next: res?.next ?? null };
      }
      if (!source.search?.load) throw sourceUnsupported('搜索');
      const res = await source.search.load(keyword, options, page);
      return {
        comics: this.mapCards(key, res?.comics, base),
        maxPage: res?.maxPage ?? null,
        next: (res as { next?: string | null })?.next ?? null,
      };
    });
  }

  /* ------------------------------ 详情 ------------------------------ */

  async loadComic(key: string, comicId: string): Promise<ComicInfoDto> {
    return this.registry.call(key, 'comic.loadInfo', async (source) => {
      if (!source.comic?.loadInfo) throw sourceUnsupported('漫画详情');
      const base = this.baseUrl(source);
      const info = (await source.comic.loadInfo(comicId)) as ComicDetailsShape;
      const chapters = this.normalizeChapters(info?.chapters);
      const tags: Record<string, string[]> = {};
      const rawTags = info?.tags;
      if (rawTags instanceof Map) {
        for (const [k, v] of rawTags) tags[String(k)] = Array.isArray(v) ? v.map(String) : [];
      } else if (rawTags && typeof rawTags === 'object') {
        for (const [k, v] of Object.entries(rawTags as Record<string, unknown>)) {
          if (Array.isArray(v)) tags[k] = v.map(String);
          else if (typeof v === 'string') tags[k] = [v];
        }
      }
      const coverRaw = absoluteUrl(info?.cover, base);
      return {
        comic: {
          sourceKey: key,
          id: comicId,
          title: info?.title ?? '未命名',
          subtitle: info?.subtitle ?? info?.subTitle ?? undefined,
          cover: coverRaw ? this.signer.signImage(coverRaw, key) : '',
          coverRaw,
          description: info?.description ?? undefined,
          tags,
          uploader: info?.uploader ?? undefined,
          updateTime: info?.updateTime ?? undefined,
          url: info?.url ?? undefined,
        },
        chapters,
      };
    });
  }

  normalizeChapters(chapters: ComicChapters | null | undefined): ChapterDto[] {
    if (!chapters) return [];
    const out: ChapterDto[] = [];
    const push = (id: string, title: string, group: string | null): void => {
      out.push({ id, title: title || id, index: 0, group });
    };
    if (chapters instanceof Map) {
      for (const [k, v] of chapters) {
        if (v instanceof Map) {
          for (const [id, title] of v) push(String(id), String(title), String(k));
        } else if (isPlainRecord(v)) {
          for (const [id, title] of Object.entries(v as Record<string, string>)) push(id, String(title), String(k));
        } else {
          push(String(k), String(v), null);
        }
      }
    } else if (isPlainRecord(chapters)) {
      for (const [k, v] of Object.entries(chapters as Record<string, unknown>)) {
        if (v && typeof v === 'object') {
          for (const [id, title] of Object.entries(v as Record<string, string>)) push(id, String(title), k);
        } else {
          push(k, String(v), null);
        }
      }
    }
    const seen = new Set<string>();
    const unique = out.filter((c) => (seen.has(c.id) ? false : (seen.add(c.id), true)));
    unique.forEach((c, i) => {
      c.index = i;
    });
    return unique;
  }

  sortChaptersByTitle(list: ChapterDto[]): ChapterDto[] {
    return [...list].sort((a, b) => compareNatural(a.title, b.title));
  }

  /* ------------------------------ 章节 ------------------------------ */

  async loadEp(key: string, comicId: string, chapterId: string | null): Promise<string[]> {
    return this.registry.call(key, 'comic.loadEp', async (source) => {
      if (!source.comic?.loadEp) throw sourceUnsupported('章节图片列表');
      const res = await source.comic.loadEp(comicId, chapterId);
      const images = Array.isArray(res?.images) ? res.images : [];
      const base = this.baseUrl(source);
      return images.map((u) => absoluteUrl(String(u), base)).filter(Boolean);
    });
  }

  async imageConfig(key: string, url: string, comicId: string, chapterId: string | null) {
    return this.registry.call(key, 'comic.onImageLoad', async (source) => {
      if (!source.comic?.onImageLoad) return { url };
      const cfg = await source.comic.onImageLoad(url, comicId, chapterId);
      if (!cfg || typeof cfg !== 'object') return { url };
      return cfg;
    });
  }

  async thumbnailConfig(key: string, url: string) {
    return this.registry.call(key, 'comic.onThumbnailLoad', async (source) => {
      if (!source.comic?.onThumbnailLoad) return { url };
      const cfg = await source.comic.onThumbnailLoad(url);
      if (!cfg || typeof cfg !== 'object') return { url };
      return cfg;
    });
  }

  async loadThumbnails(key: string, comicId: string, next: string | null) {
    return this.registry.call(key, 'comic.loadThumbnails', async (source) => {
      if (!source.comic?.loadThumbnails) throw sourceUnsupported('缩略图列表');
      const base = this.baseUrl(source);
      const res = await source.comic.loadThumbnails(comicId, next);
      const list = Array.isArray(res?.thumbnails) ? res.thumbnails : [];
      return {
        thumbnails: list.map((u) => this.signer.signImage(absoluteUrl(String(u), base), key)),
        next: res?.next ?? null,
      };
    });
  }

  /* ------------------------------ 账户 ------------------------------ */

  async loginWithPassword(key: string, account: string, password: string): Promise<void> {
    await this.registry.call(key, 'account.login', async (source) => {
      if (!source.account?.login) throw sourceUnsupported('账号密码登录');
      await source.account.login(account, password);
      return null;
    });
  }

  async loginWithCookies(key: string, values: string[]): Promise<boolean> {
    return this.registry.call(key, 'account.loginWithCookies', async (source) => {
      const cfg = source.account?.loginWithCookies;
      if (!cfg) throw sourceUnsupported('Cookie 登录');
      const ok = await cfg.validate(values);
      return Boolean(ok);
    });
  }

  async logout(key: string): Promise<void> {
    await this.registry.call(key, 'account.logout', async (source) => {
      if (!source.account?.logout) {
        source.deleteData('account');
        return null;
      }
      await source.account.logout();
      return null;
    });
  }

  async accountInfo(key: string) {
    return this.registry.call(key, 'account.info', (source) => ({
      registerWebsite: source.account?.registerWebsite ?? null,
      cookieFields: source.account?.loginWithCookies?.fields ?? null,
      hasWebviewLogin: Boolean(source.account?.loginWithWebview),
    }));
  }

  async settingsSchema(key: string): Promise<SettingsSchemaDto | null> {
    return this.registry.call(key, 'settings', (source) => {
      const settings = source.settings;
      if (!settings) return null;
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(settings)) {
        if (v && typeof v === 'object' && v.type !== 'callback') out[k] = v;
      }
      return out as SettingsSchemaDto;
    });
  }

  async loadSetting(key: string, settingKey: string): Promise<unknown> {
    return this.registry.call(key, 'settings.load', (source) => source.loadSetting(settingKey));
  }
}
