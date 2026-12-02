import { useRef, type ReactNode, type TouchEvent } from 'react';
import { mediaUrl } from '../../api/client';
import { ImageWithFallback } from '../../components/ImageWithFallback';
import type { ReaderMode } from '../../api/types';
import { directionSign, isHorizontal, isRtl, type ReaderView } from './split';

export interface GalleryViewProps {
  pages: { index: number; src: string }[];
  views: ReaderView[];
  /** 当前视图下标；等于 views.length 时表示章节边界页 */
  index: number;
  mode: ReaderMode;
  animate: boolean;
  zoom: number;
  boundary: ReactNode | null;
  onMeasured: (pageIndex: number, width: number, height: number) => void;
  onTapZone: (zone: 'left' | 'right' | 'center') => void;
  onSwipe: (direction: 1 | -1) => void;
}

/** 翻页模式：一屏一页（宽图可拆成左右两屏），用 transform 做翻页。 */
export function GalleryView({
  pages,
  views,
  index,
  mode,
  animate,
  zoom,
  boundary,
  onMeasured,
  onTapZone,
  onSwipe,
}: GalleryViewProps) {
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const horizontal = isHorizontal(mode);
  const sign = directionSign(mode);

  const totalSlots = views.length + (boundary ? 1 : 0);
  const from = Math.max(0, index - 2);
  const to = Math.min(totalSlots - 1, index + 2);

  const handleTap = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = (e.clientX - rect.left) / Math.max(1, rect.width);
    if (ratio < 0.32) onTapZone('left');
    else if (ratio > 0.68) onTapZone('right');
    else onTapZone('center');
  };

  const onTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 1) {
      const t = e.touches[0];
      touchStart.current = { x: t.clientX, y: t.clientY };
    } else {
      touchStart.current = null;
    }
  };

  const onTouchEnd = (e: TouchEvent<HTMLDivElement>) => {
    const start = touchStart.current;
    touchStart.current = null;
    if (!start || zoom !== 1) return;
    const touch = e.changedTouches[0];
    if (!touch) return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    const distance = horizontal ? dx : dy;
    const cross = horizontal ? dy : dx;
    if (Math.abs(distance) < 56 || Math.abs(cross) > Math.abs(distance)) return;
    if (horizontal) {
      // RTL：向右滑是下一页；LTR：向左滑是下一页
      if (isRtl(mode)) onSwipe(dx > 0 ? 1 : -1);
      else onSwipe(dx < 0 ? 1 : -1);
    } else {
      onSwipe(dy < 0 ? 1 : -1);
    }
  };

  const slots: ReactNode[] = [];
  for (let slot = from; slot <= to; slot += 1) {
    const offset = slot - index;
    const dx = horizontal ? offset * 100 * sign : 0;
    const dy = horizontal ? 0 : offset * 100;
    const transform = `translate3d(${dx}%, ${dy}%, 0)`;
    const isBoundary = boundary !== null && slot === views.length;
    const view = isBoundary ? null : views[slot];

    slots.push(
      <div
        key={isBoundary ? '__boundary' : (view?.key ?? `slot-${slot}`)}
        className={`r-slot${isBoundary ? ' r-slot-boundary' : ''}`}
        style={{ transform }}
        data-slot={slot}
      >
        {isBoundary ? (
          boundary
        ) : view ? (
          view.half ? (
            <div
              className={`r-split r-split-${view.half}`}
              style={{ backgroundImage: `url("${mediaUrl(pages[view.pageIndex]?.src)}")` }}
              role="img"
              aria-label={`第 ${view.pageIndex + 1} 页（${view.half === 'left' ? '左半' : '右半'}）`}
            />
          ) : (
            <ImageWithFallback
              className="r-page-img"
              src={mediaUrl(pages[view.pageIndex]?.src)}
              alt={`第 ${view.pageIndex + 1} 页`}
              placeholder="图片加载失败"
              onMeasured={(w, h) => onMeasured(view.pageIndex, w, h)}
            />
          )
        ) : null}
      </div>,
    );
  }

  return (
    <div
      className={[
        'r-gallery',
        horizontal ? 'is-horizontal' : 'is-vertical',
        animate ? 'is-animated' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      onClick={handleTap}
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
    >
      <div className="r-zoom" style={{ transform: `scale(${zoom})` }}>
        {slots}
      </div>
    </div>
  );
}
