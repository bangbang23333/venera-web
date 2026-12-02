import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { mediaUrl } from '../api/client';
import {
  useCategories,
  useCreateCategory,
  useDeleteCategory,
  useLibrary,
  usePatchSettings,
  useRemoveFromLibrary,
  useReorderLibrary,
  useSettings,
  useUpdateCategory,
  useUpdateLibraryItem,
} from '../api/queries';
import type { LibraryItem } from '../api/types';
import { ComicCard, ComicGrid } from '../components/ComicCard';
import { PageHeader } from '../components/AppShell';
import { Dialog } from '../components/Overlay';
import { EmptyState, ErrorState, SkeletonGrid } from '../components/Feedback';
import { IconButton, TagList } from '../components/IconButton';
import {
  IconArrowDown,
  IconArrowUp,
  IconBooks,
  IconGrid,
  IconList,
  IconPlus,
  IconSort,
} from '../components/icons';
import { formatPage, formatRelative } from '../lib/format';
import { errorText } from '../lib/errors';
import { toast } from '../lib/stores';
import { readLibraryView, writeLibraryView } from '../lib/stores';
import { useDocumentTitle } from '../lib/hooks';

const SORTS: { value: string; label: string }[] = [
  { value: 'added_desc', label: '最近加入' },
  { value: 'added_asc', label: '最早加入' },
  { value: 'title', label: '标题' },
  { value: 'last_read', label: '最近阅读' },
  { value: 'manual', label: '手动排序' },
];

function itemLink(item: LibraryItem): string {
  return item.sourceKey === 'local'
    ? `/local/${item.comicId}`
    : `/comic?source=${encodeURIComponent(item.sourceKey)}&id=${encodeURIComponent(item.comicId)}`;
}

export default function Library() {
  useDocumentTitle('书架');
  const [params, setParams] = useSearchParams();
  const settings = useSettings();
  const patchSettings = usePatchSettings();

  const categoryParam = params.get('cid');
  const categoryId = categoryParam === null || categoryParam === '' ? null : Number(categoryParam);
  const tag = params.get('tag');
  const sort = params.get('sort') ?? settings.data?.library.sort ?? 'added_desc';
  const page = Number(params.get('page') ?? '1') || 1;

  const [view, setView] = useState<'grid' | 'list'>(() => readLibraryView());
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [categoryDialog, setCategoryDialog] = useState(false);
  const [categoryName, setCategoryName] = useState('');
  const [moveTarget, setMoveTarget] = useState<string>('');
  const [removeTarget, setRemoveTarget] = useState<LibraryItem | null>(null);

  const pageSize = 60;
  const query = useLibrary({ categoryId, tag: tag ?? undefined, sort, page, pageSize });
  const categories = useCategories();
  const createCategory = useCreateCategory();
  const updateCategory = useUpdateCategory();
  const deleteCategory = useDeleteCategory();
  const removeItem = useRemoveFromLibrary();
  const updateItem = useUpdateLibraryItem();
  const reorder = useReorderLibrary();

  const items = query.data?.items ?? [];
  const total = query.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  const allTags = useMemo(() => {
    const set = new Set<string>();
    items.forEach((item) => item.tags?.forEach((t) => set.add(t)));
    return Array.from(set).slice(0, 24);
  }, [items]);

  const currentCategory = categories.data?.categories.find((c) => c.id === categoryId) ?? null;

  const updateParam = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(patch)) {
      if (value === null || value === '') next.delete(key);
      else next.set(key, value);
    }
    setParams(next, { replace: true });
  };

  const changeView = (next: 'grid' | 'list') => {
    setView(next);
    writeLibraryView(next);
    patchSettings.mutate({ library: { view: next } });
  };

  const toggleSelect = (id: number) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const exitSelect = () => {
    setSelectMode(false);
    setSelected(new Set());
  };

  const batchRemove = async () => {
    const ids = Array.from(selected);
    if (ids.length === 0) return;
    for (const id of ids) {
      try {
        await removeItem.mutateAsync(id);
      } catch (err) {
        toast(errorText(err), 'error');
      }
    }
    toast(`已移出 ${ids.length} 本`, 'success');
    exitSelect();
  };

  const batchMove = async () => {
    const ids = Array.from(selected);
    if (ids.length === 0) return;
    const target = moveTarget === '' ? null : Number(moveTarget);
    for (const id of ids) {
      try {
        await updateItem.mutateAsync({ id, categoryId: target });
      } catch (err) {
        toast(errorText(err), 'error');
      }
    }
    toast('已更新分类', 'success');
    setMoveTarget('');
    exitSelect();
  };

  const moveBy = (id: number, dir: -1 | 1) => {
    const ids = items.map((i) => i.id);
    const from = ids.indexOf(id);
    const to = from + dir;
    if (from < 0 || to < 0 || to >= ids.length) return;
    const next = [...ids];
    [next[from], next[to]] = [next[to], next[from]];
    reorder.mutate(
      { categoryId, ids: next },
      {
        onError: (err) => toast(errorText(err), 'error'),
        onSuccess: () => void query.refetch(),
      },
    );
  };

  const submitCategory = () => {
    const name = categoryName.trim();
    if (!name) return;
    createCategory.mutate(name, {
      onSuccess: () => {
        toast('分类已创建', 'success');
        setCategoryDialog(false);
        setCategoryName('');
      },
      onError: (err) => toast(errorText(err), 'error'),
    });
  };

  const renameCurrent = () => {
    if (!currentCategory) return;
    const name = window.prompt('重命名分类', currentCategory.name);
    if (!name || name.trim() === currentCategory.name) return;
    updateCategory.mutate(
      { id: currentCategory.id, name: name.trim() },
      { onError: (err) => toast(errorText(err), 'error') },
    );
  };

  const deleteCurrent = () => {
    if (!currentCategory) return;
    if (!window.confirm(`删除分类「${currentCategory.name}」？条目会变为未分类。`)) return;
    deleteCategory.mutate(
      { id: currentCategory.id, mode: 'detach' },
      {
        onSuccess: () => {
          toast('分类已删除', 'success');
          updateParam({ cid: null });
        },
        onError: (err) => toast(errorText(err), 'error'),
      },
    );
  };

  return (
    <div className="page-library">
      <PageHeader
        title="书架"
        subtitle={total > 0 ? `共 ${total} 本` : '按分类整理你的收藏'}
        actions={
          <>
            <IconButton label="网格视图" active={view === 'grid'} onClick={() => changeView('grid')}>
              <IconGrid size={18} />
            </IconButton>
            <IconButton label="列表视图" active={view === 'list'} onClick={() => changeView('list')}>
              <IconList size={18} />
            </IconButton>
            <button type="button" className={`btn btn-sm ${selectMode ? 'btn-primary' : 'btn-ghost'}`} onClick={() => (selectMode ? exitSelect() : setSelectMode(true))}>
              {selectMode ? '完成' : '管理'}
            </button>
          </>
        }
      />

      <div className="library-layout">
        <aside className="category-panel">
          <div className="category-head">
            <span>分类</span>
            <IconButton label="新建分类" size="sm" onClick={() => setCategoryDialog(true)}>
              <IconPlus size={16} />
            </IconButton>
          </div>
          <div className="category-list">
            <button
              type="button"
              className={`category-item${categoryId === null ? ' is-active' : ''}`}
              onClick={() => updateParam({ cid: null, page: null })}
            >
              <span>全部</span>
              <span className="category-count">{total}</span>
            </button>
            {(categories.data?.categories ?? []).map((cat) => (
              <button
                key={cat.id}
                type="button"
                className={`category-item${categoryId === cat.id ? ' is-active' : ''}`}
                onClick={() => updateParam({ cid: String(cat.id), page: null })}
              >
                <span className="category-name">{cat.name}</span>
                <span className="category-count">{cat.count}</span>
              </button>
            ))}
          </div>
          {currentCategory ? (
            <div className="category-actions">
              <button type="button" className="btn btn-ghost btn-sm" onClick={renameCurrent}>
                重命名
              </button>
              <button type="button" className="btn btn-ghost btn-sm btn-danger-text" onClick={deleteCurrent}>
                删除
              </button>
            </div>
          ) : null}
        </aside>

        <div className="library-main">
          <div className="toolbar">
            <label className="select-wrap">
              <IconSort size={16} />
              <select
                className="select"
                value={sort}
                onChange={(e) => updateParam({ sort: e.target.value, page: null })}
              >
                {SORTS.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
            {tag ? (
              <button type="button" className="chip chip-active" onClick={() => updateParam({ tag: null, page: null })}>
                标签：{tag} ×
              </button>
            ) : null}
            {sort === 'manual' && categoryId === null ? (
              <span className="hint">手动排序仅在具体分类内可用</span>
            ) : null}
          </div>

          {allTags.length > 0 ? (
            <div className="tag-filter">
              <TagList tags={allTags} activeTag={tag} onSelect={(t) => updateParam({ tag: tag === t ? null : t, page: null })} />
            </div>
          ) : null}

          {selectMode ? (
            <div className="selection-bar">
              <span>已选 {selected.size} 本</span>
              <div className="selection-actions">
                <select
                  className="select select-sm"
                  value={moveTarget}
                  onChange={(e) => setMoveTarget(e.target.value)}
                >
                  <option value="">未分类</option>
                  {(categories.data?.categories ?? []).map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name}
                    </option>
                  ))}
                </select>
                <button type="button" className="btn btn-sm btn-ghost" disabled={selected.size === 0} onClick={() => void batchMove()}>
                  移动
                </button>
                <button type="button" className="btn btn-sm btn-danger" disabled={selected.size === 0} onClick={() => void batchRemove()}>
                  移出书架
                </button>
              </div>
            </div>
          ) : null}

          {query.isLoading ? (
            <SkeletonGrid count={12} view={view} />
          ) : query.error ? (
            <ErrorState error={query.error} onRetry={() => void query.refetch()} />
          ) : items.length === 0 ? (
            <EmptyState
              icon={<IconBooks size={22} />}
              title={tag || categoryId !== null ? '这里还没有漫画' : '书架是空的'}
              description={
                tag || categoryId !== null
                  ? '换一个筛选条件看看。'
                  : '在漫画详情页点击「加入书架」，或在本地页把漫画加入书架。'
              }
              action={
                <Link to="/sources" className="btn btn-ghost">
                  去浏览源
                </Link>
              }
            />
          ) : (
            <ComicGrid view={view}>
              {items.map((item) => (
                <ComicCard
                  key={item.id}
                  to={itemLink(item)}
                  title={item.title}
                  subtitle={item.subtitle}
                  cover={mediaUrl(item.cover)}
                  badge={item.sourceKey === 'local' ? '本地' : item.sourceKey}
                  progressLabel={
                    item.progress
                      ? `${formatPage(item.progress.page, item.progress.totalPages)} · ${formatRelative(item.lastReadAt ?? item.addedAt)}`
                      : null
                  }
                  view={view}
                  selected={selected.has(item.id)}
                  onClick={selectMode ? () => toggleSelect(item.id) : undefined}
                  corner={
                    sort === 'manual' && !selectMode ? (
                      <div className="card-move">
                        <IconButton label="上移" size="sm" onClick={() => moveBy(item.id, -1)}>
                          <IconArrowUp size={14} />
                        </IconButton>
                        <IconButton label="下移" size="sm" onClick={() => moveBy(item.id, 1)}>
                          <IconArrowDown size={14} />
                        </IconButton>
                      </div>
                    ) : selectMode ? (
                      <input
                        type="checkbox"
                        className="card-checkbox"
                        checked={selected.has(item.id)}
                        onChange={() => toggleSelect(item.id)}
                        onClick={(e) => e.stopPropagation()}
                        aria-label={`选择 ${item.title}`}
                      />
                    ) : (
                      <button
                        type="button"
                        className="card-menu-btn"
                        aria-label="移出书架"
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setRemoveTarget(item);
                        }}
                      >
                        ⋯
                      </button>
                    )
                  }
                />
              ))}
            </ComicGrid>
          )}

          {totalPages > 1 ? (
            <div className="pager">
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={page <= 1}
                onClick={() => updateParam({ page: String(page - 1) })}
              >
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
        </div>
      </div>

      <Dialog
        open={categoryDialog}
        title="新建分类"
        onClose={() => setCategoryDialog(false)}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setCategoryDialog(false)}>
              取消
            </button>
            <button type="button" className="btn btn-primary" disabled={!categoryName.trim()} onClick={submitCategory}>
              创建
            </button>
          </>
        }
      >
        <input
          className="input"
          placeholder="分类名称，例如「在看」"
          value={categoryName}
          onChange={(e) => setCategoryName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && submitCategory()}
        />
      </Dialog>

      <Dialog
        open={!!removeTarget}
        title="移出书架"
        description={removeTarget ? `确定把《${removeTarget.title}》移出书架？下载文件不会删除。` : ''}
        onClose={() => setRemoveTarget(null)}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setRemoveTarget(null)}>
              取消
            </button>
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => {
                if (!removeTarget) return;
                removeItem.mutate(removeTarget.id, {
                  onSuccess: () => toast('已移出书架', 'success'),
                  onError: (err) => toast(errorText(err), 'error'),
                });
                setRemoveTarget(null);
              }}
            >
              移出
            </button>
          </>
        }
      />
    </div>
  );
}
