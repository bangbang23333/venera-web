import { Link } from 'react-router-dom';
import type { ReactNode } from 'react';
import { ImageWithFallback } from './ImageWithFallback';
import { ProgressBar } from './Feedback';

export interface ComicCardProps {
  to: string;
  title: string;
  subtitle?: string | null;
  cover?: string | null;
  /** 角标：源名 / 本地 / 归档格式 */
  badge?: string | null;
  tags?: string[] | null;
  /** 进度文案，如 “第 3 话 · 5/30” */
  progressLabel?: string | null;
  progressPercent?: number;
  /** 右上角操作（复选框等） */
  corner?: ReactNode;
  view?: 'grid' | 'list';
  /** 选择模式下替代导航 */
  onClick?: () => void;
  selected?: boolean;
  meta?: string | null;
}

/** 通用漫画卡片：书架 / 搜索 / 本地 / 探索共用。 */
export function ComicCard({
  to,
  title,
  subtitle,
  cover,
  badge,
  progressLabel,
  progressPercent,
  corner,
  view = 'grid',
  onClick,
  selected,
  meta,
  tags,
}: ComicCardProps) {
  const body = (
    <>
      <div className="card-cover">
        <ImageWithFallback src={cover} alt={title} placeholder="无封面" className="card-cover-img" />
        {badge ? <span className="card-badge">{badge}</span> : null}
        {corner ? <div className="card-corner">{corner}</div> : null}
        {selected ? <div className="card-selected" aria-hidden="true" /> : null}
      </div>
      <div className="card-body">
        <div className="card-title" title={title}>
          {title}
        </div>
        {subtitle ? <div className="card-subtitle">{subtitle}</div> : null}
        {meta ? <div className="card-meta">{meta}</div> : null}
        {tags && tags.length > 0 ? (
          <div className="card-tags">
            {tags.slice(0, 2).map((tag) => (
              <span key={tag} className="tag">
                {tag}
              </span>
            ))}
          </div>
        ) : null}
        {progressLabel ? <div className="card-progress-label">{progressLabel}</div> : null}
        {typeof progressPercent === 'number' && progressPercent > 0 ? (
          <ProgressBar percentValue={progressPercent} compact />
        ) : null}
      </div>
    </>
  );

  const classes = [
    view === 'grid' ? 'comic-card' : 'comic-row',
    selected ? 'is-selected' : '',
  ]
    .filter(Boolean)
    .join(' ');

  if (onClick) {
    return (
      <button type="button" className={classes} onClick={onClick} aria-pressed={selected}>
        {body}
      </button>
    );
  }

  return (
    <Link to={to} className={classes}>
      {body}
    </Link>
  );
}

export interface ComicGridProps {
  children: ReactNode;
  view?: 'grid' | 'list';
  className?: string;
}

export function ComicGrid({ children, view = 'grid', className }: ComicGridProps) {
  return (
    <div className={[view === 'grid' ? 'grid-cards' : 'list-rows', className ?? ''].filter(Boolean).join(' ')}>
      {children}
    </div>
  );
}
