import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { mediaUrl } from '../api/client';
import { putProgress, useLocalPages, useOnlinePages } from '../api/queries';
import type { ReaderMode } from '../api/types';
import { EmptyState, ErrorState } from '../components/Feedback';
import { GalleryView } from '../features/reader/GalleryView';
import { ContinuousView } from '../features/reader/ContinuousView';
import { ReaderControls } from '../features/reader/Controls';
import { ChapterDrawer } from '../features/reader/ChapterDrawer';
import { ReaderSettingsSheet } from '../features/reader/ReaderSettingsSheet';
import { buildViews, findViewIndex, isGalleryMode, isHorizontal, isRtl } from '../features/reader/split';
import { useReaderData, useReaderPrefs } from '../features/reader/useReaderState';
import { useProgressSync, type ProgressTarget } from '../features/reader/useProgressSync';
import { errorInfo } from '../lib/errors';
import { useDocumentTitle } from '../lib/hooks';
import { toast } from '../lib/stores';

type Half = 'left' | 'right' | null;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

export default function Reader() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const sourceKey = params.get('source') ?? '';
  const comicId = params.get('id') ?? '';
  const chapterParam = params.get('chapter');
  const pageParam = params.get('page');

  const data = useReaderData({ sourceKey, comicId, chapterParam });
  const { prefs, setPref } = useReaderPrefs();
  const gallery = isGalleryMode(prefs.mode);

  useDocumentTitle(data.chapter ? `${data.title} · ${data.chapter.title}` : data.title);

  const [pos, setPos] = useState<{ page: number; half: Half }>({ page: 0, half: null });
  const [atBoundary, setAtBoundary] = useState(false);
  const [metrics, setMetrics] = useState<Record<number, { w: number; h: number }>>({});
  const [zoom, setZoom] = useState(1);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [resumeHint, setResumeHint] = useState<number | null>(null);

  const contRef = useRef<HTMLDivElement | null>(null);
  const initedChapterRef = useRef<string | null>(null);
  /** 切章时的强制落点：章首 / 章末（覆盖服务端进度恢复） */
  const forcedPageRef = useRef<'start' | 'end' | null>(null);
  const lastTapRef = useRef(0);
  const hideTimerRef = useRef<number | null>(null);

  const pages = data.pages;
  const pageCount = pages.length;

  /* --------------------------- 宽图拆分与视图 --------------------------- */

  const wideSet = useMemo(() => {
    const set = new Set<number>();
    if (!gallery || prefs.splitWideImages === 'off') return set;
    pages.forEach((_page, index) => {
      if (prefs.splitWideImages === 'always') {
        set.add(index);
        return;
      }
      const metric = metrics[index];
      if (metric && metric.h > 0 && metric.w / metric.h > prefs.splitThreshold) set.add(index);
    });
    return set;
  }, [gallery, pages, metrics, prefs.splitWideImages, prefs.splitThreshold]);

  const views = useMemo(() => buildViews(pages, wideSet), [pages, wideSet]);
  const viewIndex = useMemo(() => findViewIndex(views, pos.page, pos.half), [views, pos.page, pos.half]);

  /* ------------------------------ 进度同步 ------------------------------ */

  const progressTarget = useMemo<ProgressTarget | null>(() => {
    if (!data.chapter || pageCount === 0) return null;
    return {
      enabled: true,
      sourceKey: data.isLocal ? 'local' : sourceKey,
      comicId: data.isLocal ? String(comicId) : comicId,
      title: data.title,
      subtitle: data.subtitle || undefined,
      cover: data.cover || undefined,
      chapterId: data.chapter.id || null,
      chapterIndex: data.chapter.index,
      page: Math.min(pos.page + 1, pageCount),
      totalPages: pageCount,
      markChapterRead: pos.page >= pageCount - 1,
    };
  }, [data.chapter, data.title, data.subtitle, data.cover, data.isLocal, sourceKey, comicId, pos.page, pageCount]);

  const { flush } = useProgressSync(progressTarget);

  /* ------------------------------ 章节切换 ------------------------------ */

  const switchChapter = useCallback(
    (chapterId: string, options?: { toEnd?: boolean }) => {
      flush();
      forcedPageRef.current = options?.toEnd ? 'end' : 'start';
      const next = new URLSearchParams(params);
      if (chapterId) next.set('chapter', chapterId);
      else next.delete('chapter');
      next.delete('page');
      setParams(next, { replace: true });
      data.setChapter(chapterId);
      setAtBoundary(false);
      setZoom(1);
      setPos({ page: 0, half: null });
    },
    [flush, params, setParams, data],
  );

  /* --------------------------- 初始/恢复位置 --------------------------- */

  const scrollContinuousTo = (index: number) => {
    const el = contRef.current;
    if (!el) return;
    const target = el.querySelector<HTMLElement>(`[data-rindex="${index}"]`);
    target?.scrollIntoView({ block: 'start', inline: 'start' });
  };

  useEffect(() => {
    if (pageCount === 0) return;
    if (initedChapterRef.current === data.chapterId) return;
    initedChapterRef.current = data.chapterId;

    const numericPage = Number(pageParam);
    const fromParam = Number.isFinite(numericPage) && numericPage > 0 ? numericPage - 1 : null;

    if (forcedPageRef.current) {
      const forced = forcedPageRef.current;
      forcedPageRef.current = null;
      const target = forced === 'end' ? pageCount - 1 : 0;
      setPos({ page: target, half: null });
      setResumeHint(null);
      window.requestAnimationFrame(() => scrollContinuousTo(target));
      return;
    }

    const target = fromParam ?? Math.max(0, data.resumePage - 1);
    const clamped = clamp(target, 0, pageCount - 1);
    setPos({ page: clamped, half: null });
    window.requestAnimationFrame(() => scrollContinuousTo(clamped));

    if (fromParam === null && clamped > 0) {
      setResumeHint(clamped + 1);
      const timer = window.setTimeout(() => setResumeHint(null), 9000);
      return () => window.clearTimeout(timer);
    }
    setResumeHint(null);
    return undefined;
  }, [data.chapterId, pageCount, pageParam, data.resumePage]);

  /* ------------------------------ 预加载 ------------------------------ */

  useEffect(() => {
    if (pageCount === 0) return;
    const count = Math.max(0, prefs.preloadCount);
    const wanted: number[] = [];
    for (let i = 1; i <= count; i += 1) wanted.push(pos.page + i);
    wanted.push(pos.page + count + 1);
    if (pos.page > 0) wanted.unshift(pos.page - 1);

    const images: HTMLImageElement[] = [];
    for (const index of wanted) {
      const page = pages[index];
      if (!page) continue;
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => {
        if (prefs.splitWideImages === 'off' || !gallery) return;
        const w = img.naturalWidth;
        const h = img.naturalHeight;
        if (!w || !h) return;
        setMetrics((prev) => (prev[index] ? prev : { ...prev, [index]: { w, h } }));
      };
      img.src = mediaUrl(page.src);
      images.push(img);
    }
    return () => {
      images.forEach((img) => {
        img.onload = null;
      });
    };
  }, [pos.page, pages, pageCount, prefs.preloadCount, prefs.splitWideImages, gallery]);

  /* --------------------------- 下一章追加（连续） --------------------------- */

  const acrossChapters = !gallery && prefs.continuousAcrossChapters;
  const nextChapter = data.nextChapter;
  const nextOnlinePages = useOnlinePages(
    data.isLocal ? null : sourceKey,
    data.isLocal ? null : comicId,
    data.isLocal ? null : (nextChapter?.id ?? null),
    acrossChapters && !data.isLocal && !!nextChapter,
  );
  const nextLocalPages = useLocalPages(
    data.isLocal ? Number(comicId) : null,
    data.isLocal ? (nextChapter?.id ?? null) : null,
    acrossChapters && data.isLocal && !!nextChapter,
  );

  const appended = useMemo(() => {
    if (!acrossChapters || !nextChapter) return null;
    const raw = (data.isLocal ? nextLocalPages.data : nextOnlinePages.data)?.pages ?? [];
    if (raw.length === 0) return null;
    return { title: nextChapter.title, pages: raw.map((_p, index) => ({ index, src: raw[index].src })) };
  }, [acrossChapters, nextChapter, data.isLocal, nextLocalPages.data, nextOnlinePages.data]);

  const handleContinuousActive = useCallback(
    (combinedIndex: number, inAppended: boolean) => {
      if (inAppended) {
        if (nextChapter) switchChapter(nextChapter.id);
        return;
      }
      setPos((prev) => (prev.page === combinedIndex && prev.half === null ? prev : { page: combinedIndex, half: null }));
      setAtBoundary(false);
    },
    [nextChapter, switchChapter],
  );

  /* ------------------------------ 翻页控制 ------------------------------ */

  const canPrev = gallery ? viewIndex > 0 || !!data.prevChapter : pos.page > 0;
  const canNext = gallery ? viewIndex < views.length - 1 || !!data.nextChapter : true;

  const goNext = useCallback(() => {
    if (gallery) {
      if (viewIndex < views.length - 1) {
        const nextView = views[viewIndex + 1];
        setPos({ page: nextView.pageIndex, half: nextView.half });
        return;
      }
      if (pageCount === 0) return;
      if (!data.nextChapter) {
        setControlsVisible(true);
        return;
      }
      if (prefs.autoNextChapter) switchChapter(data.nextChapter.id);
      else setAtBoundary(true);
      return;
    }
    const el = contRef.current;
    if (!el) return;
    if (isHorizontal(prefs.mode)) {
      const sign = isRtl(prefs.mode) ? -1 : 1;
      el.scrollBy({ left: sign * el.clientWidth * 0.9, behavior: 'smooth' });
    } else {
      el.scrollBy({ top: el.clientHeight * 0.9, behavior: 'smooth' });
    }
  }, [gallery, viewIndex, views, pageCount, data.nextChapter, prefs.autoNextChapter, prefs.mode, switchChapter]);

  const goPrev = useCallback(() => {
    if (gallery) {
      if (atBoundary) {
        setAtBoundary(false);
        return;
      }
      if (viewIndex > 0) {
        const prevView = views[viewIndex - 1];
        setPos({ page: prevView.pageIndex, half: prevView.half });
        return;
      }
      if (data.prevChapter) switchChapter(data.prevChapter.id, { toEnd: true });
      return;
    }
    const el = contRef.current;
    if (!el) return;
    // 连续模式已在章首：再向上翻则回到上一章末尾
    if (pos.page === 0 && data.prevChapter) {
      switchChapter(data.prevChapter.id, { toEnd: true });
      return;
    }
    if (isHorizontal(prefs.mode)) {
      const sign = isRtl(prefs.mode) ? 1 : -1;
      el.scrollBy({ left: sign * el.clientWidth * 0.9, behavior: 'smooth' });
    } else {
      el.scrollBy({ top: -el.clientHeight * 0.9, behavior: 'smooth' });
    }
  }, [gallery, atBoundary, viewIndex, views, data.prevChapter, prefs.mode, switchChapter, pos.page]);

  const handleTapZone = useCallback(
    (zone: 'left' | 'right' | 'center') => {
      const now = Date.now();
      if (now - lastTapRef.current < 280) {
        lastTapRef.current = 0;
        setZoom((z) => (z > 1.05 ? 1 : 2.2));
        return;
      }
      lastTapRef.current = now;
      if (zone === 'center') {
        setControlsVisible((v) => !v);
        return;
      }
      if (!prefs.tapToTurnPages) return;
      const naturalNextSide: 'left' | 'right' = isRtl(prefs.mode) ? 'left' : 'right';
      const nextSide = prefs.reverseTapZones ? (naturalNextSide === 'left' ? 'right' : 'left') : naturalNextSide;
      if (zone === nextSide) goNext();
      else goPrev();
    },
    [prefs.tapToTurnPages, prefs.reverseTapZones, prefs.mode, goNext, goPrev],
  );

  /* ------------------------------ 全屏 / 键盘 ------------------------------ */

  const toggleFullscreen = useCallback(async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      /* 某些浏览器/iframe 下不可用 */
    }
  }, []);

  useEffect(() => {
    const onChange = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      switch (e.key) {
        case ' ':
        case 'ArrowRight':
        case 'PageDown':
          e.preventDefault();
          goNext();
          break;
        case 'ArrowLeft':
        case 'PageUp':
          e.preventDefault();
          goPrev();
          break;
        case 'ArrowDown':
          if (!gallery) {
            e.preventDefault();
            contRef.current?.scrollBy({ top: contRef.current.clientHeight * 0.9, behavior: 'smooth' });
          }
          break;
        case 'ArrowUp':
          if (!gallery) {
            e.preventDefault();
            contRef.current?.scrollBy({ top: -contRef.current.clientHeight * 0.9, behavior: 'smooth' });
          }
          break;
        case 'f':
        case 'F':
          void toggleFullscreen();
          break;
        case 'Escape':
          if (document.fullscreenElement) void document.exitFullscreen();
          else if (settingsOpen) setSettingsOpen(false);
          else if (drawerOpen) setDrawerOpen(false);
          else if (controlsVisible) setControlsVisible(false);
          break;
        default:
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [goNext, goPrev, gallery, toggleFullscreen, settingsOpen, drawerOpen, controlsVisible]);

  // 控制栏自动隐藏
  useEffect(() => {
    if (!controlsVisible) return;
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    hideTimerRef.current = window.setTimeout(() => setControlsVisible(false), 3800);
    return () => {
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    };
  }, [controlsVisible, pos.page, prefs.mode]);

  // 屏幕常亮
  useEffect(() => {
    if (!prefs.keepScreenAwake) return;
    const nav = navigator as Navigator & {
      wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
    };
    let sentinel: { release: () => Promise<void> } | null = null;
    let cancelled = false;
    nav.wakeLock
      ?.request('screen')
      .then((lock) => {
        if (cancelled) void lock.release();
        else sentinel = lock;
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      void sentinel?.release();
    };
  }, [prefs.keepScreenAwake]);

  /* ------------------------------ 手势缩放 ------------------------------ */

  const pinchRef = useRef<{ distance: number; scale: number } | null>(null);

  const touchDistance = (touches: React.TouchList): number => {
    if (touches.length < 2) return 0;
    const a = touches[0];
    const b = touches[1];
    return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
  };

  const handleRootTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2) pinchRef.current = { distance: touchDistance(e.touches), scale: zoom };
  };

  const handleRootTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 2 || !pinchRef.current) return;
    const current = touchDistance(e.touches);
    if (!current || !pinchRef.current.distance) return;
    const next = clamp(pinchRef.current.scale * (current / pinchRef.current.distance), 1, 4);
    setZoom(next);
  };

  const handleRootTouchEnd = () => {
    pinchRef.current = null;
    setZoom((z) => (z < 1.05 ? 1 : z));
  };

  /* ------------------------------ 标记已读 ------------------------------ */

  const qc = useQueryClient();
  const [markingRead, setMarkingRead] = useState(false);

  const markCurrentRead = useCallback(() => {
    if (!data.chapter || pageCount === 0) return;
    setMarkingRead(true);
    putProgress({
      sourceKey: data.isLocal ? 'local' : sourceKey,
      comicId: data.isLocal ? String(comicId) : comicId,
      title: data.title,
      subtitle: data.subtitle || undefined,
      cover: data.cover || undefined,
      chapterId: data.chapter.id || null,
      chapterIndex: data.chapter.index,
      page: pageCount,
      totalPages: pageCount,
      markChapterRead: true,
    })
      .then(() => {
        toast('已标记本章为已读', 'success');
        void qc.invalidateQueries({ queryKey: ['comic'] });
      })
      .catch(() => toast('标记失败', 'error'))
      .finally(() => setMarkingRead(false));
  }, [data, pageCount, sourceKey, comicId, qc]);

  /* ------------------------------ 返回 ------------------------------ */

  const goBack = useCallback(() => {
    flush();
    if (window.history.length > 1) navigate(-1);
    else if (data.isLocal) navigate(`/local/${comicId}`, { replace: true });
    else navigate(`/comic?source=${encodeURIComponent(sourceKey)}&id=${encodeURIComponent(comicId)}`, { replace: true });
  }, [flush, navigate, data.isLocal, comicId, sourceKey]);

  /* ------------------------------ 渲染 ------------------------------ */

  if (!sourceKey || !comicId) {
    return (
      <div className="reader-fallback">
        <EmptyState title="缺少参数" description="请从详情页进入阅读器。" />
      </div>
    );
  }

  if (data.error) {
    return (
      <div className="reader-fallback">
        <ErrorState error={data.error} onRetry={data.reloadChapter} />
        <button type="button" className="btn btn-ghost" onClick={goBack}>
          返回
        </button>
      </div>
    );
  }

  const loading = data.loading || (data.pagesLoading && pageCount === 0);
  const boundary = data.nextChapter ? (
    <div className="r-boundary">
      <div className="r-boundary-title">本章结束</div>
      <div className="r-boundary-next">下一章：{data.nextChapter.title}</div>
      <button type="button" className="btn btn-primary" onClick={() => data.nextChapter && switchChapter(data.nextChapter.id)}>
        继续阅读
      </button>
    </div>
  ) : null;

  return (
    <div
      className={[
        'reader',
        prefs.nightMode ? 'is-night' : '',
        gallery ? 'is-gallery' : 'is-continuous',
      ]
        .filter(Boolean)
        .join(' ')}
      onTouchStart={handleRootTouchStart}
      onTouchMove={handleRootTouchMove}
      onTouchEnd={handleRootTouchEnd}
    >
      {loading ? (
        <div className="reader-loading">
          <span className="spinner" />
          <span>正在加载章节…</span>
        </div>
      ) : data.pagesError ? (
        <div className="reader-fallback">
          <ErrorState error={data.pagesError} onRetry={data.reloadPages} />
        </div>
      ) : pageCount === 0 ? (
        <div className="reader-fallback">
          <EmptyState title="本章没有页面" description="源没有返回图片，或本地章节为空。" />
        </div>
      ) : gallery ? (
        <GalleryView
          key={data.chapterId}
          pages={pages}
          views={views}
          index={atBoundary ? views.length : viewIndex}
          mode={prefs.mode}
          animate={prefs.pageAnimation}
          zoom={zoom}
          boundary={atBoundary ? boundary : null}
          onMeasured={(pageIndex, w, h) =>
            setMetrics((prev) => (prev[pageIndex] ? prev : { ...prev, [pageIndex]: { w, h } }))
          }
          onTapZone={handleTapZone}
          onSwipe={(direction) => (direction === 1 ? goNext() : goPrev())}
        />
      ) : (
        <ContinuousView
          key={data.chapterId}
          pages={pages}
          appended={appended}
          mode={prefs.mode}
          activePage={pos.page}
          preloadCount={prefs.preloadCount}
          zoom={zoom}
          ratios={Object.fromEntries(
            Object.entries(metrics)
              .filter(([, m]) => m.h > 0)
              .map(([index, m]) => [index, m.w / m.h]),
          )}
          containerRef={contRef}
          onMeasured={(pageIndex, w, h) =>
            setMetrics((prev) => (prev[pageIndex] ? prev : { ...prev, [pageIndex]: { w, h } }))
          }
          onActive={handleContinuousActive}
          onTapCenter={() => setControlsVisible((v) => !v)}
        />
      )}

      {resumeHint !== null ? (
        <div className="resume-hint">
          <span>已跳转到上次位置：第 {resumeHint} 页</span>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              setPos({ page: 0, half: null });
              setResumeHint(null);
            }}
          >
            从第 1 页开始
          </button>
          <button type="button" className="icon-btn" aria-label="关闭提示" onClick={() => setResumeHint(null)}>
            ×
          </button>
        </div>
      ) : null}

      <ReaderControls
        visible={controlsVisible}
        title={data.title}
        chapterTitle={data.chapter?.title ?? ''}
        page={Math.min(pos.page + 1, Math.max(1, pageCount))}
        total={pageCount}
        showPageNumber={prefs.showPageNumber}
        isFullscreen={isFullscreen}
        nightMode={prefs.nightMode}
        canPrev={canPrev}
        canNext={canNext}
        onBack={goBack}
        onPrev={goPrev}
        onNext={goNext}
        onOpenChapters={() => setDrawerOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        onToggleFullscreen={() => void toggleFullscreen()}
      />

      <ChapterDrawer
        open={drawerOpen}
        chapters={data.chapters}
        currentChapterId={data.chapterId}
        readChapters={data.readChapters}
        onSelect={(chapterId) => switchChapter(chapterId)}
        onClose={() => setDrawerOpen(false)}
        onMarkCurrentRead={markCurrentRead}
        markingRead={markingRead}
      />

      <ReaderSettingsSheet
        open={settingsOpen}
        prefs={prefs}
        onChange={(key, value) => setPref(key, value)}
        onClose={() => setSettingsOpen(false)}
      />
    </div>
  );
}

/** 供其他模块复用的模式判断 */
export { isGalleryMode };
export type { ReaderMode };
