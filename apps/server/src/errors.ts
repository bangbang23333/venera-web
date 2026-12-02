export type ErrorCode =
  | 'UNAUTHORIZED'
  | 'INVALID_CREDENTIALS'
  | 'RATE_LIMITED'
  | 'CSRF'
  | 'NOT_FOUND'
  | 'VALIDATION'
  | 'SOURCE_NOT_FOUND'
  | 'SOURCE_ERROR'
  | 'SOURCE_NOT_LOGGED_IN'
  | 'SOURCE_UNSUPPORTED'
  | 'UNSUPPORTED_ARCHIVE'
  | 'PATH_OUTSIDE_ROOT'
  | 'ARCHIVE_BROKEN'
  | 'DOWNLOAD_CONFLICT'
  | 'CONFLICT'
  | 'INTERNAL';

const HTTP_STATUS: Record<ErrorCode, number> = {
  UNAUTHORIZED: 401,
  INVALID_CREDENTIALS: 401,
  RATE_LIMITED: 429,
  CSRF: 403,
  NOT_FOUND: 404,
  VALIDATION: 400,
  SOURCE_NOT_FOUND: 404,
  SOURCE_ERROR: 502,
  SOURCE_NOT_LOGGED_IN: 409,
  SOURCE_UNSUPPORTED: 501,
  UNSUPPORTED_ARCHIVE: 415,
  PATH_OUTSIDE_ROOT: 400,
  ARCHIVE_BROKEN: 422,
  DOWNLOAD_CONFLICT: 409,
  CONFLICT: 409,
  INTERNAL: 500,
};

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details?: unknown;
  readonly headers?: Record<string, string>;

  constructor(code: ErrorCode, message: string, details?: unknown, headers?: Record<string, string>) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = HTTP_STATUS[code] ?? 500;
    this.details = details;
    this.headers = headers;
  }
}

export const notFound = (what = '资源不存在') => new AppError('NOT_FOUND', what);
export const validation = (message: string, issues?: unknown) => new AppError('VALIDATION', message, issues);
export const sourceError = (message: string, details?: unknown) => new AppError('SOURCE_ERROR', message, details);
export const sourceNotFound = (key: string) => new AppError('SOURCE_NOT_FOUND', `源 ${key} 未导入或未启用`);
export const sourceUnsupported = (what: string) => new AppError('SOURCE_UNSUPPORTED', `源不支持 ${what}`);
export const pathOutside = (message = '路径越界') => new AppError('PATH_OUTSIDE_ROOT', message);

export function errorBody(code: string, message: string, details?: unknown) {
  return { error: { code, message, ...(details === undefined ? {} : { details }) } };
}

/** 把任意异常转换成对外错误（不泄露堆栈）。 */
export function toAppError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  const e = err as { code?: string; message?: string; statusCode?: number };
  // 请求体/媒体类型解析错误属于客户端问题，不该报 500
  if (e && typeof e.code === 'string') {
    if (e.code.startsWith('FST_ERR_CTP_') || e.code === 'FST_ERR_VALIDATION') {
      return new AppError('VALIDATION', e.message ?? '请求格式不正确', { code: e.code });
    }
    if (e.code === 'FST_ERR_MAX_') return new AppError('VALIDATION', e.message ?? '请求超出限制');
  }
  if (e && typeof e.code === 'string' && e.code in HTTP_STATUS) {
    return new AppError(e.code as ErrorCode, e.message || e.code);
  }
  if (e && typeof e.message === 'string' && /^[A-Z_]+$/.test(e.message)) {
    // 例如 fs 层直接 throw 'PATH_OUTSIDE_ROOT'
    if (e.message in HTTP_STATUS) return new AppError(e.message as ErrorCode, e.message);
  }
  return new AppError('INTERNAL', e?.message ? `内部错误：${e.message}` : '内部错误');
}
