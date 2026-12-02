import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { mediaUrl } from '../api/client';
import {
  useAddToLibrary,
  useDeleteLocalComic,
  useLocalComic,
  useRefreshLocalComic,
} from '../api/queries';
import { PageHeader } from '../components/AppShell';
import { EmptyState, ErrorState, Skeleton } from '../components/Feedback';
import { Dialog } from '../components/Overlay';
import { TagList } from '../components/IconButton';
import { ImageWithFallback } from '../components/ImageWithFallback';
import { IconBookOpen, IconDownload, IconPlay, IconRefresh, IconTrash } from '../components/icons';
import { formatBytes, formatDateTime, formatPage } from '../lib/format';
import { useDocumentTitle } from '../lib/hooks';
import { errorText } from '../lib/errors';
import { toast } from '../lib/stores';

export default function LocalDetail() {
  const { id } = useParams<{ id: string }>();
  const numericId = Number(id);
  const navigate = useNavigate();
  const detail = useLocalComic(Number.isFinite(numericId) ? numericId : null);
  const addToLibrary = useAddToLibrary();
  const refresh = useRefreshLocalComic();
  const removeComic = useDeleteLocalComic();
  const [confirmDelete, setConfirmDelete] = useState(false);

  const data = detail.data;
  useDocumentTitle(data?.title ?? '本地漫画');

  if (detail.isLoading) {
    return (
      <div className="page-detail">
        <PageHeader title="加载中…" backTo="/local" />
        <div className="detail-hero">
          <Skeleton width="100%" height={220} radius="16px" />
        </div>
      </div>
    );
  }

  if (detail.error) {
    return (
      <div className="page-detail">
        <PageHeader title="本地漫画" backTo="/local" />
        <ErrorState error={detail.error} onRetry={() => void detail.refetch()} />
      </div>
    );
  }

  if (!data) {
    return (
      <div className="page-detail">
        <PageHeader title="本地漫画" backTo="/local" />
        <EmptyState title="没有找到这本漫画" description="索引可能已失效，回到本地页重新扫描。" />
      </div>
    );
  }

  const hasChapters = data.hasChapters && data.chapters.length > 0;
  const firstChapter = data.chapters[0];
  const progressChapter = data.progress?.chapterId ?? (hasChapters ? firstChapter?.key : undefined);

  const readerHref = (chapterKey?: string, page?: number) => {
    const params = new URLSearchParams({ source: 'local', id: String(data.id) });
    const key = chapterKey ?? progressChapter;
    if (key) params.set('chapter', key);
    if (page && page > 1) params.set('page', String(page));
    return `/reader?${params.toString()}`;
  };

  const continuePage =
    data.progress && data.progress.chapterId === progressChapter ? data.progress.page : undefined;

  return (
    <div className="page-detail">
      <PageHeader
        title={data.title}
        subtitle={data.subtitle || undefined}
        backTo="/local"
        actions={
          <>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() =>
                refresh.mutate(data.id, {
                  onSuccess: () => toast('已重新扫描', 'success'),
                  onError: (err) => toast(errorText(err), 'error'),
                })
              }
              disabled={refresh.isPending}
            >
              <IconRefresh size={16} />
              <span>重扫</span>
            </button>
            <button type="button" className="btn btn-ghost btn-sm btn-danger-text" onClick={() => setConfirmDelete(true)}>
              <IconTrash size={16} />
              <span>移除索引</span>
            </button>
          </>
        }
      />

      <div className="detail-hero">
        <div className="detail-cover">
          <ImageWithFallback src={mediaUrl(data.cover)} alt={data.title} placeholder="无封面" />
        </div>
        <div className="detail-meta">
          <div className="detail-badges">
            <span className="badge">{data.kind === 'archive' ? (data.archiveFormat ?? '归档').toUpperCase() : '目录'}</span>
            <span className="badge">{data.hasChapters ? `${data.chapterCount} 话` : `${data.pageCount ?? 0} 页`}</span>
            {data.missing ? <span className="badge badge-danger">文件缺失</span> : null}
            {data.sourceKey ? <span className="badge">来自 {data.sourceKey}</span> : null}
          </div>
          <dl className="detail-facts">
            <div>
              <dt>大小</dt>
              <dd>{formatBytes(data.sizeBytes)}</dd>
            </div>
            <div>
              <dt>更新时间</dt>
              <dd>{formatDateTime(data.mtime)}</dd>
            </div>
            <div>
              <dt>进度</dt>
              <dd>{data.progress ? formatPage(data.progress.page, data.progress.totalPages) : '未开始'}</dd>
            </div>
          </dl>
          {data.tags.length > 0 ? <TagList tags={data.tags} max={12} /> : null}

          <div className="detail-actions">
            <Link to={readerHref()} className="btn btn-primary">
              <IconPlay size={16} />
              <span>{continuePage && continuePage > 1 ? `继续阅读（第 ${continuePage} 页）` : '开始阅读'}</span>
            </Link>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() =>
                addToLibrary.mutate(
                  { sourceKey: 'local', comicId: String(data.id) },
                  {
                    onSuccess: () => toast('已加入书架', 'success'),
                    onError: (err) => toast(errorText(err), 'error'),
                  },
                )
              }
              disabled={addToLibrary.isPending}
            >
              <IconBookOpen size={16} />
              <span>加入书架</span>
            </button>
            {data.sourceKey && data.comicId ? (
              <Link
                to={`/comic?source=${encodeURIComponent(data.sourceKey)}&id=${encodeURIComponent(data.comicId)}`}
                className="btn btn-ghost"
              >
                <IconDownload size={16} />
                <span>查看原漫画</span>
              </Link>
            ) : null}
          </div>
        </div>
      </div>

      {hasChapters ? (
        <section className="detail-section">
          <h2 className="section-title">章节（{data.chapters.length}）</h2>
          <div className="chapter-list">
            {data.chapters.map((chapter) => {
              const active = data.progress?.chapterId === chapter.key;
              return (
                <Link
                  key={chapter.key || String(chapter.index)}
                  to={readerHref(chapter.key)}
                  className={`chapter-row${active ? ' is-active' : ''}`}
                >
                  <span className="chapter-title">{chapter.title}</span>
                  <span className="chapter-meta">
                    {chapter.pageCount ? `${chapter.pageCount} 页` : ''}
                    {active && data.progress ? ` · 读到第 ${data.progress.page} 页` : ''}
                  </span>
                </Link>
              );
            })}
          </div>
        </section>
      ) : (
        <section className="detail-section">
          <div className="single-chapter">
            <span>{data.pageCount ?? 0} 页单册</span>
            <Link to={readerHref()} className="btn btn-sm btn-ghost">
              打开阅读器
            </Link>
          </div>
        </section>
      )}

      <Dialog
        open={confirmDelete}
        title="移除本地索引"
        description={`仅从索引中移除《${data.title}》，不会删除磁盘上的文件。`}
        onClose={() => setConfirmDelete(false)}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setConfirmDelete(false)}>
              取消
            </button>
            <button
              type="button"
              className="btn btn-danger"
              onClick={() =>
                removeComic.mutate(data.id, {
                  onSuccess: () => {
                    toast('已移除索引', 'success');
                    navigate('/local', { replace: true });
                  },
                  onError: (err) => toast(errorText(err), 'error'),
                })
              }
            >
              移除
            </button>
          </>
        }
      />
    </div>
  );
}
