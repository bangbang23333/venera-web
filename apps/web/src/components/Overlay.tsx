import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { IconClose } from './icons';

export interface DialogProps {
  open: boolean;
  title?: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  onClose: () => void;
  /** 关闭遮罩点击 */
  dismissable?: boolean;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

/** 居中弹窗（移动端自动变为底部弹层）。 */
export function Dialog({
  open,
  title,
  description,
  children,
  footer,
  onClose,
  dismissable = true,
  size = 'md',
  className,
}: DialogProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && dismissable) {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, dismissable, onClose]);

  if (!open) return null;

  return createPortal(
    <div
      className="dialog-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && dismissable) onClose();
      }}
    >
      <div
        ref={panelRef}
        className={`dialog-panel dialog-${size}${className ? ` ${className}` : ''}`}
        role="dialog"
        aria-modal="true"
      >
        {(title || dismissable) && (
          <div className="dialog-head">
            <div className="dialog-head-text">
              {title ? <div className="dialog-title">{title}</div> : null}
              {description ? <div className="dialog-desc">{description}</div> : null}
            </div>
            <button type="button" className="icon-btn" aria-label="关闭" onClick={onClose}>
              <IconClose size={18} />
            </button>
          </div>
        )}
        {children ? <div className="dialog-body">{children}</div> : null}
        {footer ? <div className="dialog-foot">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  );
}

export interface SheetProps {
  open: boolean;
  title?: ReactNode;
  children?: ReactNode;
  onClose: () => void;
  footer?: ReactNode;
  /** 高度档位 */
  height?: 'auto' | 'half' | 'full';
  className?: string;
}

/** 底部抽屉（手机端主要交互载体）。 */
export function Sheet({ open, title, children, onClose, footer, height = 'auto', className }: SheetProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);

  if (!open) return null;

  return createPortal(
    <div className="sheet-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`sheet-panel sheet-${height}${className ? ` ${className}` : ''}`} role="dialog" aria-modal="true">
        <div className="sheet-grip" />
        <div className="sheet-head">
          <div className="sheet-title">{title}</div>
          <button type="button" className="icon-btn" aria-label="关闭" onClick={onClose}>
            <IconClose size={18} />
          </button>
        </div>
        <div className="sheet-body">{children}</div>
        {footer ? <div className="sheet-foot">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  );
}
