import { ApiError } from '../api/client';

/** 根据 ApiError.code 生成中文提示与可选动作。 */
export interface ErrorInfo {
  /** 短标题 */
  title: string;
  /** 补充说明 */
  detail: string;
  /** 是否建议重新登录 */
  needsLogin?: boolean;
  /** 是否需要去源详情登录 */
  needsSourceLogin?: boolean;
  /** 是否可重试 */
  retryable?: boolean;
}

const CODE_MAP: Record<string, ErrorInfo> = {
  UNAUTHORIZED: { title: '未登录或会话已过期', detail: '请重新登录后继续。', needsLogin: true },
  INVALID_CREDENTIALS: { title: '密码错误', detail: '请检查密码后重试。' },
  RATE_LIMITED: { title: '尝试过于频繁', detail: '登录失败次数过多，请稍后再试。' },
  CSRF: { title: '请求被拒绝', detail: '来源校验失败，请刷新页面后重试。', retryable: true },
  NOT_FOUND: { title: '内容不存在', detail: '可能已被删除或尚未索引。' },
  VALIDATION: { title: '参数不合法', detail: '请检查输入内容。' },
  SOURCE_NOT_FOUND: { title: '源不可用', detail: '该源未导入或已被停用。' },
  SOURCE_ERROR: { title: '源返回错误', detail: '源脚本执行失败或返回了非法数据。', retryable: true },
  SOURCE_NOT_LOGGED_IN: { title: '源需要登录', detail: '请前往源详情页完成登录后再试。', needsSourceLogin: true },
  SOURCE_UNSUPPORTED: { title: '源不支持该操作', detail: '当前源未实现这个能力。' },
  UNSUPPORTED_ARCHIVE: { title: '不支持的归档格式', detail: '目前不支持 rar / cbt / pdf 等格式。' },
  PATH_OUTSIDE_ROOT: { title: '路径越界', detail: '目标路径不在允许的目录范围内。' },
  ARCHIVE_BROKEN: { title: '归档损坏', detail: '文件不完整或超出大小限制。' },
  DOWNLOAD_CONFLICT: { title: '已有下载任务', detail: '同一漫画存在排队中或进行中的任务。' },
  CONFLICT: { title: '操作冲突', detail: '资源已存在或状态不允许该操作。' },
  INTERNAL: { title: '服务端错误', detail: '请稍后重试，或查看系统日志。', retryable: true },
  NETWORK: { title: '网络异常', detail: '无法连接到服务端，请检查网络。', retryable: true },
};

export function errorInfo(err: unknown): ErrorInfo {
  if (err instanceof ApiError) {
    const known = CODE_MAP[err.code];
    if (known) {
      return { ...known, detail: err.message && err.code !== 'INTERNAL' ? `${known.detail}` : known.detail };
    }
    if (err.code.startsWith('HTTP_')) {
      return { title: `请求失败（${err.status}）`, detail: err.message || '服务端返回了异常状态。', retryable: true };
    }
    return { title: '操作失败', detail: err.message || '未知错误。', retryable: true };
  }
  if (err instanceof Error) {
    if (err.name === 'AbortError') return { title: '请求已取消', detail: '' };
    return { title: '出错了', detail: err.message };
  }
  return { title: '出错了', detail: '未知错误。' };
}

/** 单行错误文案，用于 toast。 */
export function errorText(err: unknown): string {
  const info = errorInfo(err);
  return info.detail ? `${info.title}：${info.detail}` : info.title;
}

/** 提取 ApiError.details 中的字段。 */
export function errorDetails<T = Record<string, unknown>>(err: unknown): T | null {
  if (err instanceof ApiError && err.details && typeof err.details === 'object') {
    return err.details as T;
  }
  return null;
}

/** 是否为指定错误码。 */
export function isCode(err: unknown, ...codes: string[]): boolean {
  return err instanceof ApiError && codes.includes(err.code);
}
