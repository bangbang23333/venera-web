import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { mediaUrl } from '../api/client';
import { useSourceUiRespond } from '../api/queries';
import { dismissToast, resolveSourceUi, toast, useSourceUiRequests, useToasts } from '../lib/stores';
import { errorText } from '../lib/errors';
import type { SourceUiRequest } from '../lib/stores';

/** 全局 toast 容器。 */
export function ToastHost() {
  const items = useToasts();
  if (items.length === 0) return null;
  return createPortal(
    <div className="toast-host" role="status" aria-live="polite">
      {items.map((item) => (
        <div key={item.id} className={`toast toast-${item.kind}`}>
          <div className={`toast-dot toast-dot-${item.kind}`} />
          <div className="toast-message">{item.message}</div>
          {item.actionLabel && item.onAction ? (
            <button
              type="button"
              className="toast-action"
              onClick={() => {
                item.onAction?.();
                dismissToast(item.id);
              }}
            >
              {item.actionLabel}
            </button>
          ) : null}
          <button type="button" className="toast-close" aria-label="关闭提示" onClick={() => dismissToast(item.id)}>
            ×
          </button>
        </div>
      ))}
    </div>,
    document.body,
  );
}

/* --------------------------- 源 UI 桥（验证码/输入） --------------------------- */

type RespondBody = { value?: string; action?: number; canceled?: boolean };

function SourceUiPrompt({ request }: { request: SourceUiRequest }) {
  const respond = useSourceUiRespond();
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setValue('');
    setBusy(false);
  }, [request.requestId]);

  const { kind, payload } = request;

  const send = (body: RespondBody) => {
    if (busy) return;
    setBusy(true);
    respond.mutate(
      { requestId: request.requestId, body },
      {
        onError: (err) => toast(errorText(err), 'error'),
        onSettled: () => resolveSourceUi(request.requestId),
      },
    );
  };

  const imageSrc = useMemo(() => (payload.image ? mediaUrl(payload.image) : ''), [payload.image]);

  const overlay = (
    <div className="dialog-overlay">
      <div className="dialog-panel dialog-ui" role="dialog" aria-modal="true">
        <div className="dialog-head">
          <div className="dialog-head-text">
            <div className="dialog-title">
              {kind === 'loading' ? '源正在处理' : payload.title || (kind === 'message' ? '来自源的提示' : '源请求输入')}
            </div>
            {kind === 'dialog' && payload.title ? <div className="dialog-desc">{payload.title}</div> : null}
          </div>
        </div>

        <div className="dialog-body">
          {kind === 'loading' ? (
            <div className="source-ui-loading">
              <span className="spinner" />
              <span>等待源返回结果…</span>
            </div>
          ) : null}

          {kind === 'message' ? <div className="source-ui-text">{payload.text}</div> : null}

          {kind === 'dialog' ? <div className="source-ui-text">{payload.content}</div> : null}

          {kind === 'url' ? (
            <div className="source-ui-text">
              <div className="muted">源请求打开以下链接（不会自动跳转）：</div>
              <code className="code-block">{payload.url}</code>
            </div>
          ) : null}

          {(kind === 'input' || kind === 'select') ? (
            <>
              {imageSrc ? (
                <div className="source-ui-image">
                  <img src={imageSrc} alt="验证码" loading="lazy" decoding="async" referrerPolicy="no-referrer" />
                </div>
              ) : null}
              {payload.error ? <div className="field-error">{payload.error}</div> : null}
            </>
          ) : null}

          {kind === 'input' ? (
            <input
              className="input"
              autoFocus
              value={value}
              placeholder="请输入内容"
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') send({ value });
              }}
            />
          ) : null}

          {kind === 'select' ? (
            <div className="select-options">
              {(payload.options ?? []).map((opt, i) => (
                <button key={opt + i} type="button" className="select-option" onClick={() => send({ action: i })}>
                  {opt}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        <div className="dialog-foot">
          {kind === 'message' ? (
            <button type="button" className="btn btn-primary" onClick={() => send({ action: 0 })}>
              知道了
            </button>
          ) : null}

          {kind === 'dialog'
            ? (payload.actions ?? [{ text: '确定' }]).map((action, i) => (
                <button
                  key={`${action.text}-${i}`}
                  type="button"
                  className={`btn ${action.style === 'filled' ? 'btn-primary' : action.style === 'danger' ? 'btn-danger' : 'btn-ghost'}`}
                  onClick={() => send({ action: i })}
                >
                  {action.text}
                </button>
              ))
            : null}

          {kind === 'input' ? (
            <>
              <button type="button" className="btn btn-ghost" onClick={() => send({ canceled: true })}>
                取消
              </button>
              <button type="button" className="btn btn-primary" disabled={!value.trim() || busy} onClick={() => send({ value })}>
                提交
              </button>
            </>
          ) : null}

          {kind === 'select' ? (
            <button type="button" className="btn btn-ghost" onClick={() => send({ canceled: true })}>
              取消
            </button>
          ) : null}

          {kind === 'url' ? (
            <>
              <button type="button" className="btn btn-ghost" onClick={() => send({ canceled: true })}>
                关闭
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  if (payload.url) window.open(payload.url, '_blank', 'noopener,noreferrer');
                  send({ action: 0 });
                }}
              >
                打开链接
              </button>
            </>
          ) : null}

          {kind === 'loading' && payload.cancelable ? (
            <button type="button" className="btn btn-ghost" onClick={() => send({ canceled: true })}>
              取消
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );

  return createPortal(overlay, document.body);
}

/** 监听队列，串行处理源 UI 请求。 */
export function SourceUiHost() {
  const requests = useSourceUiRequests();
  const active = requests[0];
  if (!active) return null;
  return (
    <>
      <SourceUiPrompt request={active} />
      {requests.length > 1 ? <div className="source-ui-queue">还有 {requests.length - 1} 个源请求排队</div> : null}
    </>
  );
}
