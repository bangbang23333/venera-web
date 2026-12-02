import { Sheet } from '../../components/Overlay';
import { IconCheck } from '../../components/icons';
import type { ReaderChapterEntry } from './useReaderState';

export interface ChapterDrawerProps {
  open: boolean;
  chapters: ReaderChapterEntry[];
  currentChapterId: string;
  readChapters: string[];
  onSelect: (chapterId: string) => void;
  onClose: () => void;
  /** 把当前章节标记为已读 */
  onMarkCurrentRead?: () => void;
  markingRead?: boolean;
}

/** 章节抽屉：跳章 + 已读标记。 */
export function ChapterDrawer({
  open,
  chapters,
  currentChapterId,
  readChapters,
  onSelect,
  onClose,
  onMarkCurrentRead,
  markingRead,
}: ChapterDrawerProps) {
  const readSet = new Set(readChapters);
  return (
    <Sheet
      open={open}
      title={`目录（${chapters.length}）`}
      onClose={onClose}
      height="full"
      footer={
        onMarkCurrentRead ? (
          <button type="button" className="btn btn-ghost btn-sm" onClick={onMarkCurrentRead} disabled={markingRead}>
            <IconCheck size={14} />
            <span>{markingRead ? '标记中…' : '标记本章已读'}</span>
          </button>
        ) : null
      }
    >
      <div className="drawer-list">
        {chapters.map((chapter) => {
          const active = chapter.id === currentChapterId;
          const read = readSet.has(chapter.id);
          return (
            <button
              key={chapter.id || 'single'}
              type="button"
              className={`drawer-chapter${active ? ' is-active' : ''}`}
              onClick={() => {
                onSelect(chapter.id);
                onClose();
              }}
            >
              <span className="drawer-chapter-index">{chapter.index + 1}</span>
              <span className="drawer-chapter-title">{chapter.title}</span>
              {active ? <span className="badge badge-accent">当前</span> : null}
              {read && !active ? (
                <span className="drawer-read">
                  <IconCheck size={14} />
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
    </Sheet>
  );
}
