import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { mediaUrl } from '../api/client';
import {
  useAddRoot,
  useDeleteRoot,
  useLocalComics,
  useLocalRoots,
  useScanJob,
  useStartScan,
} from '../api/queries';
import type { LocalComicCard } from '../api/types';
import { ComicCard, ComicGrid } from '../components/ComicCard';
import { PageHeader } from '../components/AppShell';
import { EmptyState, ErrorState, ProgressBar, SkeletonGrid } from '../components/Feedback';
import { Dialog } from '../components/Overlay';
import { IconButton } from '../components/IconButton';
import {
  IconFolder,
  IconGrid,
  IconList,
  IconPlus,
  IconRefresh,
  IconSearch,
  IconSort,
  IconTrash,
} from '../components/icons';
import { formatBytes, formatDateTime, formatRelative } from '../lib/format';
import { useDebouncedValue, useDocumentTitle } from '../lib/hooks';
import { errorText } from '../lib/errors';
import { clearScanProgress, toast, useScanProgress } from '../lib/stores';
import { readLibraryView, writeLibraryView } from '../lib/stores';

const SORTS = [
  { value: 'title', label: '标题' },
  { value: 'time_desc', label: '最近更新' },
  { value: 'time_asc', label: '最早更新' },
  { value: 'size_desc', label: '体积' },
];

export default function Local() {
  useDocumentTitle('本地漫画');
  const [params, setParams] = useSearchParams();
  const rootId = params.get('root') ?? '';
  const sort = params.get('sort') ?? 'time_desc';
  const page = Number(params.get('page') ?? '1') || 1;
  const [search, setSearch] = useState(params.get('q') ?? '');
  const query = useDebouncedValue(search, 350);
  const [view, setView] = useState<'grid' | 'list'>(() => readLibraryView());
  const [jobId, setJobId] = useState<string | null>(null);
  const [rootDialog, setRootDialog] = useState(false);
  const [rootForm, setRootForm] = useState({ id: '', label: '', path: '' });

  const roots = useLocalRoots();
  const list = useLocalComics({ sort, q: query || undefined, rootId: rootId || undefined, page, pageSize: 60 });
  const startScan = useStartScan();
  const scanJob = useScanJob(jobId, !!jobId);
  const liveScan = useScanProgress(jobId);
  const addRoot = useAddRoot();
  const deleteRoot = useDeleteRoot();

  const items = list.data?.items ?? [];
  const total = list.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / 60));

  const currentRoot = roots.data?.roots.find((r) => r.id === rootId) ?? null;

  const listRefetchRef = useRef(list.refetch);
  listRefetchRef.current = list.refetch;
  const rootsRefetchRef = useRef(roots.refetch);
  rootsRefetchRef.current = roots.refetch;

  useEffect(() => {
    if (!jobId) return;
    const status = scanJob.data?.status;
    if (status === 'done' || status === 'error') {
      void listRefetchRef.current();
      void rootsRefetchRef.current();
      if (status === 'done') toast('扫描完成', 'success');
      if (status === 'error') toast('扫描出错，请查看系统日志', 'error');
      clearScanProgress(jobId);
      setJobId(null);
    }
  }, [jobId, scanJob.data?.status]);

  const updateParam = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(patch)) {
      if (value === null || value === '') next.delete(key);
      else next.set(key, value);
    }
    setParams(next, { replace: true });
  };

  const scan = (id?: string) => {
    startScan.mutate(
      { rootId: id || rootId || undefined, full: false },
      {
        onSuccess: (data) => {
          setJobId(data.jobId);
          toast('已开始扫描', 'info');
        },
        onError: (err) => toast(errorText(err), 'error'),
      },
    );
  };

  const scanning = !!jobId && scanJob.data?.status === 'running';
  const scanned = liveScan?.scanned ?? scanJob.data?.scanned ?? 0;
  const scanTotal = liveScan?.total ?? scanJob.data?.total ?? 0;

  const changeView = (next: 'grid' | 'list') => {
    setView(next);
    writeLibraryView(next);
  };

  const rootOptions = useMemo(() => roots.data?.roots ?? [], [roots.data?.roots]);

  return (
    <div className="page-local">
      <PageHeader
        title="本地漫画"
        subtitle={currentRoot ? `${currentRoot.path} · ${currentRoot.comicCount} 本` : '管理服务器上的漫画目录'}
        actions={
          <>
            <IconButton label="网格视图" active={view === 'grid'} onClick={() => changeView('grid')}>
              <IconGrid size={18} />
            </IconButton>
            <IconButton label="列表视图" active={view === 'list'} onClick={() => changeView('list')}>
              <IconList size={18} />
            </IconButton>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => scan(currentRoot?.id)} disabled={scanning}>
              <IconRefresh size={16} />
              <span>{scanning ? '扫描中…' : '扫描'}</span>
            </button>
          </>
        }
      />

      <div className="root-bar">
        <div className="chip-row">
          <button
            type="button"
            className={`chip${rootId === '' ? ' chip-active' : ''}`}
            onClick={() => updateParam({ root: null, page: null })}
          >
            全部目录
          </button>
          {rootOptions.map((root) => (
            <button
              key={root.id}
              type="button"
              className={`chip${rootId === root.id ? ' chip-active' : ''}`}
              onClick={() => updateParam({ root: root.id, page: null })}
              title={`${root.path}${root.writable ? '' : '（只读）'}`}
            >
              {root.label || root.id}
              <span className="chip-count">{root.comicCount}</span>
            </button>
          ))}
          <button type="button" className="chip chip-ghost" onClick={() => setRootDialog(true)}>
            <IconPlus size={14} /> 添加目录
          </button>
        </div>
        {currentRoot ? (
          <div className="root-info">
            <span className="mono">{currentRoot.path}</span>
            <span className={currentRoot.writable ? 'badge badge-ok' : 'badge'}>{currentRoot.writable ? '可写' : '只读'}</span>
            <span className="muted">上次扫描：{currentRoot.lastScanAt ? formatDateTime(currentRoot.lastScanAt) : '从未'}</span>
            <button
              type="button"
              className="btn btn-ghost btn-sm btn-danger-text"
              onClick={() => {
                if (!currentRoot) return;
                if (!window.confirm(`移除目录「${currentRoot.label}」的索引？不会删除文件。`)) return;
                deleteRoot.mutate(currentRoot.id, {
                  onSuccess: () => {
                    toast('已移除目录', 'success');
                    updateParam({ root: null });
                  },
                  onError: (err) => toast(errorText(err), 'error'),
                });
              }}
            >
              <IconTrash size={14} /> 移除
            </button>
          </div>
        ) : null}
      </div>

      {scanning ? (
        <div className="scan-progress">
          <ProgressBar value={scanned} total={scanTotal} label={`扫描中 ${scanned}/${scanTotal || '?'}`} />
          <span className="muted">
            已新增 {scanJob.data?.added ?? 0} · 更新 {scanJob.data?.updated ?? 0} · 移除 {scanJob.data?.removed ?? 0}
          </span>
        </div>
      ) : null}

      {scanJob.data?.errors && scanJob.data.errors.length > 0 ? (
        <div className="banner banner-warn">
          <span>扫描有 {scanJob.data.errors.length} 条错误，例如 {scanJob.data.errors[0].path}：{scanJob.data.errors[0].error}</span>
        </div>
      ) : null}

      <div className="toolbar">
        <label className="search-box">
          <IconSearch size={16} />
          <input
            className="input input-search"
            placeholder="搜索本地漫画"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <label className="select-wrap">
          <IconSort size={16} />
          <select className="select" value={sort} onChange={(e) => updateParam({ sort: e.target.value, page: null })}>
            {SORTS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <span className="muted grow">共 {total} 本</span>
      </div>

      {list.isLoading ? (
        <SkeletonGrid count={12} view={view} />
      ) : list.error ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState
          icon={<IconFolder size={22} />}
          title="没有找到本地漫画"
          description="确认目录已加入并完成扫描；支持目录、cbz/zip。"
          action={
            <button type="button" className="btn btn-primary" onClick={() => scan(currentRoot?.id)} disabled={scanning}>
              立即扫描
            </button>
          }
        />
      ) : (
        <ComicGrid view={view}>
          {items.map((item: LocalComicCard) => (
            <ComicCard
              key={item.id}
              to={`/local/${item.id}`}
              title={item.title}
              subtitle={item.hasChapters ? `${item.chapterCount} 话` : `${item.pageCount ?? 0} 页`}
              cover={mediaUrl(item.cover)}
              badge={item.missing ? '缺失' : item.kind === 'archive' ? (item.archiveFormat ?? '归档').toUpperCase() : '目录'}
              meta={`${formatBytes(item.sizeBytes)} · ${formatRelative(item.mtime)}`}
              view={view}
              progressLabel={item.progress ? `读到第 ${item.progress.page} 页` : null}
            />
          ))}
        </ComicGrid>
      )}

      {totalPages > 1 ? (
        <div className="pager">
          <button type="button" className="btn btn-ghost btn-sm" disabled={page <= 1} onClick={() => updateParam({ page: String(page - 1) })}>
            上一页
          </button>
          <span className="pager-info">
            {page} / {totalPages}
          </span>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={page >= totalPages}
            onClick={() => updateParam({ page: String(page + 1) })}
          >
            下一页
          </button>
        </div>
      ) : null}

      <Dialog
        open={rootDialog}
        title="添加扫描目录"
        description="路径需位于服务端允许的目录白名单内。"
        onClose={() => setRootDialog(false)}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setRootDialog(false)}>
              取消
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!rootForm.id.trim() || !rootForm.path.trim()}
              onClick={() =>
                addRoot.mutate(
                  {
                    id: rootForm.id.trim(),
                    label: rootForm.label.trim() || rootForm.id.trim(),
                    path: rootForm.path.trim(),
                  },
                  {
                    onSuccess: () => {
                      toast('目录已添加', 'success');
                      setRootDialog(false);
                      setRootForm({ id: '', label: '', path: '' });
                    },
                    onError: (err) => toast(errorText(err), 'error'),
                  },
                )
              }
            >
              添加
            </button>
          </>
        }
      >
        <div className="field">
          <span className="field-label">目录 ID</span>
          <input
            className="input"
            placeholder="例如 olddisk"
            value={rootForm.id}
            onChange={(e) => setRootForm((f) => ({ ...f, id: e.target.value }))}
          />
        </div>
        <div className="field">
          <span className="field-label">显示名称</span>
          <input
            className="input"
            placeholder="例如 旧硬盘"
            value={rootForm.label}
            onChange={(e) => setRootForm((f) => ({ ...f, label: e.target.value }))}
          />
        </div>
        <div className="field">
          <span className="field-label">服务器路径</span>
          <input
            className="input"
            placeholder="/mnt/old"
            value={rootForm.path}
            onChange={(e) => setRootForm((f) => ({ ...f, path: e.target.value }))}
          />
        </div>
      </Dialog>

      <div className="page-foot-links">
        <Link to="/settings" className="link">
          系统信息与缓存
        </Link>
      </div>
    </div>
  );
}
