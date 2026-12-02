import type { ReaderMode, ReaderSettings } from '../../api/types';

/** 阅读器视图：一张图片，或宽图拆分后的左/右半页。 */
export interface ReaderView {
  key: string;
  /** 0-based 图片序号 */
  pageIndex: number;
  half: 'left' | 'right' | null;
}

export function isGalleryMode(mode: ReaderMode): boolean {
  return mode.startsWith('gallery');
}

export function isHorizontal(mode: ReaderMode): boolean {
  return mode !== 'galleryTopToBottom' && mode !== 'continuousTopToBottom';
}

export function isRtl(mode: ReaderMode): boolean {
  return mode.endsWith('RightToLeft');
}

/** 翻页方向的符号：水平 RTL 为 -1，其余为 1。 */
export function directionSign(mode: ReaderMode): 1 | -1 {
  return isHorizontal(mode) && isRtl(mode) ? -1 : 1;
}

/** 是否需要对这张图做双页拆分。 */
export function shouldSplit(
  setting: ReaderSettings['splitWideImages'],
  metrics: { w: number; h: number } | undefined,
  threshold: number,
): boolean {
  if (setting === 'off') return false;
  if (setting === 'always') return true;
  if (!metrics || metrics.h <= 0 || metrics.w <= 0) return false;
  return metrics.w / metrics.h > threshold;
}

/** 根据拆分集合生成阅读视图（宽图 → 连续两页）。 */
export function buildViews(
  pages: { index: number; src: string }[],
  wide: Set<number>,
): ReaderView[] {
  const views: ReaderView[] = [];
  pages.forEach((page, position) => {
    if (wide.has(position)) {
      views.push({ key: `${position}:l`, pageIndex: position, half: 'left' });
      views.push({ key: `${position}:r`, pageIndex: position, half: 'right' });
    } else {
      views.push({ key: `${position}:0`, pageIndex: position, half: null });
    }
  });
  return views;
}

/** 当前视图在视图数组中的下标（找不到时回退到该图片的第一个视图）。 */
export function findViewIndex(
  views: ReaderView[],
  pageIndex: number,
  half: 'left' | 'right' | null,
): number {
  const exact = views.findIndex((v) => v.pageIndex === pageIndex && v.half === half);
  if (exact >= 0) return exact;
  const byPage = views.findIndex((v) => v.pageIndex === pageIndex);
  return byPage >= 0 ? byPage : 0;
}
