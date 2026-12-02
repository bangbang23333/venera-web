import type { ButtonHTMLAttributes, ReactNode } from 'react';

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  children: ReactNode;
  active?: boolean;
  size?: 'sm' | 'md';
  variant?: 'ghost' | 'solid';
}

export function IconButton({ label, children, active, size = 'md', variant = 'ghost', className, ...rest }: IconButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={[
        'icon-btn',
        `icon-btn-${size}`,
        `icon-btn-${variant}`,
        active ? 'is-active' : '',
        className ?? '',
      ]
        .filter(Boolean)
        .join(' ')}
      {...rest}
    >
      {children}
    </button>
  );
}

export function TagList({
  tags,
  max,
  onSelect,
  activeTag,
}: {
  tags?: string[] | null;
  max?: number;
  onSelect?: (tag: string) => void;
  activeTag?: string | null;
}) {
  if (!tags || tags.length === 0) return null;
  const shown = typeof max === 'number' ? tags.slice(0, max) : tags;
  return (
    <div className="tag-list">
      {shown.map((tag) => {
        const content = <span className="tag">{tag}</span>;
        if (!onSelect) return <span key={tag}>{content}</span>;
        return (
          <button
            key={tag}
            type="button"
            className={`tag-button${activeTag === tag ? ' is-active' : ''}`}
            onClick={() => onSelect(tag)}
          >
            {tag}
          </button>
        );
      })}
      {typeof max === 'number' && tags.length > max ? (
        <span className="tag tag-more">+{tags.length - max}</span>
      ) : null}
    </div>
  );
}
