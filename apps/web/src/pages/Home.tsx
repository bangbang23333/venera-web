import { Link } from 'react-router-dom';
import { mediaUrl } from '../api/client';
import { useHistory, useLibrary, useLocalComics } from '../api/queries';
import type { HistoryItem, LibraryItem, LocalComicCard } from '../api/types';
import { ComicCard, ComicGrid } from '../components/ComicCard';
import { ImageWithFallback } from '../components/ImageWithFallback';
import { SectionHeader } from '../components/AppShell';
import { EmptyState, ErrorState, SkeletonGrid } from '../components/Feedback';
import {
  IconBooks,
  IconClock,
  IconDownload,
  IconFolder,
  IconPlay,
  IconSearch,
  IconSparkle,
} from '../components/icons';
import { formatPage, formatRelative } from '../lib/format';
import { useDocumentTitle } from '../lib/hooks';

function historyLink(item: HistoryItem): string {
  const params = new URLSearchParams({ source: item.sourceKey, id: item.comicId });
  if (item.chapterId) params.set('chapter', item.chapterId);
  if (item.page && item.page > 1) params.set('page', String(item.page));
  return `/reader?${params.toString()}`;
}

function libraryLink(item: LibraryItem): string {
  return item.sourceKey === 'local'
    ? `/local/${item.comicId}`
    : `/comic?source=${encodeURIComponent(item.sourceKey)}&id=${encodeURIComponent(item.comicId)}`;
}

function localLink(item: LocalComicCard): string {
  return `/local/${item.id}`;
}

export default function Home() {
  useDocumentTitle('首页');
  const history = useHistory(10);
  const library = useLibrary({ sort: 'added_desc', page: 1, pageSize: 12 });
  const local = useLocalComics({ sort: 'time_desc', page: 1, pageSize: 12 });

  const historyItems = history.data?.items ?? [];
  const greeting = (() => {
    const hour = new Date().getHours();
    if (hour < 6) return '夜深了';
    if (hour < 11) return '早上好';
    if (hour < 14) return '中午好';
    if (hour < 18) return '下午好';
    return '晚上好';
  })();

  return (
    <div className="page-home">
      <section className="home-hero">
        <div className="home-hero-text">
          <h1>{greeting}</h1>
          <p>继续上次的阅读，或从书架挑一本。</p>
        </div>
        <div className="home-quick">
          <Link to="/search" className="quick-action">
            <IconSearch size={18} />
            <span>搜索</span>
          </Link>
          <Link to="/downloads" className="quick-action">
            <IconDownload size={18} />
            <span>下载</span>
          </Link>
          <Link to="/sources" className="quick-action">
            <IconSparkle size={18} />
            <span>源管理</span>
          </Link>
        </div>
      </section>

      <section className="home-section">
        <SectionHeader title="继续阅读" to="/history" actionLabel="全部历史" />
        {history.isLoading ? (
          <SkeletonGrid count={6} />
        ) : history.error ? (
          <ErrorState error={history.error} onRetry={() => void history.refetch()} />
        ) : historyItems.length === 0 ? (
          <EmptyState
            icon={<IconClock size={22} />}
            title="还没有阅读记录"
            description="打开任意漫画开始阅读后，这里会显示最近进度。"
            action={
              <Link to="/library" className="btn btn-ghost">
                去书架看看
              </Link>
            }
          />
        ) : (
          <div className="continue-strip">
            {historyItems.map((item) => (
              <Link
                key={`${item.sourceKey}-${item.comicId}`}
                to={historyLink(item)}
                className="continue-card"
              >
                <div className="continue-cover">
                  <ImageWithFallback src={mediaUrl(item.cover)} alt={item.title} placeholder="无封面" />
                </div>
                <div className="continue-body">
                  <div className="continue-title">{item.title}</div>
                  <div className="continue-meta">
                    <IconPlay size={12} />
                    <span>{formatPage(item.page, item.totalPages)}</span>
                    <span className="dot" />
                    <span>{formatRelative(item.updatedAt)}</span>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>

      <section className="home-section">
        <SectionHeader title="最近加入书架" to="/library" />
        {library.isLoading ? (
          <SkeletonGrid count={6} />
        ) : library.error ? (
          <ErrorState error={library.error} onRetry={() => void library.refetch()} />
        ) : (library.data?.items.length ?? 0) === 0 ? (
          <EmptyState
            icon={<IconBooks size={22} />}
            title="书架还是空的"
            description="在漫画详情页点击「加入书架」，或把本地目录加入书架。"
            action={
              <Link to="/sources" className="btn btn-ghost">
                去浏览源
              </Link>
            }
          />
        ) : (
          <ComicGrid>
            {library.data?.items.map((item) => (
              <ComicCard
                key={item.id}
                to={libraryLink(item)}
                title={item.title}
                subtitle={item.subtitle}
                cover={mediaUrl(item.cover)}
                badge={item.sourceKey === 'local' ? '本地' : item.sourceKey}
                tags={item.tags}
                progressLabel={item.progress ? formatPage(item.progress.page, item.progress.totalPages) : null}
              />
            ))}
          </ComicGrid>
        )}
      </section>

      <section className="home-section">
        <SectionHeader title="本地最近更新" to="/local" />
        {local.isLoading ? (
          <SkeletonGrid count={6} />
        ) : local.error ? (
          <ErrorState error={local.error} onRetry={() => void local.refetch()} />
        ) : (local.data?.items.length ?? 0) === 0 ? (
          <EmptyState
            icon={<IconFolder size={22} />}
            title="还没有本地漫画"
            description="在「本地」页触发一次扫描，即可索引漫画目录。"
            action={
              <Link to="/local" className="btn btn-ghost">
                去扫描
              </Link>
            }
          />
        ) : (
          <ComicGrid>
            {local.data?.items.map((item) => (
              <ComicCard
                key={item.id}
                to={localLink(item)}
                title={item.title}
                subtitle={item.hasChapters ? `${item.chapterCount} 话` : `${item.pageCount ?? 0} 页`}
                cover={mediaUrl(item.cover)}
                badge={item.kind === 'archive' ? (item.archiveFormat ?? '归档').toUpperCase() : '目录'}
                meta={formatRelative(item.mtime)}
              />
            ))}
          </ComicGrid>
        )}
      </section>
    </div>
  );
}
