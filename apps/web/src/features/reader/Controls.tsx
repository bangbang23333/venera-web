import type { ReactNode } from 'react';
import {
  IconBack,
  IconChevronLeft,
  IconChevronRight,
  IconExitFullscreen,
  IconFullscreen,
  IconLayers,
  IconMoon,
  IconSettings,
} from '../../components/icons';

export interface ReaderControlsProps {
  visible: boolean;
  title: string;
  chapterTitle: string;
  page: number;
  total: number;
  showPageNumber: boolean;
  isFullscreen: boolean;
  nightMode: boolean;
  canPrev: boolean;
  canNext: boolean;
  onBack: () => void;
  onPrev: () => void;
  onNext: () => void;
  onOpenChapters: () => void;
  onOpenSettings: () => void;
  onToggleFullscreen: () => void;
}

function ControlButton({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className="reader-btn"
      aria-label={label}
      title={label}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      disabled={disabled}
    >
      {children}
    </button>
  );
}

/** 阅读器顶栏 / 底栏。 */
export function ReaderControls({
  visible,
  title,
  chapterTitle,
  page,
  total,
  showPageNumber,
  isFullscreen,
  nightMode,
  canPrev,
  canNext,
  onBack,
  onPrev,
  onNext,
  onOpenChapters,
  onOpenSettings,
  onToggleFullscreen,
}: ReaderControlsProps) {
  return (
    <div className={`reader-controls${visible ? ' is-visible' : ''}`} aria-hidden={!visible}>
      <div className="reader-topbar">
        <ControlButton label="返回" onClick={onBack}>
          <IconBack size={20} />
        </ControlButton>
        <div className="reader-title-wrap">
          <div className="reader-title">{title || '阅读器'}</div>
          <div className="reader-chapter-title">{chapterTitle}</div>
        </div>
        <div className="reader-topbar-actions">
          {nightMode ? <IconMoon size={16} className="reader-night-indicator" /> : null}
          <ControlButton label={isFullscreen ? '退出全屏' : '全屏'} onClick={onToggleFullscreen}>
            {isFullscreen ? <IconExitFullscreen size={19} /> : <IconFullscreen size={19} />}
          </ControlButton>
        </div>
      </div>

      <div className="reader-bottombar">
        <ControlButton label="上一页" onClick={onPrev} disabled={!canPrev}>
          <IconChevronLeft size={22} />
        </ControlButton>
        <ControlButton label="章节列表" onClick={onOpenChapters}>
          <IconLayers size={20} />
        </ControlButton>
        {showPageNumber ? (
          <div className="reader-page-indicator">
            <span className="reader-page-current">{page}</span>
            <span className="reader-page-total">/ {total}</span>
          </div>
        ) : (
          <div className="reader-page-indicator" />
        )}
        <ControlButton label="阅读设置" onClick={onOpenSettings}>
          <IconSettings size={20} />
        </ControlButton>
        <ControlButton label="下一页" onClick={onNext} disabled={!canNext}>
          <IconChevronRight size={22} />
        </ControlButton>
      </div>
    </div>
  );
}
