import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { mediaUrl } from '../api/client';
import { useSearch, useSource, useSources } from '../api/queries';
import type { SearchOption } from '../api/types';
import { ComicCard, ComicGrid } from '../components/ComicCard';
import { PageHeader } from '../components/AppShell';
import { EmptyState, ErrorState, SkeletonGrid } from '../components/Feedback';
import { IconSearch } from '../components/icons';
import { useDocumentTitle } from '../lib/hooks';
import { errorInfo } from '../lib/errors';

function defaultOptionValue(option: SearchOption): string {
  if (option.type === 'multi-select') {
    const value = option.default ?? (option.options[0] ?? '');
    return Array.isArray(value) ? (value[0] ?? '') : String(value);
  }
  const value = option.default;
  if (Array.isArray(value)) return value[0] ?? option.options[0] ?? '';
  return value ?? option.options[0] ?? '';
}

export default function Search() {
  useDocumentTitle('搜索');
  const [params, setParams] = useSearchParams();
  const sources = useSources();
  const enabledSources = useMemo(
    () => (sources.data?.sources ?? []).filter((s) => s.enabled && s.capabilities.search),
    [sources.data?.sources],
  );

  const sourceKey = params.get('source') ?? '';
  const q = params.get('q') ?? '';
  const page = Number(params.get('page') ?? '1') || 1;

  const [keyword, setKeyword] = useState(q);
  const [optionValues, setOptionValues] = useState<Record<string, string | string[]>>({});

  const sourceDetail = useSource(sourceKey || null);
  const searchOptions = sourceDetail.data?.searchOptions ?? [];

  useEffect(() => {
    setKeyword(q);
  }, [q]);

  useEffect(() => {
    if (searchOptions.length === 0) {
      setOptionValues({});
      return;
    }
    const next: Record<string, string | string[]> = {};
    for (const option of searchOptions) {
      next[option.label] = defaultOptionValue(option);
    }
    setOptionValues(next);
  }, [sourceDetail.data?.key, searchOptions.length]);

  const optionsParam = useMemo(() => {
    const parts: string[] = [];
    for (const option of searchOptions) {
      const value = optionValues[option.label];
      if (Array.isArray(value)) {
        value.filter(Boolean).forEach((v) => parts.push(`${option.label}:${v}`));
      } else if (value) {
        parts.push(`${option.label}:${value}`);
      }
    }
    return parts.join(',');
  }, [searchOptions, optionValues]);

  const enabled = !!sourceKey && !!q;
  const result = useSearch(sourceKey || null, q, optionsParam, page, enabled);

  const submit = (nextSource?: string) => {
    const targetSource = nextSource ?? sourceKey;
    const next = new URLSearchParams();
    if (targetSource) next.set('source', targetSource);
    if (keyword.trim()) next.set('q', keyword.trim());
    setParams(next, { replace: false });
  };

  const maxPage = result.data?.maxPage ?? 1;
  const comics = result.data?.comics ?? [];

  return (
    <div className="page-search">
      <PageHeader title="搜索" />

      <form
        className="search-form"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <select
          className="select"
          value={sourceKey}
          onChange={(e) => submit(e.target.value)}
          aria-label="选择源"
        >
          <option value="">选择源…</option>
          {enabledSources.map((source) => (
            <option key={source.key} value={source.key}>
              {source.name}
            </option>
          ))}
        </select>
        <label className="search-box grow">
          <IconSearch size={16} />
          <input
            className="input input-search"
            placeholder="输入关键词"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
          />
        </label>
        <button type="submit" className="btn btn-primary" disabled={!sourceKey || !keyword.trim()}>
          搜索
        </button>
      </form>

      {searchOptions.length > 0 ? (
        <div className="option-row">
          {searchOptions.map((option) => (
            <div key={option.label} className="option-item">
              <span className="option-label">{option.label}</span>
              {option.type === 'multi-select' ? (
                <div className="chip-row">
                  {option.options.map((opt) => {
                    const current = optionValues[option.label];
                    const selected = Array.isArray(current)
                      ? current.includes(opt)
                      : current === opt;
                    return (
                      <button
                        key={opt}
                        type="button"
                        className={`chip${selected ? ' chip-active' : ''}`}
                        onClick={() =>
                          setOptionValues((prev) => {
                            const existing = prev[option.label];
                            const arr = Array.isArray(existing) ? existing : existing ? [existing] : [];
                            const next = selected ? arr.filter((v) => v !== opt) : [...arr, opt];
                            return { ...prev, [option.label]: next };
                          })
                        }
                      >
                        {opt}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <select
                  className="select select-sm"
                  value={String(optionValues[option.label] ?? '')}
                  onChange={(e) => setOptionValues((prev) => ({ ...prev, [option.label]: e.target.value }))}
                >
                  {option.options.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              )}
            </div>
          ))}
        </div>
      ) : null}

      {!sourceKey ? (
        <EmptyState
          icon={<IconSearch size={22} />}
          title="选择一个源开始搜索"
          description={enabledSources.length === 0 ? '当前没有启用的、支持搜索的源。' : undefined}
          action={
            enabledSources.length === 0 ? (
              <Link to="/sources" className="btn btn-ghost">
                去导入源
              </Link>
            ) : undefined
          }
        />
      ) : !q ? (
        <EmptyState title="输入关键词" description="回车或点击搜索。" />
      ) : result.isLoading ? (
        <SkeletonGrid count={12} />
      ) : result.error ? (
        errorInfo(result.error).needsSourceLogin ? (
          <EmptyState
            title="源需要登录"
            description="请先到源详情页完成账户登录。"
            action={
              <Link to={`/sources/${encodeURIComponent(sourceKey)}`} className="btn btn-primary">
                去登录
              </Link>
            }
          />
        ) : (
          <ErrorState error={result.error} onRetry={() => void result.refetch()} />
        )
      ) : comics.length === 0 ? (
        <EmptyState title="没有搜索结果" description={`关键词「${q}」没有匹配的漫画。`} />
      ) : (
        <>
          <div className="result-head">
            <span className="muted">
              「{q}」共 {comics.length} 条{maxPage > 1 ? ` · 第 ${page}/${maxPage} 页` : ''}
            </span>
          </div>
          <ComicGrid>
            {comics.map((comic) => (
              <ComicCard
                key={`${comic.sourceKey}-${comic.id}`}
                to={`/comic?source=${encodeURIComponent(comic.sourceKey)}&id=${encodeURIComponent(comic.id)}`}
                title={comic.title}
                subtitle={comic.subtitle}
                cover={mediaUrl(comic.cover)}
                tags={comic.tags}
              />
            ))}
          </ComicGrid>
          <div className="pager">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={page <= 1}
              onClick={() => {
                const next = new URLSearchParams(params);
                next.set('page', String(Math.max(1, page - 1)));
                setParams(next, { replace: true });
              }}
            >
              上一页
            </button>
            <span className="pager-info">
              {page} / {maxPage || '?'}
            </span>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={(maxPage > 0 && page >= maxPage) || result.data?.next === null}
              onClick={() => {
                const next = new URLSearchParams(params);
                next.set('page', String(page + 1));
                setParams(next, { replace: true });
              }}
            >
              下一页
            </button>
          </div>
        </>
      )}
    </div>
  );
}
