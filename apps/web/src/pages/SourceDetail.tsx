import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { mediaUrl } from '../api/client';
import {
  useExplore,
  useExplorePages,
  useReloadSource,
  useSource,
  useSourceCookieLogin,
  useSourceLogin,
  useSourceLogout,
  useSources,
  useToggleSource,
} from '../api/queries';
import { ComicCard, ComicGrid } from '../components/ComicCard';
import { PageHeader } from '../components/AppShell';
import { EmptyState, ErrorState, SkeletonGrid } from '../components/Feedback';
import {
  IconCheck,
  IconLock,
  IconRefresh,
  IconSearch,
  IconUser,
} from '../components/icons';
import { useDocumentTitle } from '../lib/hooks';
import { errorText, errorInfo } from '../lib/errors';
import { toast } from '../lib/stores';

type Tab = 'explore' | 'account' | 'settings';

export default function SourceDetail() {
  const { key } = useParams<{ key: string }>();
  const detail = useSource(key ?? null);
  const sourcesList = useSources();
  const explorePages = useExplorePages(key ?? null);
  const toggle = useToggleSource();
  const reload = useReloadSource();
  const login = useSourceLogin();
  const cookieLogin = useSourceCookieLogin();
  const logout = useSourceLogout();

  const [tab, setTab] = useState<Tab>('explore');
  const [exploreIndex, setExploreIndex] = useState(0);
  const [page, setPage] = useState(1);
  const [cursor, setCursor] = useState<string | null>(null);
  const [account, setAccount] = useState('');
  const [password, setPassword] = useState('');
  const [cookieValues, setCookieValues] = useState<string[]>([]);

  const source = detail.data;
  useDocumentTitle(source?.name ?? '源详情');

  const explore = useExplore(key ?? null, exploreIndex, page, cursor, tab === 'explore' && !!source);

  useEffect(() => {
    setPage(1);
    setCursor(null);
  }, [exploreIndex]);

  useEffect(() => {
    if (!source) return;
    const fields = source.account.cookieFields ?? ['Cookie'];
    setCookieValues(fields.map(() => ''));
  }, [source?.key]);

  const explorePageList = explorePages.data?.pages ?? [];
  const activePageMeta = explorePageList.find((p) => p.index === exploreIndex) ?? null;

  const parts = useMemo(() => {
    if (!explore.data) return null;
    if (explore.data.kind === 'parts') return explore.data.parts;
    return null;
  }, [explore.data]);

  const comicsResult = explore.data?.kind === 'comics' ? explore.data : null;
  const maxPage = comicsResult?.maxPage ?? 1;

  if (detail.isLoading) {
    return (
      <div className="page-source-detail">
        <PageHeader title="源详情" backTo="/sources" />
        <SkeletonGrid count={8} />
      </div>
    );
  }

  if (detail.error || !source) {
    return (
      <div className="page-source-detail">
        <PageHeader title="源详情" backTo="/sources" />
        <ErrorState error={detail.error ?? new Error('源不存在')} onRetry={() => void detail.refetch()} />
      </div>
    );
  }

  const caps = source.capabilities;
  const cookieFields = source.account.cookieFields ?? ['Cookie'];
  const enabled = sourcesList.data?.sources.find((s) => s.key === source.key)?.enabled ?? true;

  return (
    <div className="page-source-detail">
      <PageHeader
        title={source.name}
        subtitle={`${source.key} · v${source.version}`}
        backTo="/sources"
        actions={
          <>
            <label className="switch" title={enabled ? '停用源' : '启用源'}>
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) =>
                  toggle.mutate(
                    { key: source.key, enabled: e.target.checked },
                    { onError: (err) => toast(errorText(err), 'error') },
                  )
                }
              />
              <span className="switch-track" />
            </label>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() =>
                reload.mutate(source.key, {
                  onSuccess: () => toast('已重载脚本', 'success'),
                  onError: (err) => toast(errorText(err), 'error'),
                })
              }
            >
              <IconRefresh size={16} />
              <span>重载</span>
            </button>
            {caps.search ? (
              <Link to={`/search?source=${encodeURIComponent(source.key)}`} className="btn btn-primary btn-sm">
                <IconSearch size={16} />
                <span>搜索</span>
              </Link>
            ) : null}
          </>
        }
      />

      <div className="source-summary">
        <div className="source-summary-caps">
          {source.isLogged ? (
            <span className="badge badge-ok">
              <IconCheck size={12} /> 已登录
            </span>
          ) : caps.account ? (
            <span className="badge badge-warn">
              <IconLock size={12} /> 未登录
            </span>
          ) : (
            <span className="badge">无需登录</span>
          )}
          {caps.explore ? <span className="cap-badge">发现</span> : null}
          {caps.search ? <span className="cap-badge">搜索</span> : null}
          {caps.cookiesLogin ? <span className="cap-badge">Cookie 登录</span> : null}
          {caps.settings ? <span className="cap-badge">源设置</span> : null}
        </div>
      </div>

      <div className="tab-row">
        <button type="button" className={`tab${tab === 'explore' ? ' is-active' : ''}`} onClick={() => setTab('explore')}>
          发现
        </button>
        <button type="button" className={`tab${tab === 'account' ? ' is-active' : ''}`} onClick={() => setTab('account')}>
          账户
        </button>
        <button type="button" className={`tab${tab === 'settings' ? ' is-active' : ''}`} onClick={() => setTab('settings')}>
          源设置
        </button>
      </div>

      {tab === 'explore' ? (
        <section className="detail-section">
          {!caps.explore ? (
            <EmptyState title="该源不支持发现页" description="可以直接使用搜索。" />
          ) : explorePages.isLoading ? (
            <SkeletonGrid count={8} />
          ) : explorePages.error ? (
            <ErrorState error={explorePages.error} onRetry={() => void explorePages.refetch()} />
          ) : (
            <>
              <div className="chip-row">
                {explorePageList.map((p) => (
                  <button
                    key={p.index}
                    type="button"
                    className={`chip${exploreIndex === p.index ? ' chip-active' : ''}`}
                    onClick={() => setExploreIndex(p.index)}
                  >
                    {p.title}
                  </button>
                ))}
                {explorePageList.length === 0 ? <span className="muted">源未定义发现分区</span> : null}
              </div>

              {explore.isLoading ? (
                <SkeletonGrid count={12} />
              ) : explore.error ? (
                errorInfo(explore.error).needsSourceLogin ? (
                  <EmptyState
                    title="需要登录"
                    description="该分区需要账户登录后才能浏览。"
                    action={
                      <button type="button" className="btn btn-primary" onClick={() => setTab('account')}>
                        去登录
                      </button>
                    }
                  />
                ) : (
                  <ErrorState error={explore.error} onRetry={() => void explore.refetch()} />
                )
              ) : parts ? (
                <div className="explore-parts">
                  {parts.map((part) => (
                    <div key={part.title} className="explore-part">
                      <h3 className="section-title">{part.title}</h3>
                      {part.comics.length === 0 ? (
                        <p className="muted">该分区暂无内容</p>
                      ) : (
                        <ComicGrid>
                          {part.comics.map((comic) => (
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
                      )}
                    </div>
                  ))}
                </div>
              ) : comicsResult ? (
                <>
                  {comicsResult.comics.length === 0 ? (
                    <EmptyState title="这个分区没有内容" description={activePageMeta?.title} />
                  ) : (
                    <ComicGrid>
                      {comicsResult.comics.map((comic) => (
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
                  )}
                  <div className="pager">
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={page <= 1}
                      onClick={() => {
                        setPage((p) => Math.max(1, p - 1));
                        setCursor(null);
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
                      disabled={maxPage > 0 && page >= maxPage && !comicsResult.next}
                      onClick={() => {
                        if (comicsResult.next) setCursor(comicsResult.next);
                        setPage((p) => p + 1);
                      }}
                    >
                      下一页
                    </button>
                  </div>
                </>
              ) : null}
            </>
          )}
        </section>
      ) : null}

      {tab === 'account' ? (
        <section className="detail-section">
          {source.account.registerWebsite ? (
            <p className="muted">
              注册地址：
              <a href={source.account.registerWebsite} target="_blank" rel="noreferrer noopener" className="link">
                {source.account.registerWebsite}
              </a>
            </p>
          ) : null}

          {caps.account ? (
            <div className="panel">
              <h3 className="panel-title">
                <IconUser size={16} /> 账户密码登录
              </h3>
              <div className="field">
                <span className="field-label">账号</span>
                <input className="input" value={account} onChange={(e) => setAccount(e.target.value)} autoComplete="username" />
              </div>
              <div className="field">
                <span className="field-label">密码</span>
                <input
                  className="input"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                />
              </div>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!account.trim() || !password || login.isPending}
                onClick={() =>
                  login.mutate(
                    { key: source.key, account: account.trim(), password },
                    {
                      onSuccess: () => {
                        toast('登录成功', 'success');
                        setPassword('');
                      },
                      onError: (err) => toast(errorText(err), 'error'),
                    },
                  )
                }
              >
                登录
              </button>
            </div>
          ) : null}

          {caps.cookiesLogin ? (
            <div className="panel">
              <h3 className="panel-title">Cookie 登录</h3>
              {cookieFields.map((field, i) => (
                <div key={field} className="field">
                  <span className="field-label">{field}</span>
                  <textarea
                    className="input textarea mono"
                    rows={3}
                    value={cookieValues[i] ?? ''}
                    onChange={(e) =>
                      setCookieValues((prev) => {
                        const next = [...prev];
                        next[i] = e.target.value;
                        return next;
                      })
                    }
                    placeholder="粘贴对应 Cookie 值"
                  />
                </div>
              ))}
              <button
                type="button"
                className="btn btn-primary"
                disabled={cookieValues.every((v) => !v.trim()) || cookieLogin.isPending}
                onClick={() =>
                  cookieLogin.mutate(
                    { key: source.key, values: cookieValues.map((v) => v.trim()).filter(Boolean) },
                    {
                      onSuccess: (data) => {
                        if (data?.ok === false) toast('Cookie 校验失败', 'error');
                        else toast('登录成功', 'success');
                      },
                      onError: (err) => toast(errorText(err), 'error'),
                    },
                  )
                }
              >
                提交 Cookie
              </button>
            </div>
          ) : null}

          {source.isLogged && caps.account ? (
            <button
              type="button"
              className="btn btn-ghost btn-danger-text"
              onClick={() =>
                logout.mutate(source.key, {
                  onSuccess: () => toast('已退出登录', 'success'),
                  onError: (err) => toast(errorText(err), 'error'),
                })
              }
            >
              退出该源登录
            </button>
          ) : null}

          {!caps.account && !caps.cookiesLogin ? (
            <EmptyState title="该源不需要账户" description="公开源无需登录即可浏览。" />
          ) : null}
        </section>
      ) : null}

      {tab === 'settings' ? (
        <section className="detail-section">
          {!source.settingsSchema || Object.keys(source.settingsSchema).length === 0 ? (
            <EmptyState title="没有可展示的源设置" description="该源未声明 settingsSchema。" />
          ) : (
            <div className="schema-table">
              {Object.entries(source.settingsSchema).map(([name, def]) => (
                <div key={name} className="schema-row">
                  <div className="schema-name">
                    <span className="mono">{name}</span>
                    <span className="muted">{def.title}</span>
                  </div>
                  <div className="schema-value">
                    <span className="badge">{def.type}</span>
                    {def.type === 'select' ? (
                      <span className="muted">
                        默认 {String(def.default ?? '—')} · {def.options.length} 个选项
                      </span>
                    ) : def.type === 'switch' ? (
                      <span className="muted">默认 {def.default ? '开' : '关'}</span>
                    ) : def.type === 'input' ? (
                      <span className="muted">默认 {String(def.default ?? '空')}</span>
                    ) : (
                      <span className="muted">由源回调处理</span>
                    )}
                  </div>
                </div>
              ))}
              <p className="muted">源设置当前为只读展示，修改请直接编辑源脚本。</p>
            </div>
          )}
        </section>
      ) : null}
    </div>
  );
}
