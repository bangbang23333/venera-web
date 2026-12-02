import type { ReactNode } from 'react';
import { IconAlert, IconRefresh } from './icons';
import { errorInfo } from '../lib/errors';

export function ProgressBar({
  value,
  total,
  percentValue,
  label,
  tone = 'accent',
  compact,
}: {
  value?: number | null;
  total?: number | null;
  percentValue?: number;
  label?: ReactNode;
  tone?: 'accent' | 'success' | 'danger';
  compact?: boolean;
}) {
  const pct =
    typeof percentValue === 'number'
      ? Math.max(0, Math.min(100, percentValue))
      : total && total > 0
        ? Math.max(0, Math.min(100, ((value ?? 0) / total) * 100))
        : 0;
  return (
    <div className={`progress${compact ? ' is-compact' : ''}`}>
      <div className={`progress-track tone-${tone}`}>
        <div className="progress-fill" style={{ width: `${pct}%` }} />
      </div>
      {label ? <div className="progress-label">{label}</div> : null}
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      {icon ? <div className="empty-icon">{icon}</div> : null}
      <div className="empty-title">{title}</div>
      {description ? <div className="empty-desc">{description}</div> : null}
      {action ? <div className="empty-action">{action}</div> : null}
    </div>
  );
}

export function ErrorState({
  error,
  onRetry,
  compact,
}: {
  error: unknown;
  onRetry?: () => void;
  compact?: boolean;
}) {
  const info = errorInfo(error);
  return (
    <div className={`error-state${compact ? ' is-compact' : ''}`}>
      <div className="error-state-icon">
        <IconAlert size={20} />
      </div>
      <div className="error-state-body">
        <div className="error-state-title">{info.title}</div>
        {info.detail ? <div className="error-state-detail">{info.detail}</div> : null}
      </div>
      {onRetry ? (
        <button type="button" className="btn btn-ghost btn-sm" onClick={onRetry}>
          <IconRefresh size={16} />
          <span>重试</span>
        </button>
      ) : null}
    </div>
  );
}

export function Skeleton({ width, height, radius, className }: {
  width?: string | number;
  height?: string | number;
  radius?: string;
  className?: string;
}) {
  return (
    <div
      className={`skeleton${className ? ` ${className}` : ''}`}
      style={{ width, height, borderRadius: radius }}
    />
  );
}

export function SkeletonGrid({ count = 12, view = 'grid' }: { count?: number; view?: 'grid' | 'list' }) {
  return (
    <div className={view === 'grid' ? 'grid-cards' : 'list-rows'}>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className={view === 'grid' ? 'card-skeleton' : 'row-skeleton'}>
          <Skeleton className="skeleton-cover" />
          <div className="skeleton-lines">
            <Skeleton height={14} width="80%" />
            <Skeleton height={11} width="55%" />
          </div>
        </div>
      ))}
    </div>
  );
}
