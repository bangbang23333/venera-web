import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { mediaUrl } from '../api/client';
import {
  qk,
  useDeleteDownload,
  useDownloadAction,
  useDownloadTask,
  useDownloads,
} from '../api/queries';
import type { DownloadStatus, DownloadTask } from '../api/types';
import { useSseEvent } from '../api/sse';
import { PageHeader } from '../components/AppShell';
import { EmptyState, ErrorState, ProgressBar, Skeleton } from '../components/Feedback';
import { Dialog } from '../components/Overlay';
import { IconButton } from '../components/IconButton';
import { ImageWithFallback } from '../components/ImageWithFallback';
import {
  IconArrowUp,
  IconDownload,
  IconPause,
  IconPlay,
  IconRefresh,
  IconTrash,
} from '../components/icons';
import { formatSpeed, formatRelative } from '../lib/format';
import { useDocumentTitle } from '../lib/hooks';
import { errorText } from '../lib/errors';
import { toast } from '../lib/stores';

const STATUS_LABEL: Record<DownloadStatus, string> = {
  queued: '排队中',
  running: '下载中',
  paused: '已暂停',
  error: '出错',
  done: '已完成',
  canceled: '已取消',
};

function statusTone(status: DownloadStatus): string {
  switch (status) {
    case 'running':
      return 'badge-accent';
    case 'done':
      return 'badge-ok';
    case 'error':
      return 'badge-danger';
    case 'paused':
      return 'badge-warn';
    default:
      return '';
  }
}

function TaskChapters({ taskId }: { taskId: number }) {
  const detail = useDownloadTask(taskId);
  if (detail.isLoading) return <div className="muted">加载章节明细…</div>;
  if (detail.error) return <ErrorState compact error={detail.error} onRetry={() => void detail.refetch()} />;
  const chapters = detail.data?.chapters ?? [];
  if (chapters.length === 0) return <div className="muted">暂无章节信息</div>;
  return (
    <div className="download-chapters">
      {chapters.map((chapter) => (
        <div key={chapter.chapterId} className="download-chapter">
          <span className={`status-dot status-${chapter.status}`} />
          <span className="download-chapter-title">{chapter.title}</span>
          <span className="muted">
            {chapter.pagesDone}/{chapter.pagesTotal ?? '?'} 页
          </span>
          {chapter.error ? <span className="text-danger">{chapter.error}</span> : null}
        </div>
      ))}
    </div>
  );
}

export default function Downloads() {
  useDocumentTitle('下载');
  const qc = useQueryClient();
  const list = useDownloads();
  const action = useDownloadAction();
  const remove = useDeleteDownload();

  const [expanded, setExpanded] = useState<number | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DownloadTask | null>(null);

  // 下载进度走 SSE 实时更新缓存，避免整页刷新
  useSseEvent('download.updated', (payload) => {
    qc.setQueryData<{ tasks: DownloadTask[] }>(qk.downloads, (prev) => {
      if (!prev) return prev;
      return {
        tasks: prev.tasks.map((task) =>
          task.id === payload.taskId
            ? {
                ...task,
                status: payload.status,
                chaptersDone: payload.chaptersDone,
                chaptersTotal: payload.chaptersTotal,
                pagesDone: payload.pagesDone,
                pagesTotal: payload.pagesTotal,
                speedBytesPerSec: payload.speed,
              }
            : task,
        ),
      };
    });
  });

  useSseEvent('download.finished', () => {
    void qc.invalidateQueries({ queryKey: qk.downloads });
  });

  const tasks = list.data?.tasks ?? [];
  const active = tasks.filter((t) => t.status === 'running' || t.status === 'queued' || t.status === 'paused');
  const finished = tasks.filter((t) => !active.includes(t));

  const runAction = (id: number, act: 'pause' | 'resume' | 'retry' | 'cancel' | 'move-to-front') => {
    action.mutate(
      { id, action: act },
      { onError: (err) => toast(errorText(err), 'error') },
    );
  };

  const renderTask = (task: DownloadTask) => {
    const percent = task.pagesTotal > 0 ? (task.pagesDone / task.pagesTotal) * 100 : 0;
    return (
      <div key={task.id} className="download-card">
        <div className="download-cover">
          <ImageWithFallback src={mediaUrl(task.cover)} alt={task.title} placeholder="无封面" />
        </div>
        <div className="download-body">
          <div className="download-head">
            <div className="download-title">{task.title}</div>
            <span className={`badge ${statusTone(task.status)}`}>{STATUS_LABEL[task.status]}</span>
          </div>

          <div className="download-meta">
            <span>
              章节 {task.chaptersDone}/{task.chaptersTotal}
            </span>
            <span>
              页 {task.pagesDone}/{task.pagesTotal}
            </span>
            {task.status === 'running' ? <span>{formatSpeed(task.speedBytesPerSec)}</span> : null}
            <span className="muted">{formatRelative(task.updatedAt)}</span>
          </div>

          <ProgressBar
            percentValue={percent}
            tone={task.status === 'error' ? 'danger' : task.status === 'done' ? 'success' : 'accent'}
            compact
          />

          {task.error ? <div className="download-error">{task.error}</div> : null}
          {task.targetPath ? <div className="download-path mono">{task.targetPath}</div> : null}

          <div className="download-actions">
            {task.status === 'running' ? (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => runAction(task.id, 'pause')}>
                <IconPause size={14} /> 暂停
              </button>
            ) : null}
            {task.status === 'paused' ? (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => runAction(task.id, 'resume')}>
                <IconPlay size={14} /> 继续
              </button>
            ) : null}
            {task.status === 'error' ? (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => runAction(task.id, 'retry')}>
                <IconRefresh size={14} /> 重试
              </button>
            ) : null}
            {task.status === 'queued' ? (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => runAction(task.id, 'move-to-front')}>
                <IconArrowUp size={14} /> 置顶
              </button>
            ) : null}
            {task.status === 'running' || task.status === 'queued' || task.status === 'paused' ? (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => runAction(task.id, 'cancel')}>
                取消
              </button>
            ) : null}
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setExpanded(expanded === task.id ? null : task.id)}
            >
              {expanded === task.id ? '收起' : '章节明细'}
            </button>
            <IconButton label="删除任务" size="sm" onClick={() => setDeleteTarget(task)}>
              <IconTrash size={15} />
            </IconButton>
          </div>

          {expanded === task.id ? <TaskChapters taskId={task.id} /> : null}
        </div>
      </div>
    );
  };

  return (
    <div className="page-downloads">
      <PageHeader
        title="下载"
        subtitle={active.length > 0 ? `${active.length} 个进行中的任务` : '队列空闲'}
        actions={
          <IconButton label="刷新" onClick={() => void list.refetch()}>
            <IconRefresh size={18} />
          </IconButton>
        }
      />

      {list.isLoading ? (
        <div className="download-list">
          {Array.from({ length: 2 }).map((_, i) => (
            <Skeleton key={i} height={140} radius="14px" />
          ))}
        </div>
      ) : list.error ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : tasks.length === 0 ? (
        <EmptyState
          icon={<IconDownload size={22} />}
          title="没有下载任务"
          description="在漫画详情页选择章节即可加入下载队列。"
        />
      ) : (
        <>
          {active.length > 0 ? (
            <section className="detail-section">
              <h2 className="section-title">进行中</h2>
              <div className="download-list">{active.map(renderTask)}</div>
            </section>
          ) : null}
          {finished.length > 0 ? (
            <section className="detail-section">
              <h2 className="section-title">已结束</h2>
              <div className="download-list">{finished.map(renderTask)}</div>
            </section>
          ) : null}
        </>
      )}

      <Dialog
        open={!!deleteTarget}
        title="删除下载任务"
        description={
          deleteTarget
            ? `删除《${deleteTarget.title}》的任务记录。已下载的文件不会被删除。`
            : ''
        }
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
                remove.mutate(deleteTarget.id, {
                  onSuccess: () => toast('任务已删除', 'success'),
                  onError: (err) => toast(errorText(err), 'error'),
                });
                setDeleteTarget(null);
              }}
            >
              删除
            </button>
          </>
        }
      />

      <p className="page-foot-note muted">提示：删除任务只移除记录，不会删除服务器上已下载的文件。</p>
    </div>
  );
}
