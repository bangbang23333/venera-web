/** 统一的格式化工具：时间、字节、速度、页码等。 */

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/** 1234567 → "1.2 MB" */
export function formatBytes(bytes: number | null | undefined, digits = 1): string {
  if (bytes === null || bytes === undefined || Number.isNaN(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 100 ? 0 : digits)} ${units[unit]}`;
}

/** 传输速度：123456 → "121 KB/s" */
export function formatSpeed(bytesPerSec: number | null | undefined): string {
  if (!bytesPerSec || bytesPerSec <= 0) return '0 B/s';
  return `${formatBytes(bytesPerSec, 1)}/s`;
}

const FULL_FMT = (d: Date): string =>
  `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;

/** 毫秒 → "2026-12-03 13:05" */
export function formatDateTime(ms: number | null | undefined): string {
  if (!ms) return '—';
  return FULL_FMT(new Date(ms));
}

/** 毫秒 → "2026-12-03" */
export function formatDate(ms: number | null | undefined): string {
  if (!ms) return '—';
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** 毫秒 → 相对时间（刚刚 / 5 分钟前 / 昨天 12:00 / 2026-11-02） */
export function formatRelative(ms: number | null | undefined): string {
  if (!ms) return '—';
  const now = Date.now();
  const diff = now - ms;
  if (diff < 0) return formatDateTime(ms);
  const min = Math.floor(diff / 60000);
  if (min < 1) return '刚刚';
  if (min < 60) return `${min} 分钟前`;
  const hour = Math.floor(min / 60);
  if (hour < 24 && isSameDay(ms, now)) return `${hour} 小时前`;
  const yesterdayStart = new Date();
  yesterdayStart.setHours(0, 0, 0, 0);
  if (ms >= yesterdayStart.getTime() - 86400000 && ms < yesterdayStart.getTime()) {
    const d = new Date(ms);
    return `昨天 ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }
  if (diff < 7 * 86400000) return `${Math.floor(diff / 86400000)} 天前`;
  return formatDate(ms);
}

function isSameDay(a: number, b: number): boolean {
  const da = new Date(a);
  const db = new Date(b);
  return da.getFullYear() === db.getFullYear() && da.getMonth() === db.getMonth() && da.getDate() === db.getDate();
}

/** 时间线分组：今天 / 昨天 / 本周 / 更早 */
export function dayGroup(ms: number): string {
  const now = new Date();
  if (isSameDay(ms, now.getTime())) return '今天';
  const y = new Date(now.getTime() - 86400000);
  if (isSameDay(ms, y.getTime())) return '昨天';
  if (Date.now() - ms < 7 * 86400000) return '本周';
  return '更早';
}

/** 秒数 → "3 分 20 秒" */
export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '—';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) return `${h} 小时 ${m} 分`;
  if (m > 0) return `${m} 分 ${s} 秒`;
  return `${s} 秒`;
}

/** 完成度百分比（0-100 整数） */
export function percent(done: number | null | undefined, total: number | null | undefined): number {
  if (!total || total <= 0 || done === null || done === undefined) return 0;
  return Math.max(0, Math.min(100, Math.round((done / total) * 100)));
}

/** 页码展示：n / total */
export function formatPage(page: number | null | undefined, total: number | null | undefined): string {
  const p = page && page > 0 ? page : 1;
  if (!total || total <= 0) return String(p);
  return `${p} / ${total}`;
}

/** 截断文本 */
export function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(1, max - 1))}…`;
}

/** 数字千分位 */
export function formatNumber(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  return n.toLocaleString('zh-CN');
}
