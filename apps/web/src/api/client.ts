import type { ApiErrorBody } from './types';

/** Vite 注入的 base（以 / 结尾，例如 `/reader/`）。 */
export const BASE: string = import.meta.env.BASE_URL || '/';

/** API 根：`/reader/api`（不带结尾斜杠）。 */
export const API_BASE = `${BASE}api`;

/** 把后端返回的根相对媒体地址转换成可访问地址。 */
export function mediaUrl(path: string | null | undefined): string {
  if (!path) return '';
  if (/^(https?:|data:|blob:)/i.test(path)) return path;
  const tail = path.startsWith('/api/') ? path.slice('/api/'.length) : path.replace(/^\/+/, '');
  return `${BASE}api/${tail}`;
}

/** 前端路由地址（用于 react-router 的 to）。 */
export function appUrl(path: string): string {
  return path.replace(/^\/+/, '');
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

type Query = Record<string, string | number | boolean | null | undefined>;

function buildQuery(query?: Query): string {
  if (!query) return '';
  const usp = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === null || v === '') continue;
    usp.append(k, String(v));
  }
  const s = usp.toString();
  return s ? `?${s}` : '';
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  query?: Query;
  body?: unknown;
  signal?: AbortSignal;
  /** 返回原始 response（用于二进制） */
  raw?: boolean;
}

export const UNAUTHORIZED_EVENT = 'vw:unauthorized';

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const url = `${API_BASE}${path.startsWith('/') ? path : `/${path}`}${buildQuery(options.query)}`;
  const init: RequestInit = {
    method: options.method ?? 'GET',
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
    signal: options.signal,
  };
  if (options.body !== undefined) {
    init.headers = { ...(init.headers as Record<string, string>), 'Content-Type': 'application/json' };
    init.body = JSON.stringify(options.body);
  }

  let res: Response;
  try {
    res = await fetch(url, init);
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new ApiError(0, 'NETWORK', '网络请求失败，请检查连接');
  }

  if (res.status === 401 && !path.startsWith('/auth/login')) {
    window.dispatchEvent(new CustomEvent(UNAUTHORIZED_EVENT));
  }

  const contentType = res.headers.get('content-type') ?? '';
  if (!res.ok) {
    let code = `HTTP_${res.status}`;
    let message = res.statusText || '请求失败';
    let details: unknown;
    if (contentType.includes('application/json')) {
      try {
        const body = (await res.json()) as ApiErrorBody;
        if (body?.error) {
          code = body.error.code ?? code;
          message = body.error.message ?? message;
          details = body.error.details;
        }
      } catch {
        /* ignore */
      }
    }
    throw new ApiError(res.status, code, message, details);
  }

  if (res.status === 204) return undefined as T;
  if (options.raw) return res as unknown as T;
  if (contentType.includes('application/json')) return (await res.json()) as T;
  return (await res.text()) as unknown as T;
}

export const api = {
  get: <T>(path: string, query?: Query, signal?: AbortSignal) => request<T>(path, { query, signal }),
  post: <T>(path: string, body?: unknown, query?: Query) => request<T>(path, { method: 'POST', body, query }),
  put: <T>(path: string, body?: unknown, query?: Query) => request<T>(path, { method: 'PUT', body, query }),
  patch: <T>(path: string, body?: unknown, query?: Query) => request<T>(path, { method: 'PATCH', body, query }),
  del: <T>(path: string, query?: Query) => request<T>(path, { method: 'DELETE', query }),
};

/** 上传源脚本（multipart）。 */
export async function uploadSourceFile(file: File, overwrite = false): Promise<unknown> {
  const fd = new FormData();
  fd.append('file', file, file.name);
  const res = await fetch(`${API_BASE}/sources/import${overwrite ? '?overwrite=1' : ''}`, {
    method: 'POST',
    body: fd,
    credentials: 'same-origin',
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as ApiErrorBody | null;
    throw new ApiError(res.status, body?.error?.code ?? `HTTP_${res.status}`, body?.error?.message ?? '导入失败');
  }
  return res.json();
}

/** 使用 sendBeacon 上报进度（页面卸载时）。 */
export function beaconProgress(payload: unknown): void {
  const url = `${API_BASE}/progress`;
  const body = new Blob([JSON.stringify(payload)], { type: 'application/json' });
  if (!navigator.sendBeacon(url, body)) {
    void fetch(url, {
      method: 'PUT',
      body,
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      keepalive: true,
    }).catch(() => undefined);
  }
}
