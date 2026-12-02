import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  useDeleteSource,
  useImportFromDir,
  useImportSourceCode,
  useImportSourceFile,
  useReloadSource,
  useSources,
  useToggleSource,
} from '../api/queries';
import type { SourceInfo } from '../api/types';
import { PageHeader } from '../components/AppShell';
import { Dialog } from '../components/Overlay';
import { EmptyState, ErrorState, Skeleton } from '../components/Feedback';
import { IconButton } from '../components/IconButton';
import {
  IconCheck,
  IconLock,
  IconPlus,
  IconRefresh,
  IconSearch,
  IconTrash,
  IconUpload,
} from '../components/icons';
import { useDocumentTitle } from '../lib/hooks';
import { errorText } from '../lib/errors';
import { toast } from '../lib/stores';

type ImportTab = 'code' | 'file' | 'dir';

function capabilityBadges(source: SourceInfo) {
  const caps = source.capabilities;
  const list: string[] = [];
  if (caps.search) list.push('搜索');
  if (caps.explore) list.push('发现');
  if (caps.account) list.push('账户');
  if (caps.cookiesLogin) list.push('Cookie 登录');
  if (caps.settings) list.push('设置');
  if (caps.archive) list.push('归档');
  if (caps.favorite) list.push('收藏');
  return list;
}

export default function Sources() {
  useDocumentTitle('源管理');
  const sources = useSources();
  const toggle = useToggleSource();
  const remove = useDeleteSource();
  const reload = useReloadSource();
  const importCode = useImportSourceCode();
  const importFile = useImportSourceFile();
  const importDir = useImportFromDir();
  const fileRef = useRef<HTMLInputElement | null>(null);

  const [importOpen, setImportOpen] = useState(false);
  const [tab, setTab] = useState<ImportTab>('code');
  const [code, setCode] = useState('');
  const [fileName, setFileName] = useState('source.js');
  const [dirPath, setDirPath] = useState('');
  const [overwrite, setOverwrite] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<SourceInfo | null>(null);

  const closeImport = () => {
    setImportOpen(false);
    setCode('');
    setFileName('source.js');
    setDirPath('');
    setOverwrite(false);
  };

  const handleImport = () => {
    if (tab === 'code') {
      if (!code.trim()) return;
      importCode.mutate(
        { code, fileName: fileName.trim() || 'source.js', overwrite },
        {
          onSuccess: () => {
            toast('源导入成功', 'success');
            closeImport();
          },
          onError: (err) => toast(errorText(err), 'error'),
        },
      );
      return;
    }
    if (tab === 'dir') {
      if (!dirPath.trim()) return;
      importDir.mutate(dirPath.trim(), {
        onSuccess: (data) => {
          toast(`导入成功 ${data.imported.length} 个${data.failed.length ? `，失败 ${data.failed.length} 个` : ''}`, 'success');
          closeImport();
        },
        onError: (err) => toast(errorText(err), 'error'),
      });
    }
  };

  const list = sources.data?.sources ?? [];

  return (
    <div className="page-sources">
      <PageHeader
        title="源管理"
        subtitle="Venera 兼容的 JS 源脚本"
        actions={
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setImportOpen(true)}>
            <IconPlus size={16} />
            <span>导入源</span>
          </button>
        }
      />

      {sources.isLoading ? (
        <div className="source-list">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} height={112} radius="14px" />
          ))}
        </div>
      ) : sources.error ? (
        <ErrorState error={sources.error} onRetry={() => void sources.refetch()} />
      ) : list.length === 0 ? (
        <EmptyState
          title="还没有导入任何源"
          description="导入 Venera 的 JS 源脚本即可开始浏览在线漫画。"
          action={
            <button type="button" className="btn btn-primary" onClick={() => setImportOpen(true)}>
              导入源
            </button>
          }
        />
      ) : (
        <div className="source-list">
          {list.map((source) => (
            <div key={source.key} className={`source-card${source.enabled ? '' : ' is-disabled'}`}>
              <div className="source-head">
                <div className="source-title-wrap">
                  <Link to={`/sources/${encodeURIComponent(source.key)}`} className="source-name">
                    {source.name}
                  </Link>
                  <span className="source-key mono">{source.key}</span>
                  <span className="badge">v{source.version}</span>
                  {source.isLogged ? (
                    <span className="badge badge-ok">
                      <IconCheck size={12} /> 已登录
                    </span>
                  ) : source.capabilities.account ? (
                    <span className="badge badge-warn">
                      <IconLock size={12} /> 未登录
                    </span>
                  ) : null}
                </div>
                <div className="source-actions">
                  <label className="switch" title={source.enabled ? '停用源' : '启用源'}>
                    <input
                      type="checkbox"
                      checked={source.enabled}
                      onChange={(e) =>
                        toggle.mutate(
                          { key: source.key, enabled: e.target.checked },
                          { onError: (err) => toast(errorText(err), 'error') },
                        )
                      }
                    />
                    <span className="switch-track" />
                  </label>
                  <IconButton
                    label="重载脚本"
                    size="sm"
                    onClick={() =>
                      reload.mutate(source.key, {
                        onSuccess: () => toast('已重载', 'success'),
                        onError: (err) => toast(errorText(err), 'error'),
                      })
                    }
                  >
                    <IconRefresh size={16} />
                  </IconButton>
                  <IconButton label="删除源" size="sm" onClick={() => setDeleteTarget(source)}>
                    <IconTrash size={16} />
                  </IconButton>
                </div>
              </div>

              <div className="source-caps">
                {capabilityBadges(source).map((cap) => (
                  <span key={cap} className="cap-badge">
                    {cap}
                  </span>
                ))}
                {capabilityBadges(source).length === 0 ? <span className="muted">无扩展能力</span> : null}
              </div>

              {source.lastError ? <div className="source-error">{source.lastError}</div> : null}

              <div className="source-links">
                <Link to={`/sources/${encodeURIComponent(source.key)}`} className="link">
                  发现与账户
                </Link>
                {source.capabilities.search ? (
                  <Link to={`/search?source=${encodeURIComponent(source.key)}`} className="link">
                    <IconSearch size={13} /> 搜索
                  </Link>
                ) : null}
                {source.url ? (
                  <a href={source.url} target="_blank" rel="noreferrer noopener" className="link">
                    源站点
                  </a>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      )}

      <Dialog
        open={importOpen}
        title="导入源"
        onClose={closeImport}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={closeImport}>
              取消
            </button>
            {tab === 'file' ? (
              <button type="button" className="btn btn-primary" onClick={() => fileRef.current?.click()} disabled={importFile.isPending}>
                <IconUpload size={16} />
                <span>选择文件</span>
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleImport}
                disabled={importCode.isPending || importDir.isPending || (tab === 'code' ? !code.trim() : !dirPath.trim())}
              >
                导入
              </button>
            )}
          </>
        }
      >
        <div className="tab-row">
          <button type="button" className={`tab${tab === 'code' ? ' is-active' : ''}`} onClick={() => setTab('code')}>
            粘贴代码
          </button>
          <button type="button" className={`tab${tab === 'file' ? ' is-active' : ''}`} onClick={() => setTab('file')}>
            上传文件
          </button>
          <button type="button" className={`tab${tab === 'dir' ? ' is-active' : ''}`} onClick={() => setTab('dir')}>
            从目录导入
          </button>
        </div>

        {tab === 'code' ? (
          <>
            <div className="field">
              <span className="field-label">文件名</span>
              <input className="input" value={fileName} onChange={(e) => setFileName(e.target.value)} placeholder="source.js" />
            </div>
            <div className="field">
              <span className="field-label">脚本内容</span>
              <textarea
                className="input textarea mono"
                rows={12}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="粘贴 Venera 源脚本（.js）内容"
              />
            </div>
            <label className="checkbox-row">
              <input type="checkbox" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} />
              <span>允许覆盖同名源（保留 .bak）</span>
            </label>
          </>
        ) : null}

        {tab === 'file' ? (
          <>
            <p className="muted">选择本地 .js 文件（≤ 5 MB）。</p>
            <input
              ref={fileRef}
              type="file"
              accept=".js,application/javascript,text/javascript"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                importFile.mutate(
                  { file, overwrite },
                  {
                    onSuccess: () => {
                      toast('源导入成功', 'success');
                      closeImport();
                    },
                    onError: (err) => toast(errorText(err), 'error'),
                  },
                );
                e.target.value = '';
              }}
            />
            <label className="checkbox-row">
              <input type="checkbox" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} />
              <span>允许覆盖同名源</span>
            </label>
          </>
        ) : null}

        {tab === 'dir' ? (
          <>
            <div className="field">
              <span className="field-label">服务器目录</span>
              <input
                className="input mono"
                value={dirPath}
                onChange={(e) => setDirPath(e.target.value)}
                placeholder="/venera-appdata/comic_source"
              />
            </div>
            <p className="muted">批量导入目录下的所有 .js 源脚本，路径必须在服务端白名单内。</p>
          </>
        ) : null}
      </Dialog>

      <Dialog
        open={!!deleteTarget}
        title="删除源"
        description={deleteTarget ? `删除「${deleteTarget.name}」的脚本与元数据？已下载内容不受影响。` : ''}
        onClose={() => setDeleteTarget(null)}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setDeleteTarget(null)}>
              取消
            </button>
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => {
                if (!deleteTarget) return;
                remove.mutate(
                  { key: deleteTarget.key },
                  {
                    onSuccess: () => toast('源已删除', 'success'),
                    onError: (err) => toast(errorText(err), 'error'),
                  },
                );
                setDeleteTarget(null);
              }}
            >
              删除
            </button>
          </>
        }
      />
    </div>
  );
}
