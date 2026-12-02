import { useCallback, useEffect, useMemo, useState } from 'react';
import { useComicDetail, useLocalComic, useLocalPages, useOnlinePages, usePatchSettings, useSettings } from '../../api/queries';
import type { ReaderMode, ReaderSettings } from '../../api/types';
import type { ReaderOverrides } from '../../lib/stores';
import { clearReaderOverride, setReaderOverride, useReaderOverrides } from '../../lib/stores';

export interface ReaderChapterEntry {
  id: string;
  title: string;
  index: number;
}

export interface ReaderDataState {
  isLocal: boolean;
  loading: boolean;
  error: unknown;
  title: string;
  subtitle: string;
  cover: string;
  chapters: ReaderChapterEntry[];
  chapterId: string;
  chapterIndex: number;
  chapter: ReaderChapterEntry | null;
  nextChapter: ReaderChapterEntry | null;
  prevChapter: ReaderChapterEntry | null;
  pages: { index: number; src: string }[];
  pagesLoading: boolean;
  pagesError: unknown;
  resumePage: number;
  readChapters: string[];
  setChapter: (id: string) => void;
  reloadPages: () => void;
  reloadChapter: () => void;
}

export interface ReaderQueryParams {
  sourceKey: string;
  comicId: string;
  chapterParam: string | null;
}

const ALL_CHAPTER: ReaderChapterEntry = { id: '', title: '全册', index: 0 };

/** 阅读器数据聚合：章节列表、当前章节页列表、恢复位置。 */
export function useReaderData(params: ReaderQueryParams): ReaderDataState {
  const { sourceKey, comicId, chapterParam } = params;
  const isLocal = sourceKey === 'local';
  const localIdRaw = isLocal ? Number(comicId) : null;
  const localId = localIdRaw !== null && Number.isFinite(localIdRaw) ? localIdRaw : null;

  const online = useComicDetail(isLocal ? null : sourceKey || null, isLocal ? null : comicId || null);
  const local = useLocalComic(localId);

  const [chapterId, setChapterIdState] = useState<string | null>(null);

  // URL 里漫画/章节变化时，重新按参数解析当前章节。
  useEffect(() => {
    setChapterIdState(null);
  }, [chapterParam, comicId, sourceKey]);

  const chapters = useMemo<ReaderChapterEntry[]>(() => {
    if (isLocal) {
      const list = local.data?.chapters ?? [];
      if (list.length === 0) return local.data ? [ALL_CHAPTER] : [];
      return list.map((chapter) => ({ id: chapter.key ?? '', title: chapter.title, index: chapter.index }));
    }
    return (online.data?.chapters ?? []).map((chapter) => ({
      id: chapter.id,
      title: chapter.title,
      index: chapter.index,
    }));
  }, [isLocal, local.data, online.data]);

  const serverChapterId = isLocal
    ? (local.data?.progress?.chapterId ?? null)
    : (online.data?.progress?.chapterId ?? null);

  const resolvedChapterId = useMemo(() => {
    if (chapterId !== null) return chapterId;
    if (chapterParam && chapters.some((c) => c.id === chapterParam)) return chapterParam;
    if (serverChapterId && chapters.some((c) => c.id === serverChapterId)) return serverChapterId;
    return chapters[0]?.id ?? '';
  }, [chapterId, chapterParam, chapters, serverChapterId]);

  const chapterIndex = Math.max(
    0,
    chapters.findIndex((c) => c.id === resolvedChapterId),
  );
  const chapter = chapters[chapterIndex] ?? null;
  const nextChapter = chapters[chapterIndex + 1] ?? null;
  const prevChapter = chapterIndex > 0 ? (chapters[chapterIndex - 1] ?? null) : null;

  const onlinePages = useOnlinePages(
    isLocal ? null : sourceKey,
    isLocal ? null : comicId,
    isLocal ? null : resolvedChapterId || null,
    !isLocal && !!resolvedChapterId,
  );

  const localPages = useLocalPages(localId, isLocal ? resolvedChapterId || null : null, isLocal);

  const activePages = isLocal ? localPages : onlinePages;

  const resumePage = useMemo(() => {
    const progressChapterId = isLocal
      ? (local.data?.progress?.chapterId ?? null)
      : (online.data?.progress?.chapterId ?? null);
    // 只有当前章节与进度章节一致时才恢复到该页码
    const sameChapter = (progressChapterId ?? null) === (resolvedChapterId || null);
    const page = isLocal ? local.data?.progress?.page : online.data?.progress?.page;
    return sameChapter && page && page > 0 ? page : 1;
  }, [isLocal, local.data?.progress, online.data?.progress, resolvedChapterId]);
  const readChapters = isLocal ? [] : (online.data?.progress?.readChapters ?? []);

  const pages = useMemo(() => {
    const list = activePages.data?.pages ?? [];
    return list.map((page, position) => ({ index: position, src: page.src }));
  }, [activePages.data?.pages]);

  const setChapter = useCallback((id: string) => {
    setChapterIdState(id);
  }, []);

  const reloadPages = useCallback(() => {
    void activePages.refetch();
  }, [activePages]);

  const reloadChapter = useCallback(() => {
    if (isLocal) void local.refetch();
    else void online.refetch();
  }, [isLocal, local, online]);

  return {
    isLocal,
    loading: isLocal ? local.isLoading : online.isLoading,
    error: isLocal ? local.error : online.error,
    title: isLocal ? (local.data?.title ?? '') : (online.data?.comic.title ?? ''),
    subtitle: isLocal ? (local.data?.subtitle ?? '') : (online.data?.comic.subtitle ?? ''),
    cover: isLocal ? (local.data?.cover ?? '') : (online.data?.comic.cover ?? ''),
    chapters,
    chapterId: resolvedChapterId,
    chapterIndex,
    chapter,
    nextChapter,
    prevChapter,
    pages,
    pagesLoading: activePages.isLoading,
    pagesError: activePages.error,
    resumePage,
    readChapters,
    setChapter,
    reloadPages,
    reloadChapter,
  };
}

/* ----------------------------- 阅读偏好 ----------------------------- */

export interface ResolvedReaderPrefs extends ReaderSettings {
  autoNextChapter: boolean;
}

export const READER_DEFAULTS: ResolvedReaderPrefs = {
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
  autoNextChapter: true,
};

/** 合并「服务端设置 → 本地覆盖」，并写回（本地立即生效，服务端异步保存）。 */
export function useReaderPrefs(): {
  prefs: ResolvedReaderPrefs;
  setPref: <K extends keyof ReaderOverrides>(key: K, value: ReaderOverrides[K]) => void;
  ready: boolean;
} {
  const settings = useSettings();
  const overrides = useReaderOverrides();
  const patch = usePatchSettings();

  const prefs = useMemo<ResolvedReaderPrefs>(() => {
    return { ...READER_DEFAULTS, ...(settings.data?.reader ?? {}), ...overrides } as ResolvedReaderPrefs;
  }, [settings.data?.reader, overrides]);

  const setPref = useCallback(
    <K extends keyof ReaderOverrides>(key: K, value: ReaderOverrides[K]) => {
      setReaderOverride({ [key]: value } as ReaderOverrides);
      if (key === 'autoNextChapter') return;
      patch.mutate(
        { reader: { [key]: value } as Partial<ReaderSettings> },
        { onSuccess: () => clearReaderOverride(key) },
      );
    },
    [patch],
  );

  return { prefs, setPref, ready: !settings.isLoading };
}

/** 模式中文名。 */
export const MODE_LABELS: Record<ReaderMode, string> = {
  galleryLeftToRight: '翻页 · 从左到右',
  galleryRightToLeft: '翻页 · 从右到左',
  galleryTopToBottom: '翻页 · 从上到下',
  continuousTopToBottom: '连续 · 从上到下',
  continuousLeftToRight: '连续 · 从左到右',
  continuousRightToLeft: '连续 · 从右到左',
};

export const READER_MODES = Object.keys(MODE_LABELS) as ReaderMode[];
