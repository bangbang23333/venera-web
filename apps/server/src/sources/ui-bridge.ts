import { AsyncLocalStorage } from 'node:async_hooks';
import type { UIApi } from 'venera-runtime';
import type { EventHub } from '../events';
import { logger } from '../logger';
import { newId } from '../util';

interface PendingUi {
  id: string;
  kind: string;
  sourceKey: string | null;
  resolve: (value: unknown) => void;
  timer: NodeJS.Timeout;
}

export interface UiResponseBody {
  value?: string;
  action?: number;
  canceled?: boolean;
}

const UI_TIMEOUT_MS = 5 * 60 * 1000;

/** 记录“当前正在执行哪个源”，供 UI 事件标注来源。 */
export const sourceContext = new AsyncLocalStorage<{ sourceKey: string }>();

export class SourceUiBridge {
  private pending = new Map<string, PendingUi>();
  private loading = new Map<number, () => void>();
  private nextLoadingId = 1;

  constructor(private readonly hub: EventHub) {}

  private emit(kind: string, payload: Record<string, unknown>): string {
    const requestId = newId('ui_');
    this.hub.broadcast('source.ui', { requestId, kind, payload });
    return requestId;
  }

  private wait<T>(requestId: string, kind: string): Promise<T | null> {
    return new Promise<T | null>((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        this.hub.broadcast('source.ui.done', { requestId });
        logger.warn('source', `源 UI 请求超时(${kind}) ${requestId}`);
        resolve(null);
      }, UI_TIMEOUT_MS);
      this.pending.set(requestId, {
        id: requestId,
        kind,
        sourceKey: sourceContext.getStore()?.sourceKey ?? null,
        resolve: resolve as (value: unknown) => void,
        timer,
      });
    });
  }

  /** 由 HTTP 路由调用。 */
  respond(requestId: string, body: UiResponseBody): boolean {
    const entry = this.pending.get(requestId);
    if (!entry) return false;
    this.pending.delete(requestId);
    clearTimeout(entry.timer);
    const value =
      body.canceled === true ? null : body.action !== undefined ? { action: body.action } : (body.value ?? null);
    entry.resolve(value);
    return true;
  }

  api(): UIApi {
    return {
      showMessage: (message: string) => {
        this.emit('message', { text: String(message) });
      },
      showDialog: async (
        title: string,
        content: string,
        actions: { text: string; callback: () => void | Promise<void>; style?: 'text' | 'filled' | 'danger' }[],
      ) => {
        const requestId = this.emit('dialog', {
          title,
          content,
          actions: (actions ?? []).map((a) => ({ text: a.text, style: a.style ?? 'text' })),
        });
        const result = await this.wait<{ action: number }>(requestId, 'dialog');
        this.hub.broadcast('source.ui.done', { requestId });
        if (result && typeof result.action === 'number') {
          const action = (actions ?? [])[result.action];
          if (action) {
            try {
              await action.callback();
            } catch (e) {
              logger.error('source', `dialog 回调失败: ${(e as Error).message}`);
            }
          }
        }
      },
      launchUrl: (url: string) => {
        this.emit('url', { url });
      },
      showLoading: (onCancel?: (() => void) | null) => {
        const id = this.nextLoadingId++;
        if (onCancel) this.loading.set(id, onCancel);
        this.emit('loading', { id, cancelable: Boolean(onCancel) });
        return id;
      },
      cancelLoading: (id: number) => {
        this.loading.delete(id);
        this.hub.broadcast('source.ui.done', { requestId: `loading_${id}` });
      },
      showInputDialog: async (title: string, validator?: (value: string) => string | null, image?: string | ArrayBuffer | null) => {
        let imageUrl: string | null = null;
        if (typeof image === 'string') imageUrl = image;
        let error: string | null = null;
        for (let attempt = 0; attempt < 5; attempt += 1) {
          const requestId = this.emit('input', { title, image: imageUrl, ...(error ? { error } : {}) });
          const result = await this.wait<{ value?: string } | string>(requestId, 'input');
          this.hub.broadcast('source.ui.done', { requestId });
          const value = typeof result === 'string' ? result : result && typeof result === 'object' ? result.value : null;
          if (value === null || value === undefined) return null;
          if (validator) {
            const message = validator(value);
            if (message) {
              error = message;
              continue;
            }
          }
          return value;
        }
        return null;
      },
      showSelectDialog: async (title: string, options: string[], initialIndex?: number | null) => {
        const requestId = this.emit('select', {
          title,
          options: options ?? [],
          initialIndex: initialIndex ?? 0,
        });
        const result = await this.wait<{ value?: string; action?: number } | string>(requestId, 'select');
        this.hub.broadcast('source.ui.done', { requestId });
        if (result === null || result === undefined) return null;
        if (typeof result === 'object') {
          if (typeof result.action === 'number') return result.action;
          if (result.value !== undefined) {
            const idx = Number(result.value);
            return Number.isFinite(idx) ? idx : null;
          }
        }
        return null;
      },
    };
  }

  cancelAll(): void {
    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.resolve(null);
      this.pending.delete(id);
    }
  }
}
