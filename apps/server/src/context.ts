import type { AppConfig } from './config';
import type { DB } from './db';
import type { EventHub } from './events';
import type { SessionStore, LoginRateLimiter } from './auth';
import type { SourceRegistry } from './sources/registry';
import type { SourceApi } from './sources/api';
import type { SourceUiBridge } from './sources/ui-bridge';
import type { ChapterPageCache } from './media/pages';
import type { MediaService } from './media/image';
import type { MediaSigner } from './media/sign';
import type { FileCache } from './media/cache';
import type { LocalLibrary } from './local/scanner';
import type { DownloadManager } from './download/manager';
import type { SettingsStore } from './settings';

export interface AppContext {
  cfg: AppConfig;
  db: DB;
  hub: EventHub;
  startedAt: number;
  version: string;
  sessions: SessionStore;
  limiter: LoginRateLimiter;
  uiBridge: SourceUiBridge;
  registry: SourceRegistry;
  sourceApi: SourceApi;
  chapterCache: ChapterPageCache;
  media: MediaService;
  signer: MediaSigner;
  imageCache: FileCache;
  thumbCache: FileCache;
  library: LocalLibrary;
  downloads: DownloadManager;
  settings: SettingsStore;
  passwordHash: string;
}
