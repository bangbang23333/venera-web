/**
 * 与后端 API（docs/API.md）一一对应的类型定义。
 * 任何字段变化都必须与 apps/server 同步。
 */

export type UnixMs = number;

export interface ApiErrorBody {
  error: { code: string; message: string; details?: unknown };
}

export interface Paged<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

/* ---------------- auth ---------------- */

export interface LoginResponse {
  ok: true;
  expiresAt: UnixMs;
}

export interface SessionResponse {
  authenticated: boolean;
  expiresAt?: UnixMs;
  basePath?: string;
}

/* ---------------- system ---------------- */

export interface RootInfo {
  id: string;
  label: string;
  path: string;
  writable: boolean;
  enabled: boolean;
  comicCount: number;
  lastScanAt: UnixMs | null;
}

export interface SystemInfo {
  version: string;
  node: string;
  startedAt: UnixMs;
  basePath: string;
  dataDir: string;
  webDir: string | null;
  runtime: { sourcesLoaded: number; sourcesFailed: number };
  roots: RootInfo[];
  cache: { thumbsBytes: number; imagesBytes: number; otherBytes: number };
  library: { comics: number; chapters: number; libraryItems: number; progress: number };
}

export type ReaderMode =
  | 'galleryLeftToRight'
  | 'galleryRightToLeft'
  | 'galleryTopToBottom'
  | 'continuousTopToBottom'
  | 'continuousLeftToRight'
  | 'continuousRightToLeft';

export interface ReaderSettings {
  mode: ReaderMode;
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

export interface Settings {
  reader: ReaderSettings;
  appearance: { theme: 'system' | 'light' | 'dark'; accent: string };
  library: { sort: string; view: 'grid' | 'list' };
  downloads: { concurrency: number; autoStart: boolean };
  basePath: string;
}

export interface LogLine {
  time: UnixMs;
  level: 'info' | 'warning' | 'error';
  source: string;
  message: string;
}

/* ---------------- sources ---------------- */

export interface SourceCapabilities {
  search: boolean;
  explore: boolean;
  account: boolean;
  cookiesLogin: boolean;
  webviewLogin: boolean;
  settings: boolean;
  archive: boolean;
  favorite: boolean;
}

export interface SourceInfo {
  key: string;
  name: string;
  version: string;
  url: string;
  enabled: boolean;
  isLogged: boolean;
  lastError: string | null;
  capabilities: SourceCapabilities;
  importedAt: UnixMs;
}

export interface ComicCard {
  sourceKey: string;
  id: string;
  title: string;
  subtitle?: string;
  cover: string;
  tags?: string[];
  maxPage?: number;
}

export interface ComicChapter {
  id: string;
  title: string;
  index: number;
  group?: string | null;
  downloaded?: boolean;
  localComicId?: number | null;
  localChapterKey?: string | null;
  read?: boolean;
}

export interface ProgressInfo {
  chapterId: string | null;
  chapterIndex: number | null;
  page: number;
  totalPages: number | null;
  readChapters: string[];
  updatedAt: UnixMs;
}

export interface ComicDetailResponse {
  comic: {
    sourceKey: string;
    id: string;
    title: string;
    subtitle?: string;
    cover: string;
    description?: string;
    tags: Record<string, string[]>;
    uploader?: string;
    updateTime?: string;
    url?: string;
  };
  chapters: ComicChapter[];
  inLibrary: boolean;
  libraryItemId: number | null;
  progress: ProgressInfo | null;
}

export interface SourceDetail {
  key: string;
  name: string;
  version: string;
  url: string;
  capabilities: SourceCapabilities;
  isLogged: boolean;
  account: {
    registerWebsite: string | null;
    cookieFields: string[] | null;
    hasWebviewLogin: boolean;
  };
  explorePages: { index: number; title: string; type: string }[];
  searchOptions: SearchOption[];
  settingsSchema: Record<string, SettingDefinition> | null;
}

export interface SearchOption {
  label: string;
  type: 'select' | 'multi-select' | 'dropdown';
  options: string[];
  default: string | string[] | null;
}

export type SettingDefinition =
  | { type: 'select'; title: string; options: { value: string | number; text?: string }[]; default?: string | number }
  | { type: 'switch'; title: string; default?: boolean }
  | { type: 'input'; title: string; default?: string }
  | { type: 'callback'; title: string; buttonText?: string };

export type ExploreResult =
  | { kind: 'parts'; parts: { title: string; comics: ComicCard[] }[] }
  | { kind: 'comics'; comics: ComicCard[]; maxPage: number | null; next: string | null };

export interface ComicListResult {
  comics: ComicCard[];
  maxPage: number | null;
  next: string | null;
}

export interface PagesResponse {
  chapterId: string | null;
  count: number;
  pages: { index: number; src: string }[];
}

/* ---------------- local library ---------------- */

export interface LocalComicCard {
  id: number;
  rootId: string;
  title: string;
  subtitle: string;
  tags: string[];
  cover: string;
  hasChapters: boolean;
  chapterCount: number;
  pageCount: number | null;
  kind: 'dir' | 'archive';
  archiveFormat: string | null;
  sizeBytes: number;
  mtime: UnixMs;
  sourceKey: string | null;
  comicId: string | null;
  missing: boolean;
  progress: { chapterId: string | null; page: number; totalPages: number | null } | null;
}

export interface LocalChapter {
  key: string;
  title: string;
  index: number;
  pageCount: number | null;
}

export interface LocalComicDetail extends LocalComicCard {
  chapters: LocalChapter[];
}

export interface ScanJob {
  jobId: string;
  rootId: string;
  status: 'running' | 'done' | 'error';
  scanned: number;
  total: number;
  added: number;
  updated: number;
  removed: number;
  unchanged: number;
  errors: { path: string; error: string }[];
  startedAt: UnixMs;
  finishedAt: UnixMs | null;
}

/* ---------------- library ---------------- */

export interface LibraryItem {
  id: number;
  sourceKey: string;
  comicId: string;
  title: string;
  subtitle: string;
  cover: string;
  tags: string[];
  categoryId: number | null;
  sortOrder: number;
  addedAt: UnixMs;
  lastReadAt: UnixMs | null;
  progress: { chapterId: string | null; page: number; totalPages: number | null } | null;
}

export interface Category {
  id: number;
  name: string;
  sortOrder: number;
  count: number;
}

/* ---------------- history ---------------- */

export interface HistoryItem {
  sourceKey: string;
  comicId: string;
  title: string;
  subtitle: string;
  cover: string;
  chapterId: string | null;
  chapterIndex: number | null;
  page: number;
  totalPages: number | null;
  updatedAt: UnixMs;
}

/* ---------------- downloads ---------------- */

export type DownloadStatus = 'queued' | 'running' | 'paused' | 'error' | 'done' | 'canceled';

export interface DownloadTask {
  id: number;
  sourceKey: string;
  comicId: string;
  title: string;
  cover: string | null;
  rootId: string;
  status: DownloadStatus;
  chaptersTotal: number;
  chaptersDone: number;
  pagesTotal: number;
  pagesDone: number;
  speedBytesPerSec: number;
  error: string | null;
  targetPath: string | null;
  createdAt: UnixMs;
  startedAt: UnixMs | null;
  finishedAt: UnixMs | null;
  updatedAt: UnixMs;
}

export interface DownloadChapter {
  chapterId: string;
  title: string;
  index: number;
  status: 'pending' | 'running' | 'done' | 'error' | 'skipped';
  pagesTotal: number | null;
  pagesDone: number;
  error: string | null;
}

export interface DownloadTaskDetail extends DownloadTask {
  chapters: DownloadChapter[];
}

/* ---------------- SSE ---------------- */

export type ServerEvent =
  | { type: 'hello'; data: { serverTime: UnixMs; version: string } }
  | { type: 'ping'; data: Record<string, never> }
  | {
      type: 'download.updated';
      data: {
        taskId: number;
        status: DownloadStatus;
        chaptersDone: number;
        chaptersTotal: number;
        pagesDone: number;
        pagesTotal: number;
        speed: number;
      };
    }
  | { type: 'download.chapter'; data: { taskId: number; chapterId: string; status: string } }
  | { type: 'download.finished'; data: { taskId: number; status: DownloadStatus } }
  | { type: 'scan.progress'; data: { jobId: string; scanned: number; total: number } }
  | { type: 'library.changed'; data: { reason: string } }
  | {
      type: 'source.ui';
      data: {
        requestId: string;
        kind: 'message' | 'dialog' | 'input' | 'select' | 'loading' | 'url';
        payload: SourceUiPayload;
      };
    }
  | { type: 'source.ui.done'; data: { requestId: string } };

export interface SourceUiPayload {
  text?: string;
  title?: string;
  content?: string;
  actions?: { text: string; style?: 'text' | 'filled' | 'danger' }[];
  image?: string | null;
  error?: string;
  options?: string[];
  initialIndex?: number;
  id?: number;
  cancelable?: boolean;
  url?: string;
}
