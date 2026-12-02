import { useSyncExternalStore } from 'react';
import type { ReaderSettings, SourceUiPayload } from '../api/types';

/* ============================== 极简 store ============================== */

export interface Store<T> {
  get: () => T;
  set: (next: T | ((prev: T) => T)) => void;
  subscribe: (listener: () => void) => () => void;
}

export function createStore<T>(initial: T): Store<T> {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    set: (next) => {
      const value = typeof next === 'function' ? (next as (prev: T) => T)(state) : next;
      if (Object.is(value, state)) return;
      state = value;
      listeners.forEach((l) => l());
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export function useStore<T>(store: Store<T>): T {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}

/* ================================ toast ================================ */

export type ToastKind = 'info' | 'success' | 'error' | 'warning';

export interface ToastItem {
  id: number;
  kind: ToastKind;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}

const toastStore = createStore<ToastItem[]>([]);
let toastSeq = 0;
const toastTimers = new Map<number, number>();

export function dismissToast(id: number): void {
  const timer = toastTimers.get(id);
  if (timer) {
    window.clearTimeout(timer);
    toastTimers.delete(id);
  }
  toastStore.set((list) => list.filter((t) => t.id !== id));
}

export function toast(message: string, kind: ToastKind = 'info'): number {
  toastSeq += 1;
  const item: ToastItem = { id: toastSeq, kind, message };
  toastStore.set((list) => [...list.slice(-3), item]);
  const ttl = kind === 'error' ? 6000 : 3600;
  const timer = window.setTimeout(() => dismissToast(item.id), ttl);
  toastTimers.set(item.id, timer);
  return item.id;
}

/** 带一个操作按钮的 toast。 */
export function toastAction(
  message: string,
  actionLabel: string,
  onAction: () => void,
  kind: ToastKind = 'info',
): number {
  const id = toast(message, kind);
  toastStore.set((list) => list.map((t) => (t.id === id ? { ...t, actionLabel, onAction } : t)));
  return id;
}

export const toastError = (message: string): number => toast(message, 'error');
export const toastSuccess = (message: string): number => toast(message, 'success');

export function useToasts(): ToastItem[] {
  return useStore(toastStore);
}

/* ============================== SSE 状态 ============================== */

export type SseStatus = 'idle' | 'connecting' | 'online' | 'offline';

const sseStore = createStore<SseStatus>('idle');

export function setSseStatus(status: SseStatus): void {
  sseStore.set(status);
}

export function useSseStatus(): SseStatus {
  return useStore(sseStore);
}

/* ============================== 在线状态 ============================== */

const onlineStore = createStore<boolean>(typeof navigator === 'undefined' ? true : navigator.onLine);

export function initOnlineWatcher(): void {
  if (typeof window === 'undefined') return;
  window.addEventListener('online', () => onlineStore.set(true));
  window.addEventListener('offline', () => onlineStore.set(false));
}

export function useOnline(): boolean {
  return useStore(onlineStore);
}

/* ============================ 扫描进度缓存 ============================ */

export interface ScanProgress {
  scanned: number;
  total: number;
  at: number;
}

const scanStore = createStore<Record<string, ScanProgress>>({});

export function setScanProgress(jobId: string, scanned: number, total: number): void {
  scanStore.set((prev) => ({ ...prev, [jobId]: { scanned, total, at: Date.now() } }));
}

export function clearScanProgress(jobId: string): void {
  scanStore.set((prev) => {
    if (!(jobId in prev)) return prev;
    const next = { ...prev };
    delete next[jobId];
    return next;
  });
}

export function useScanProgress(jobId: string | null): ScanProgress | null {
  const all = useStore(scanStore);
  return jobId ? (all[jobId] ?? null) : null;
}

/* ============================= 源 UI 请求 ============================= */

export type SourceUiKind = 'message' | 'dialog' | 'input' | 'select' | 'loading' | 'url';

export interface SourceUiRequest {
  requestId: string;
  kind: SourceUiKind;
  payload: SourceUiPayload;
  at: number;
}

const uiQueue = createStore<SourceUiRequest[]>([]);

export function pushSourceUi(request: SourceUiRequest): void {
  uiQueue.set((prev) => (prev.some((r) => r.requestId === request.requestId) ? prev : [...prev, request]));
}

export function resolveSourceUi(requestId: string): void {
  uiQueue.set((prev) => prev.filter((r) => r.requestId !== requestId));
}

export function clearSourceUi(): void {
  uiQueue.set([]);
}

export function useSourceUiRequests(): SourceUiRequest[] {
  return useStore(uiQueue);
}

/* ========================== 阅读器本地偏好覆盖 ========================== */

/** 仅存本地的阅读器偏好（autoNextChapter 不在服务端 schema 内）。 */
export interface ReaderOverrides extends Partial<ReaderSettings> {
  autoNextChapter?: boolean;
}

const OVERRIDE_KEY = 'vw.reader.overrides';

function readOverrides(): ReaderOverrides {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(OVERRIDE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed as ReaderOverrides;
  } catch {
    return {};
  }
}

const overrideStore = createStore<ReaderOverrides>(readOverrides());

function persistOverrides(value: ReaderOverrides): void {
  try {
    localStorage.setItem(OVERRIDE_KEY, JSON.stringify(value));
  } catch {
    /* 忽略隐私模式下的写入失败 */
  }
}

export function setReaderOverride(patch: ReaderOverrides): void {
  overrideStore.set((prev) => {
    const next = { ...prev, ...patch };
    persistOverrides(next);
    return next;
  });
}

export function resetReaderOverrides(): void {
  overrideStore.set({});
  persistOverrides({});
}

/** 服务端已保存成功后，移除对应的本地覆盖，让服务端设置重新成为真源。 */
export function clearReaderOverride(key: keyof ReaderOverrides): void {
  overrideStore.set((prev) => {
    if (!(key in prev)) return prev;
    const next = { ...prev };
    delete next[key];
    persistOverrides(next);
    return next;
  });
}

export function useReaderOverrides(): ReaderOverrides {
  return useStore(overrideStore);
}

/* ============================ 本地界面偏好 ============================ */

const LIBRARY_VIEW_KEY = 'vw.library.view';

export function readLibraryView(): 'grid' | 'list' {
  try {
    const raw = localStorage.getItem(LIBRARY_VIEW_KEY);
    return raw === 'list' ? 'list' : 'grid';
  } catch {
    return 'grid';
  }
}

export function writeLibraryView(view: 'grid' | 'list'): void {
  try {
    localStorage.setItem(LIBRARY_VIEW_KEY, view);
  } catch {
    /* ignore */
  }
}
