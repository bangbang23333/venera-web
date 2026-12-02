import type { DB } from './db';
import { validation } from './errors';

export interface ReaderSettings {
  mode:
    | 'galleryLeftToRight'
    | 'galleryRightToLeft'
    | 'galleryTopToBottom'
    | 'continuousTopToBottom'
    | 'continuousLeftToRight'
    | 'continuousRightToLeft';
  tapToTurnPages: boolean;
  reverseTapZones: boolean;
  pageAnimation: boolean;
  preloadCount: number;
  singleFirstPage: boolean;
  splitWideImages: 'off' | 'auto' | 'always';
  splitThreshold: number;
  nightMode: boolean;
  continuousAcrossChapters: boolean;
  showPageNumber: boolean;
  keepScreenAwake: boolean;
}

export interface AppSettings {
  reader: ReaderSettings;
  appearance: { theme: 'system' | 'light' | 'dark'; accent: string };
  library: { sort: string; view: 'grid' | 'list' };
  downloads: { concurrency: number; autoStart: boolean };
}

export const DEFAULT_SETTINGS: AppSettings = {
  reader: {
    mode: 'galleryRightToLeft',
    tapToTurnPages: true,
    reverseTapZones: false,
    pageAnimation: true,
    preloadCount: 4,
    singleFirstPage: false,
    splitWideImages: 'auto',
    splitThreshold: 1.2,
    nightMode: false,
    continuousAcrossChapters: false,
    showPageNumber: true,
    keepScreenAwake: false,
  },
  appearance: { theme: 'system', accent: 'violet' },
  library: { sort: 'added_desc', view: 'grid' },
  downloads: { concurrency: 4, autoStart: true },
};

const READER_MODES = new Set([
  'galleryLeftToRight',
  'galleryRightToLeft',
  'galleryTopToBottom',
  'continuousTopToBottom',
  'continuousLeftToRight',
  'continuousRightToLeft',
]);

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

/** 深合并：只接受已知结构中的键（未知键保留在库中但不外泄）。 */
function mergeDeep<T extends Record<string, unknown>>(base: T, patch: unknown): T {
  if (!isPlainObject(patch)) return base;
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    if (!(k in base)) continue;
    const baseValue = (base as Record<string, unknown>)[k];
    if (isPlainObject(baseValue) && isPlainObject(v)) {
      out[k] = mergeDeep(baseValue as Record<string, unknown>, v);
    } else if (typeof baseValue === typeof v && v !== null) {
      out[k] = v;
    } else if (v === null && typeof baseValue === 'string') {
      out[k] = v;
    }
  }
  return out as T;
}

export class SettingsStore {
  constructor(
    private readonly db: DB,
    private readonly basePath: string,
  ) {}

  private readRow(key: string): unknown {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
    if (!row) return undefined;
    try {
      return JSON.parse(row.value);
    } catch {
      return undefined;
    }
  }

  get(): AppSettings & { basePath: string } {
    const stored = this.readRow('app') as Partial<AppSettings> | undefined;
    const merged = stored ? mergeDeep(DEFAULT_SETTINGS as unknown as Record<string, unknown>, stored) : { ...DEFAULT_SETTINGS };
    const settings = merged as unknown as AppSettings;
    // 合法性兜底
    if (!READER_MODES.has(settings.reader.mode)) settings.reader.mode = DEFAULT_SETTINGS.reader.mode;
    settings.reader.preloadCount = Math.min(12, Math.max(0, Number(settings.reader.preloadCount) || 4));
    settings.reader.splitThreshold = Math.min(4, Math.max(0.5, Number(settings.reader.splitThreshold) || 1.2));
    if (!['off', 'auto', 'always'].includes(settings.reader.splitWideImages)) settings.reader.splitWideImages = 'auto';
    if (!['system', 'light', 'dark'].includes(settings.appearance.theme)) settings.appearance.theme = 'system';
    if (!['grid', 'list'].includes(settings.library.view)) settings.library.view = 'grid';
    settings.downloads.concurrency = Math.min(8, Math.max(1, Number(settings.downloads.concurrency) || 4));
    return { ...settings, basePath: this.basePath };
  }

  patch(patch: unknown): AppSettings & { basePath: string } {
    if (!isPlainObject(patch)) throw validation('设置必须是对象');
    const current = this.get();
    const { basePath: _drop, ...currentSettings } = current;
    const merged = mergeDeep(currentSettings as unknown as Record<string, unknown>, patch) as unknown as AppSettings;
    this.db
      .prepare(
        'INSERT INTO settings(key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
      )
      .run('app', JSON.stringify(merged), Date.now());
    // 下载并发即时生效
    return this.get();
  }

  downloadConcurrency(fallback: number): number {
    const settings = this.get();
    return settings.downloads.concurrency || fallback;
  }
}
