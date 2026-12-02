import { useEffect, useRef, type MouseEvent, type RefObject } from 'react';
import { mediaUrl } from '../../api/client';
import { ImageWithFallback } from '../../components/ImageWithFallback';
import type { ReaderMode } from '../../api/types';
import { isHorizontal, isRtl } from './split';

export interface ContinuousPage {
  index: number;
  src: string;
}

export interface ContinuousViewProps {
  pages: ContinuousPage[];
  /** 下一章的追加内容（跨章连读） */
  appended: { title: string; pages: ContinuousPage[] } | null;
  mode: ReaderMode;
  /** 当前活跃页（含跨章追加内容的合并下标） */
  activePage: number;
  preloadCount: number;
  zoom: number;
  ratios: Record<number, number>;
  containerRef: RefObject<HTMLDivElement | null>;
  onMeasured: (pageIndex: number, width: number, height: number) => void;
  onActive: (pageIndex: number, inAppended: boolean) => void;
  onTapCenter: () => void;
}

const DEFAULT_RATIO = 0.7;

/** 连续模式：竖向/横向长滚动，仅挂载可视区附近的 N 页。 */
export function ContinuousView({
  pages,
  appended,
  mode,
  activePage,
  preloadCount,
  zoom,
  ratios,
  containerRef,
  onMeasured,
  onActive,
  onTapCenter,
}: ContinuousViewProps) {
  const horizontal = isHorizontal(mode);
  const rtl = isRtl(mode);
  const total = pages.length + (appended?.pages.length ?? 0);
  const windowSize = Math.max(1, preloadCount) + 3;

  const activeRef = useRef(activePage);
  activeRef.current = activePage;

  // 回调走 ref，避免每次渲染重建 IntersectionObserver
  const activeCbRef = useRef(onActive);
  activeCbRef.current = onActive;

  // IntersectionObserver 追踪当前可见页
  useEffect(() => {
    const root = containerRef.current;
    if (!root) return;
    const items = Array.from(root.querySelectorAll<HTMLElement>('[data-rindex]'));
    if (items.length === 0) return;
    let frame = 0;
    const observer = new IntersectionObserver(
      (entries) => {
        const root = containerRef.current;
        if (!root) return;
        const box = root.getBoundingClientRect();
        let best: { index: number; distance: number } | null = null;
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const index = Number((entry.target as HTMLElement).dataset.rindex);
          if (!Number.isFinite(index)) continue;
          const rect = entry.boundingClientRect;
          // 取最靠近视口起点的可见页作为当前页
          const distance = Math.abs(horizontal ? rect.left - box.left : rect.top - box.top);
          if (!best || distance < best.distance) best = { index, distance };
        }
        if (!best) return;
        if (frame) window.cancelAnimationFrame(frame);
        const resolved = best.index;
        frame = window.requestAnimationFrame(() => activeCbRef.current(resolved, resolved >= pages.length));
      },
      { root, threshold: [0.15, 0.5, 0.9] },
    );
    items.forEach((item) => observer.observe(item));
    return () => {
      observer.disconnect();
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [containerRef, pages.length, appended?.pages.length, mode]);

  // 挂载 / 切换模式时把当前页滚进视野；RTL 横向模式从最右侧开始
  useEffect(() => {
    const root = containerRef.current;
    if (!root) return;
    if (horizontal && rtl) {
      root.scrollLeft = root.scrollWidth - root.clientWidth;
    }
    const target = root.querySelector<HTMLElement>(`[data-rindex="${activeRef.current}"]`);
    target?.scrollIntoView({ block: 'start', inline: 'start' });
  }, [mode, containerRef, horizontal, rtl]);

  const handleClick = (e: MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest('.r-cont-item')) {
      onTapCenter();
    }
  };

  const renderItem = (page: ContinuousPage, combinedIndex: number, inAppended: boolean) => {
    const near = Math.abs(combinedIndex - activePage) <= windowSize;
    const ratio = ratios[page.index] ?? DEFAULT_RATIO;
    return (
      <div
        key={`${inAppended ? 'a' : 'c'}-${page.index}`}
        data-rindex={combinedIndex}
        className={`r-cont-item${near ? ' is-near' : ''}`}
        style={{ aspectRatio: String(ratio) }}
      >
        {near ? (
          <ImageWithFallback
            className="r-cont-img"
            src={mediaUrl(page.src)}
            alt={`第 ${page.index + 1} 页`}
            placeholder="图片加载失败"
            onMeasured={(w, h) => onMeasured(page.index, w, h)}
          />
        ) : (
          <div className="r-cont-placeholder">
            <span>{page.index + 1}</span>
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      ref={containerRef}
      className={[
        'r-continuous',
        horizontal ? 'is-horizontal' : 'is-vertical',
        rtl ? 'is-rtl' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      onClick={handleClick}
    >
      <div className={`r-cont-track${horizontal ? (rtl ? ' is-rtl' : '') : ''}`} style={{ transform: `scale(${zoom})` }}>
        {pages.map((page, i) => renderItem(page, i, false))}
        {appended ? (
          <>
            <div className="r-cont-divider" data-rindex={pages.length - 0.5} aria-hidden="true">
              <span>{appended.title}</span>
            </div>
            {appended.pages.map((page, i) => renderItem(page, pages.length + i, true))}
          </>
        ) : null}
        {total === 0 ? <div className="r-cont-empty">本章没有页面</div> : null}
      </div>
    </div>
  );
}
