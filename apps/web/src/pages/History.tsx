import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { mediaUrl } from '../api/client';
import { useClearHistory, useDeleteHistory, useHistory } from '../api/queries';
import type { HistoryItem } from '../api/types';
import { PageHeader } from '../components/AppShell';
import { EmptyState, ErrorState, Skeleton } from '../components/Feedback';
import { ImageWithFallback } from '../components/ImageWithFallback';
import { Dialog } from '../components/Overlay';
import { IconButton } from '../components/IconButton';
import { IconClock, IconPlay, IconTrash } from '../components/icons';
import { dayGroup, formatPage, formatRelative } from '../lib/format';
import { useDocumentTitle } from '../lib/hooks';
import { errorText } from '../lib/errors';
import { toast } from '../lib/stores';

function historyLink(item: HistoryItem): string {
  const params = new URLSearchParams({ source: item.sourceKey, id: item.comicId });
  if (item.chapterId) params.set('chapter', item.chapterId);
  if (item.page && item.page > 1) params.set('page', String(item.page));
  return `/reader?${params.toString()}`;
}

export default function History() {
  useDocumentTitle('历史');
  const history = useHistory(100);
  const removeOne = useDeleteHistory();
  const clearAll = useClearHistory();
  const [clearOpen, setClearOpen] = useState(false);

  const items = history.data?.items ?? [];
  const groups = useMemo(() => {
    const map = new Map<string, HistoryItem[]>();
    items.forEach((item) => {
      const key = dayGroup(item.updatedAt);
      const list = map.get(key) ?? [];
      list.push(item);
      map.set(key, list);
    });
    return Array.from(map.entries());
  }, [items]);

  return (
    <div className="page-history">
      <PageHeader
        title="阅读历史"
        subtitle={items.length > 0 ? `最近 ${items.length} 条记录` : undefined}
        actions={
          items.length > 0 ? (
            <button type="button" className="btn btn-ghost btn-sm btn-danger-text" onClick={() => setClearOpen(true)}>
              <IconTrash size={15} /> 清空
            </button>
          ) : null
        }
      />

      {history.isLoading ? (
        <div className="history-list">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} height={86} radius="12px" />
          ))}
        </div>
      ) : history.error ? (
        <ErrorState error={history.error} onRetry={() => void history.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState
          icon={<IconClock size={22} />}
          title="还没有阅读记录"
          description="开始阅读后这里会出现时间线。"
          action={
            <Link to="/library" className="btn btn-ghost">
              去书架
            </Link>
          }
        />
      ) : (
        groups.map(([group, list]) => (
          <section key={group} className="history-group">
            <h2 className="history-group-title">{group}</h2>
            <div className="history-list">
              {list.map((item) => (
                <div key={`${item.sourceKey}-${item.comicId}`} className="history-row">
                  <Link to={historyLink(item)} className="history-main">
                    <div className="history-cover">
                      <ImageWithFallback src={mediaUrl(item.cover)} alt={item.title} placeholder="无封面" />
                    </div>
                    <div className="history-info">
                      <div className="history-title">{item.title}</div>
                      {item.subtitle ? <div className="history-subtitle">{item.subtitle}</div> : null}
                      <div className="history-meta">
                        <IconPlay size={12} />
                        <span>{formatPage(item.page, item.totalPages)}</span>
                        <span className="dot" />
                        <span>{formatRelative(item.updatedAt)}</span>
                        {item.sourceKey === 'local' ? (
                          <>
                            <span className="dot" />
                            <span>本地</span>
                          </>
                        ) : null}
                      </div>
                    </div>
                  </Link>
                  <IconButton
                    label="删除这条记录"
                    size="sm"
                    onClick={() =>
                      removeOne.mutate(
                        { sourceKey: item.sourceKey, comicId: item.comicId },
                        {
                          onSuccess: () => toast('已删除', 'success'),
                          onError: (err) => toast(errorText(err), 'error'),
                        },
                      )
                    }
                  >
                    <IconTrash size={15} />
                  </IconButton>
                </div>
              ))}
            </div>
          </section>
        ))
      )}

      <Dialog
        open={clearOpen}
        title="清空全部历史"
        description="这会删除所有阅读进度记录（书架条目与下载文件不受影响）。"
        onClose={() => setClearOpen(false)}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setClearOpen(false)}>
              取消
            </button>
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => {
                clearAll.mutate(undefined, {
                  onSuccess: () => toast('已清空历史', 'success'),
                  onError: (err) => toast(errorText(err), 'error'),
                });
                setClearOpen(false);
              }}
            >
              清空
            </button>
          </>
        }
      />
    </div>
  );
}
