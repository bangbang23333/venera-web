import { useEffect, useRef } from 'react';
import { API_BASE } from './client';
import type { DownloadStatus, SourceUiPayload } from './types';
import { pushSourceUi, resolveSourceUi, setScanProgress, setSseStatus } from '../lib/stores';

/** 服务端 SSE 事件表（docs/API.md §11）。 */
export interface SseEventMap {
  hello: { serverTime: number; version: string };
  ping: Record<string, never>;
  'download.updated': {
    taskId: number;
    status: DownloadStatus;
    chaptersDone: number;
    chaptersTotal: number;
    pagesDone: number;
    pagesTotal: number;
    speed: number;
  };
  'download.chapter': { taskId: number; chapterId: string; status: string };
  'download.finished': { taskId: number; status: DownloadStatus };
  'scan.progress': { jobId: string; scanned: number; total: number };
  'library.changed': { reason: string };
  'source.ui': {
    requestId: string;
    kind: 'message' | 'dialog' | 'input' | 'select' | 'loading' | 'url';
    payload: SourceUiPayload;
  };
  'source.ui.done': { requestId: string };
}

type EventName = keyof SseEventMap;
type Listener = (data: unknown) => void;

const EVENT_NAMES: EventName[] = [
  'hello',
  'ping',
  'download.updated',
  'download.chapter',
  'download.finished',
  'scan.progress',
  'library.changed',
  'source.ui',
  'source.ui.done',
];

const listeners = new Map<EventName, Set<Listener>>();

let source: EventSource | null = null;
let retryTimer: number | null = null;
let attempts = 0;
let started = false;

export function onSse<K extends EventName>(name: K, listener: (data: SseEventMap[K]) => void): () => void {
  const set = listeners.get(name) ?? new Set<Listener>();
  const wrapped = listener as Listener;
  set.add(wrapped);
  listeners.set(name, set);
  return () => {
    set.delete(wrapped);
  };
}

function emit(name: EventName, raw: string): void {
  let data: unknown = {};
  try {
    data = raw ? (JSON.parse(raw) as unknown) : {};
  } catch {
    return;
  }
  const set = listeners.get(name);
  if (set) {
    for (const listener of set) {
      try {
        listener(data);
      } catch {
        /* 单个监听器异常不影响其他监听器 */
      }
    }
  }

  // 内部全局副作用：扫描进度、源 UI 队列。
  if (name === 'scan.progress') {
    const d = data as SseEventMap['scan.progress'];
    if (d && typeof d.jobId === 'string') setScanProgress(d.jobId, d.scanned ?? 0, d.total ?? 0);
  } else if (name === 'source.ui') {
    const d = data as SseEventMap['source.ui'];
    if (d && typeof d.requestId === 'string') {
      pushSourceUi({ requestId: d.requestId, kind: d.kind, payload: d.payload ?? {}, at: Date.now() });
    }
  } else if (name === 'source.ui.done') {
    const d = data as SseEventMap['source.ui.done'];
    if (d && typeof d.requestId === 'string') resolveSourceUi(d.requestId);
  }
}

function scheduleReconnect(): void {
  if (!started || retryTimer !== null) return;
  attempts += 1;
  const delay = Math.min(30000, 1000 * 2 ** Math.min(attempts, 4));
  retryTimer = window.setTimeout(() => {
    retryTimer = null;
    connect();
  }, delay);
}

function connect(): void {
  if (!started) return;
  if (typeof window === 'undefined' || typeof EventSource === 'undefined') return;
  closeSource();
  setSseStatus('connecting');
  try {
    source = new EventSource(`${API_BASE}/events`, { withCredentials: true });
  } catch {
    setSseStatus('offline');
    scheduleReconnect();
    return;
  }

  source.onopen = () => {
    attempts = 0;
    setSseStatus('online');
  };

  source.onerror = () => {
    setSseStatus('offline');
    // 浏览器会自动重连；仅在连接彻底关闭后手动重建。
    if (source && source.readyState === EventSource.CLOSED) {
      closeSource();
      scheduleReconnect();
    }
  };

  for (const name of EVENT_NAMES) {
    source.addEventListener(name, (event) => {
      emit(name, (event as MessageEvent<string>).data);
    });
  }
}

function closeSource(): void {
  if (source) {
    source.onopen = null;
    source.onerror = null;
    source.close();
    source = null;
  }
}

/** 建立 SSE 连接（幂等）。 */
export function startSse(): void {
  if (started) return;
  started = true;
  connect();
}

/** 断开 SSE 连接。 */
export function stopSse(): void {
  started = false;
  attempts = 0;
  if (retryTimer !== null) {
    window.clearTimeout(retryTimer);
    retryTimer = null;
  }
  closeSource();
  setSseStatus('idle');
}

/** 组件内订阅事件。 */
export function useSseEvent<K extends EventName>(name: K, handler: (data: SseEventMap[K]) => void): void {
  const ref = useRef(handler);
  useEffect(() => {
    ref.current = handler;
  }, [handler]);
  useEffect(() => onSse(name, (data) => ref.current(data)), [name]);
}
