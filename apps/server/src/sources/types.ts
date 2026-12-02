import type { ComicChapters, SettingsMap, VeneraConfigSource } from 'venera-runtime';

export type { VeneraConfigSource, ComicChapters, SettingsMap };

export interface ComicCardDto {
  sourceKey: string;
  id: string;
  title: string;
  subtitle?: string;
  cover: string;
  tags?: string[];
  maxPage?: number;
}

export interface ChapterDto {
  id: string;
  title: string;
  index: number;
  group: string | null;
  downloaded?: boolean;
  localComicId?: number | null;
  localChapterKey?: string | null;
  read?: boolean;
}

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

export interface SourceInfoDto {
  key: string;
  name: string;
  version: string;
  url: string;
  enabled: boolean;
  isLogged: boolean;
  lastError: string | null;
  capabilities: SourceCapabilities;
  importedAt: number;
}

export interface SearchOptionDto {
  label: string;
  type: 'select' | 'multi-select' | 'dropdown';
  options: string[];
  default: string | string[] | null;
}

export type SettingsSchemaDto = SettingsMap;

export interface ComicListDto {
  comics: ComicCardDto[];
  maxPage: number | null;
  next: string | null;
}

export type ExploreDto =
  | { kind: 'parts'; parts: { title: string; comics: ComicCardDto[] }[] }
  | { kind: 'comics'; comics: ComicCardDto[]; maxPage: number | null; next: string | null };

export interface ComicInfoDto {
  comic: {
    sourceKey: string;
    id: string;
    title: string;
    subtitle?: string;
    cover: string;
    coverRaw: string;
    description?: string;
    tags: Record<string, string[]>;
    uploader?: string;
    updateTime?: string;
    url?: string;
  };
  chapters: ChapterDto[];
}
