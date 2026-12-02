import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { mediaUrl } from '../api/client';
import {
  useAddToLibrary,
  useComicDetail,
  useCreateDownload,
  useLocalRoots,
} from '../api/queries';
import { PageHeader } from '../components/AppShell';
import { EmptyState, ErrorState, Skeleton } from '../components/Feedback';
import { Dialog } from '../components/Overlay';
import { TagList } from '../components/IconButton';
import { ImageWithFallback } from '../components/ImageWithFallback';
import {
  IconBookOpen,
  IconCheck,
  IconDownload,
  IconLock,
  IconPlay,
} from '../components/icons';
import { formatPage } from '../lib/format';
import { useDocumentTitle } from '../lib/hooks';
import { errorDetails, errorInfo, errorText, isCode } from '../lib/errors';
import { toast } from '../lib/stores';

export default function ComicDetail() {
  const [params] = useSearchParams();
  const sourceKey = params.get('source') ?? '';
  const comicId = params.get('id') ?? '';

  const detail = useComicDetail(sourceKey || null, comicId || null);
  const addToLibrary = useAddToLibrary();
  const createDownload = useCreateDownload();
  const roots = useLocalRoots();

  const [downloadOpen, setDownloadOpen] = useState(false);
  const [selectedChapters, setSelectedChapters] = useState<Set<string>>(new Set());
  const [rootId, setRootId] = useState('');

  const data = detail.data;
  useDocumentTitle(data?.comic.title ?? '漫画详情');

  const chapters = useMemo(() => {
    if (!data) return [];
    return [...data.chapters].sort((a, b) => a.index - b.index);
  }, [data]);

  if (!sourceKey || !comicId) {
    return (
      <div className="page-detail">
        <PageHeader title="漫画详情" backTo="/" />
        <EmptyState title="缺少参数" description="请从搜索结果或书架进入详情页。" />
      </div>
    );
  }

  if (detail.isLoading) {
    return (
      <div className="page-detail">
        <PageHeader title="加载中…" backTo="/" />
        <div className="detail-hero">
          <Skeleton width="100%" height={240} radius="16px" />
        </div>
      </div>
    );
  }

  if (detail.error || !data) {
    const info = errorInfo(detail.error);
    return (
      <div className="page-detail">
        <PageHeader title="漫画详情" backTo="/" />
        {info.needsSourceLogin ? (
          <EmptyState
            icon={<IconLock size={22} />}
            title="该源需要登录"
            description="完成源账户登录后即可查看详情。"
            action={
              <Link to={`/sources/${encodeURIComponent(sourceKey)}`} className="btn btn-primary">
                去源详情登录
              </Link>
            }
          />
        ) : (
          <ErrorState error={detail.error ?? new Error('详情为空')} onRetry={() => void detail.refetch()} />
        )}
      </div>
    );
  }

  const { comic, inLibrary, progress } = data;
  const readChapters = new Set(progress?.readChapters ?? []);
  const progressChapters = progress?.chapterId;

  const readerHref = (chapterId?: string, page?: number) => {
    const search = new URLSearchParams({ source: comic.sourceKey, id: comic.id });
    const target = chapterId ?? progressChapters ?? chapters[0]?.id;
    if (target) search.set('chapter', target);
    if (page && page > 1) search.set('page', String(page));
    return `/reader?${search.toString()}`;
  };

  const continuePage =
    progress && progress.chapterId === (progressChapters ?? chapters[0]?.id) ? progress.page : undefined;

  const toggleChapter = (id: string) => {
    setSelectedChapters((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const startDownload = () => {
    const selected = Array.from(selectedChapters);
    createDownload.mutate(
      {
        sourceKey: comic.sourceKey,
        comicId: comic.id,
        chapters: selected.length > 0 ? selected : undefined,
        rootId: rootId || undefined,
      },
      {
        onSuccess: () => {
          toast('已加入下载队列', 'success');
          setDownloadOpen(false);
          setSelectedChapters(new Set());
        },
        onError: (err) => {
          if (isCode(err, 'DOWNLOAD_CONFLICT')) {
            const details = errorDetails<{ taskId?: number }>(err);
            toast(`该漫画已有下载任务${details?.taskId ? `（#${details.taskId}）` : ''}`, 'warning');
          } else {
            toast(errorText(err), 'error');
          }
        },
      },
    );
  };

  const writableRoots = (roots.data?.roots ?? []).filter((r) => r.enabled && r.writable);

  return (
    <div className="page-detail">
      <PageHeader
        title={comic.title}
        subtitle={comic.subtitle}
        backTo="/search"
        actions={
          <Link to={`/sources/${encodeURIComponent(comic.sourceKey)}`} className="btn btn-ghost btn-sm">
            源详情
          </Link>
        }
      />

      <div className="detail-hero">
        <div className="detail-cover">
          <ImageWithFallback src={mediaUrl(comic.cover)} alt={comic.title} placeholder="无封面" />
        </div>
        <div className="detail-meta">
          <div className="detail-badges">
            <span className="badge">{comic.sourceKey}</span>
            {inLibrary ? (
              <span className="badge badge-ok">
                <IconCheck size={12} /> 已在书架
              </span>
            ) : null}
            <span className="badge">{chapters.length} 话</span>
          </div>

          {progress ? (
            <div className="progress-hint">
              上次读到 {formatPage(progress.page, progress.totalPages)}
              {progress.chapterIndex !== null ? ` · 第 ${progress.chapterIndex + 1} 话` : ''}
            </div>
          ) : null}

          <div className="detail-actions">
            <Link to={readerHref()} className="btn btn-primary">
              <IconPlay size={16} />
              <span>{continuePage && continuePage > 1 ? `继续阅读（第 ${continuePage} 页）` : '开始阅读'}</span>
            </Link>
            <button
              type="button"
              className="btn btn-ghost"
              disabled={inLibrary || addToLibrary.isPending}
              onClick={() =>
                addToLibrary.mutate(
                  { sourceKey: comic.sourceKey, comicId: comic.id },
                  {
                    onSuccess: () => {
                      toast('已加入书架', 'success');
                      void detail.refetch();
                    },
                    onError: (err) => toast(errorText(err), 'error'),
                  },
                )
              }
            >
              <IconBookOpen size={16} />
              <span>{inLibrary ? '已在书架' : '加入书架'}</span>
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => setDownloadOpen(true)}>
              <IconDownload size={16} />
              <span>下载</span>
            </button>
          </div>

          {comic.description ? <p className="detail-desc">{comic.description}</p> : null}

          <div className="detail-tag-groups">
            {Object.entries(comic.tags ?? {}).map(([group, tags]) => (
              <div key={group} className="tag-group">
                <span className="tag-group-name">{group}</span>
                <TagList tags={tags} max={10} />
              </div>
            ))}
          </div>

          <dl className="detail-facts">
            {comic.uploader ? (
              <div>
                <dt>作者</dt>
                <dd>{comic.uploader}</dd>
              </div>
            ) : null}
            {comic.updateTime ? (
              <div>
                <dt>更新</dt>
                <dd>{comic.updateTime}</dd>
              </div>
            ) : null}
            {comic.url ? (
              <div>
                <dt>来源</dt>
                <dd>
                  <a href={comic.url} target="_blank" rel="noreferrer noopener" className="link">
                    原站链接
                  </a>
                </dd>
              </div>
            ) : null}
          </dl>
        </div>
      </div>

      <section className="detail-section">
        <div className="section-head">
          <h2 className="section-title">章节（{chapters.length}）</h2>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDownloadOpen(true)}>
            选择章节下载
          </button>
        </div>
        {chapters.length === 0 ? (
          <EmptyState title="没有章节" description="源没有返回章节列表。" />
        ) : (
          <div className="chapter-list">
            {chapters.map((chapter) => {
              const isRead = chapter.read || readChapters.has(chapter.id);
              const active = progress?.chapterId === chapter.id;
              return (
                <Link
                  key={chapter.id}
                  to={readerHref(chapter.id, active ? progress?.page : undefined)}
                  className={`chapter-row${active ? ' is-active' : ''}`}
                >
                  <span className="chapter-index">{chapter.index + 1}</span>
                  <span className="chapter-title">{chapter.title}</span>
                  <span className="chapter-tags">
                    {active ? <span className="badge badge-accent">阅读中</span> : null}
                    {isRead ? <span className="badge badge-ok">已读</span> : null}
                    {chapter.downloaded ? <span className="badge">已下载</span> : null}
                  </span>
                </Link>
              );
            })}
          </div>
        )}
      </section>

      <Dialog
        open={downloadOpen}
        title="下载章节"
        description="不选章节表示下载全部。文件写入服务器下载目录。"
        onClose={() => setDownloadOpen(false)}
        footer={
          <>
            <select className="select select-sm" value={rootId} onChange={(e) => setRootId(e.target.value)}>
              <option value="">默认目录</option>
              {writableRoots.map((root) => (
                <option key={root.id} value={root.id}>
                  {root.label}
                </option>
              ))}
            </select>
            <button type="button" className="btn btn-ghost" onClick={() => setDownloadOpen(false)}>
              取消
            </button>
            <button type="button" className="btn btn-primary" onClick={startDownload} disabled={createDownload.isPending}>
              {selectedChapters.size > 0 ? `下载 ${selectedChapters.size} 话` : '下载全部'}
            </button>
          </>
        }
      >
        <div className="selection-bar">
          <span className="muted">已选 {selectedChapters.size} / {chapters.length}</span>
          <div className="selection-actions">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setSelectedChapters(new Set(chapters.map((c) => c.id)))}
            >
              全选
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() =>
                setSelectedChapters((prev) => new Set(chapters.filter((c) => !prev.has(c.id)).map((c) => c.id)))
              }
            >
              反选
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSelectedChapters(new Set())}>
              清空
            </button>
          </div>
        </div>
        <div className="chapter-pick-list">
          {chapters.map((chapter) => (
            <label key={chapter.id} className="chapter-pick">
              <input
                type="checkbox"
                checked={selectedChapters.has(chapter.id)}
                onChange={() => toggleChapter(chapter.id)}
              />
              <span>{chapter.title}</span>
              {chapter.downloaded ? <span className="badge">已下载</span> : null}
            </label>
          ))}
        </div>
      </Dialog>
    </div>
  );
}
