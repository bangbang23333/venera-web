import { useState } from 'react';
import { PageHeader } from '../components/AppShell';
import { useNavigate } from 'react-router-dom';
import {
  useClearCache,
  useLogout,
  useLogoutAll,
  usePatchSettings,
  useSettings,
  useSystemInfo,
  useSystemLogs,
} from '../api/queries';
import { ErrorState, Skeleton } from '../components/Feedback';
import { Dialog } from '../components/Overlay';
import {
  IconAlert,
  IconClock,
  IconRefresh,
  IconSettings,
  IconTrash,
  IconUser,
} from '../components/icons';
import { formatBytes, formatDateTime, formatNumber, formatRelative } from '../lib/format';
import { useDocumentTitle } from '../lib/hooks';
import { errorText } from '../lib/errors';
import { toast, useSseStatus } from '../lib/stores';
import { READER_MODES, MODE_LABELS } from '../features/reader/useReaderState';

const THEMES = [
  { value: 'system', label: '跟随系统' },
  { value: 'dark', label: '深色' },
  { value: 'light', label: '浅色' },
] as const;

const ACCENTS = ['violet', 'blue', 'green', 'amber', 'rose'];

const LIBRARY_SORTS = [
  { value: 'added_desc', label: '最近加入' },
  { value: 'added_asc', label: '最早加入' },
  { value: 'title', label: '标题' },
  { value: 'last_read', label: '最近阅读' },
];

const CACHE_SCOPES: { scope: 'thumbs' | 'images' | 'archives' | 'all'; label: string }[] = [
  { scope: 'thumbs', label: '缩略图缓存' },
  { scope: 'images', label: '页面图片缓存' },
  { scope: 'archives', label: '归档缓存' },
  { scope: 'all', label: '全部缓存' },
];

export default function Settings() {
  useDocumentTitle('设置');
  const navigate = useNavigate();
  const settings = useSettings();
  const patch = usePatchSettings();
  const info = useSystemInfo();
  const logs = useSystemLogs(200);
  const clearCache = useClearCache();
  const logout = useLogout();
  const logoutAll = useLogoutAll();
  const sse = useSseStatus();

  const [clearOpen, setClearOpen] = useState(false);

  const data = settings.data;

  const update = (patchBody: Parameters<typeof patch.mutate>[0]) => {
    patch.mutate(patchBody, { onError: (err) => toast(errorText(err), 'error') });
  };

  const doLogout = () => {
    logout.mutate(undefined, {
      onSuccess: () => {
        toast('已退出登录', 'success');
        navigate('/login', { replace: true });
      },
      onError: (err) => toast(errorText(err), 'error'),
    });
  };

  return (
    <div className="page-settings">
      <PageHeader title="设置" subtitle="阅读偏好、外观与系统" />

      {settings.isLoading ? (
        <div className="settings-stack">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} height={120} radius="14px" />
          ))}
        </div>
      ) : settings.error || !data ? (
        <ErrorState error={settings.error ?? new Error('设置加载失败')} onRetry={() => void settings.refetch()} />
      ) : (
        <div className="settings-stack">
          <section className="settings-card">
            <h2 className="settings-card-title">
              <IconSettings size={16} /> 阅读
            </h2>
            <label className="setting-row">
              <span className="setting-text">
                <span className="setting-label">默认阅读模式</span>
                <span className="setting-hint">阅读器内可随时切换</span>
              </span>
              <select
                className="select select-sm"
                value={data.reader.mode}
                onChange={(e) => update({ reader: { mode: e.target.value as typeof data.reader.mode } })}
              >
                {READER_MODES.map((mode) => (
                  <option key={mode} value={mode}>
                    {MODE_LABELS[mode]}
                  </option>
                ))}
              </select>
            </label>
            <label className="setting-row">
              <span className="setting-text">
                <span className="setting-label">宽图拆分</span>
                <span className="setting-hint">把宽幅跨页拆成左右两屏</span>
              </span>
              <select
                className="select select-sm"
                value={data.reader.splitWideImages}
                onChange={(e) =>
                  update({ reader: { splitWideImages: e.target.value as typeof data.reader.splitWideImages } })
                }
              >
                <option value="off">关闭</option>
                <option value="auto">自动（按比例）</option>
                <option value="always">总是拆分</option>
              </select>
            </label>
            <label className="setting-row">
              <span className="setting-text">
                <span className="setting-label">拆分阈值</span>
                <span className="setting-hint">宽/高 大于该值视为宽图</span>
              </span>
              <input
                className="input input-number"
                type="number"
                min={0.8}
                max={3}
                step={0.1}
                value={data.reader.splitThreshold}
                onChange={(e) => {
                  const value = Number(e.target.value);
                  if (Number.isFinite(value)) update({ reader: { splitThreshold: value } });
                }}
              />
            </label>
            <label className="setting-row">
              <span className="setting-text">
                <span className="setting-label">预加载页数</span>
              </span>
              <input
                className="input input-number"
                type="number"
                min={0}
                max={10}
                step={1}
                value={data.reader.preloadCount}
                onChange={(e) => {
                  const value = Number(e.target.value);
                  if (Number.isFinite(value)) update({ reader: { preloadCount: value } });
                }}
              />
            </label>
            <label className="setting-row">
              <span className="setting-text">
                <span className="setting-label">夜间模式</span>
                <span className="setting-hint">仅压暗界面与阅读器背景</span>
              </span>
              <span className="switch">
                <input
                  type="checkbox"
                  checked={data.reader.nightMode}
                  onChange={(e) => update({ reader: { nightMode: e.target.checked } })}
                />
                <span className="switch-track" />
              </span>
            </label>
            <label className="setting-row">
              <span className="setting-text">
                <span className="setting-label">连续模式跨章连读</span>
                <span className="setting-hint">滚动到章末自动接下一章</span>
              </span>
              <span className="switch">
                <input
                  type="checkbox"
                  checked={data.reader.continuousAcrossChapters}
                  onChange={(e) => update({ reader: { continuousAcrossChapters: e.target.checked } })}
                />
                <span className="switch-track" />
              </span>
            </label>
          </section>

          <section className="settings-card">
            <h2 className="settings-card-title">外观</h2>
            <div className="setting-row">
              <span className="setting-text">
                <span className="setting-label">主题</span>
              </span>
              <div className="segmented">
                {THEMES.map((theme) => (
                  <button
                    key={theme.value}
                    type="button"
                    className={`segmented-item${data.appearance.theme === theme.value ? ' is-active' : ''}`}
                    onClick={() => update({ appearance: { theme: theme.value } })}
                  >
                    {theme.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="setting-row">
              <span className="setting-text">
                <span className="setting-label">强调色</span>
              </span>
              <div className="accent-row">
                {ACCENTS.map((accent) => (
                  <button
                    key={accent}
                    type="button"
                    aria-label={`强调色 ${accent}`}
                    className={`accent-dot accent-${accent}${data.appearance.accent === accent ? ' is-active' : ''}`}
                    onClick={() => update({ appearance: { accent } })}
                  />
                ))}
              </div>
            </div>
          </section>

          <section className="settings-card">
            <h2 className="settings-card-title">书架</h2>
            <label className="setting-row">
              <span className="setting-text">
                <span className="setting-label">默认排序</span>
              </span>
              <select
                className="select select-sm"
                value={data.library.sort}
                onChange={(e) => update({ library: { sort: e.target.value } })}
              >
                {LIBRARY_SORTS.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
            <div className="setting-row">
              <span className="setting-text">
                <span className="setting-label">默认视图</span>
              </span>
              <div className="segmented">
                <button
                  type="button"
                  className={`segmented-item${data.library.view === 'grid' ? ' is-active' : ''}`}
                  onClick={() => update({ library: { view: 'grid' } })}
                >
                  网格
                </button>
                <button
                  type="button"
                  className={`segmented-item${data.library.view === 'list' ? ' is-active' : ''}`}
                  onClick={() => update({ library: { view: 'list' } })}
                >
                  列表
                </button>
              </div>
            </div>
          </section>

          <section className="settings-card">
            <h2 className="settings-card-title">下载</h2>
            <label className="setting-row">
              <span className="setting-text">
                <span className="setting-label">并发数</span>
                <span className="setting-hint">同时下载的任务数</span>
              </span>
              <input
                className="input input-number"
                type="number"
                min={1}
                max={8}
                step={1}
                value={data.downloads.concurrency}
                onChange={(e) => {
                  const value = Number(e.target.value);
                  if (Number.isFinite(value)) update({ downloads: { concurrency: value } });
                }}
              />
            </label>
            <label className="setting-row">
              <span className="setting-text">
                <span className="setting-label">自动开始</span>
                <span className="setting-hint">加入队列后立即开始下载</span>
              </span>
              <span className="switch">
                <input
                  type="checkbox"
                  checked={data.downloads.autoStart}
                  onChange={(e) => update({ downloads: { autoStart: e.target.checked } })}
                />
                <span className="switch-track" />
              </span>
            </label>
          </section>

          <section className="settings-card">
            <h2 className="settings-card-title">
              <IconTrash size={16} /> 缓存
            </h2>
            {info.data ? (
              <div className="cache-grid">
                <div className="cache-item">
                  <span className="cache-label">缩略图</span>
                  <span className="cache-value">{formatBytes(info.data.cache.thumbsBytes)}</span>
                </div>
                <div className="cache-item">
                  <span className="cache-label">图片</span>
                  <span className="cache-value">{formatBytes(info.data.cache.imagesBytes)}</span>
                </div>
                <div className="cache-item">
                  <span className="cache-label">其他</span>
                  <span className="cache-value">{formatBytes(info.data.cache.otherBytes)}</span>
                </div>
              </div>
            ) : (
              <div className="muted">缓存统计加载中…</div>
            )}
            <div className="chip-row">
              {CACHE_SCOPES.map((item) => (
                <button
                  key={item.scope}
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={clearCache.isPending}
                  onClick={() =>
                    clearCache.mutate(item.scope, {
                      onSuccess: (res) =>
                        toast(`清理 ${item.label}，释放 ${formatBytes(res?.freedBytes ?? 0)}`, 'success'),
                      onError: (err) => toast(errorText(err), 'error'),
                    })
                  }
                >
                  {item.label}
                </button>
              ))}
            </div>
          </section>

          <section className="settings-card">
            <h2 className="settings-card-title">
              <IconUser size={16} /> 账户
            </h2>
            <div className="setting-row">
              <span className="setting-text">
                <span className="setting-label">当前会话</span>
                <span className="setting-hint">实时连接：{sse === 'online' ? '正常' : sse === 'connecting' ? '连接中' : '中断'}</span>
              </span>
              <button type="button" className="btn btn-ghost btn-sm" onClick={doLogout}>
                退出登录
              </button>
            </div>
            <div className="setting-row">
              <span className="setting-text">
                <span className="setting-label">退出所有设备</span>
                <span className="setting-hint">吊销全部会话，所有设备需重新登录</span>
              </span>
              <button type="button" className="btn btn-ghost btn-sm btn-danger-text" onClick={() => setClearOpen(true)}>
                退出所有
              </button>
            </div>
          </section>

          <section className="settings-card">
            <h2 className="settings-card-title">系统信息</h2>
            {info.isLoading ? (
              <Skeleton height={90} radius="10px" />
            ) : info.error ? (
              <ErrorState compact error={info.error} onRetry={() => void info.refetch()} />
            ) : info.data ? (
              <dl className="info-grid">
                <div>
                  <dt>服务端版本</dt>
                  <dd>{info.data.version}</dd>
                </div>
                <div>
                  <dt>Node</dt>
                  <dd>{info.data.node}</dd>
                </div>
                <div>
                  <dt>basePath</dt>
                  <dd className="mono">{info.data.basePath}</dd>
                </div>
                <div>
                  <dt>数据目录</dt>
                  <dd className="mono">{info.data.dataDir}</dd>
                </div>
                <div>
                  <dt>启动时间</dt>
                  <dd>{formatDateTime(info.data.startedAt)}</dd>
                </div>
                <div>
                  <dt>已加载源</dt>
                  <dd>
                    {info.data.runtime.sourcesLoaded} 个
                    {info.data.runtime.sourcesFailed > 0 ? ` · 失败 ${info.data.runtime.sourcesFailed}` : ''}
                  </dd>
                </div>
                <div>
                  <dt>书架</dt>
                  <dd>
                    {formatNumber(info.data.library.libraryItems)} 条 · 进度 {formatNumber(info.data.library.progress)}
                  </dd>
                </div>
                <div>
                  <dt>缓存合计</dt>
                  <dd>
                    {formatBytes(
                      (info.data.cache.thumbsBytes ?? 0) +
                        (info.data.cache.imagesBytes ?? 0) +
                        (info.data.cache.otherBytes ?? 0),
                    )}
                  </dd>
                </div>
              </dl>
            ) : null}

            <div className="roots-table">
              {(info.data?.roots ?? []).map((root) => (
                <div key={root.id} className="root-row">
                  <span className="mono">{root.path}</span>
                  <span className="muted">
                    {root.comicCount} 本 · {root.enabled ? '已启用' : '已停用'}
                    {root.lastScanAt ? ` · ${formatRelative(root.lastScanAt)}扫描` : ''}
                  </span>
                </div>
              ))}
            </div>
          </section>

          <section className="settings-card">
            <h2 className="settings-card-title">
              <IconClock size={16} /> 系统日志
            </h2>
            <div className="log-head">
              <span className="muted">最近 200 条</span>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => void logs.refetch()}>
                <IconRefresh size={14} /> 刷新
              </button>
            </div>
            {logs.isLoading ? (
              <Skeleton height={120} radius="10px" />
            ) : logs.error ? (
              <ErrorState compact error={logs.error} onRetry={() => void logs.refetch()} />
            ) : (logs.data?.lines ?? []).length === 0 ? (
              <div className="muted">暂无日志</div>
            ) : (
              <div className="log-viewer mono">
                {(logs.data?.lines ?? []).slice(-200).reverse().map((line, i) => (
                  <div key={`${line.time}-${i}`} className={`log-line log-${line.level}`}>
                    <span className="log-time">{formatDateTime(line.time)}</span>
                    <span className="log-level">{line.level}</span>
                    <span className="log-source">{line.source}</span>
                    <span className="log-message">{line.message}</span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="settings-card">
            <h2 className="settings-card-title">
              <IconAlert size={16} /> 关于
            </h2>
            <p className="muted">
              Venera Web {typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.1.0'} · 自托管漫画阅读器，
              支持本地漫画与 Venera JS 源。
            </p>
            <p className="muted small">
              PWA 已启用：可在浏览器菜单中「添加到主屏幕」获得独立窗口体验；离线时仅能访问已缓存资源。
            </p>
          </section>
        </div>
      )}

      <Dialog
        open={clearOpen}
        title="退出所有设备"
        description="所有已登录设备会立即失效，需要重新输入密码。"
        onClose={() => setClearOpen(false)}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setClearOpen(false)}>
              取消
            </button>
            <button
              type="button"
              className="btn btn-danger"
              onClick={() =>
                logoutAll.mutate(undefined, {
                  onSuccess: () => {
                    toast('已退出所有设备', 'success');
                    navigate('/login', { replace: true });
                  },
                  onError: (err) => toast(errorText(err), 'error'),
                })
              }
            >
              确认退出
            </button>
          </>
        }
      />
    </div>
  );
}
