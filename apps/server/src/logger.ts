export type LogLevel = 'info' | 'warning' | 'error';

export interface LogEntry {
  time: number;
  level: LogLevel;
  source: string;
  message: string;
}

const MAX_ENTRIES = 500;

class RingLogger {
  private entries: LogEntry[] = [];
  private listeners = new Set<(entry: LogEntry) => void>();
  private minLevel: LogLevel = 'info';

  setMinLevel(level: string): void {
    if (level === 'error' || level === 'warning' || level === 'info' || level === 'warn') {
      this.minLevel = level === 'warn' ? 'warning' : (level as LogLevel);
    }
  }

  private rank(level: LogLevel): number {
    return level === 'error' ? 3 : level === 'warning' ? 2 : 1;
  }

  log(level: LogLevel, source: string, message: unknown): void {
    const text = typeof message === 'string' ? message : safeStringify(message);
    const entry: LogEntry = { time: Date.now(), level, source, message: text };
    this.entries.push(entry);
    if (this.entries.length > MAX_ENTRIES) this.entries.splice(0, this.entries.length - MAX_ENTRIES);
    if (this.rank(level) >= this.rank(this.minLevel)) {
      const line = `[${new Date(entry.time).toISOString()}] ${level.toUpperCase()} ${source}: ${text}`;
      if (level === 'error') console.error(line);
      else if (level === 'warning') console.warn(line);
      else console.log(line);
    }
    for (const l of this.listeners) {
      try {
        l(entry);
      } catch {
        /* ignore */
      }
    }
  }

  info(source: string, message: unknown): void {
    this.log('info', source, message);
  }
  warn(source: string, message: unknown): void {
    this.log('warning', source, message);
  }
  error(source: string, message: unknown): void {
    this.log('error', source, message);
  }

  list(source?: string, limit = 200): LogEntry[] {
    const filtered = source ? this.entries.filter((e) => e.source === source) : this.entries;
    return filtered.slice(-limit);
  }

  subscribe(listener: (entry: LogEntry) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

function safeStringify(value: unknown): string {
  if (value instanceof Error) return `${value.name}: ${value.message}`;
  try {
    return typeof value === 'string' ? value : JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export const logger = new RingLogger();
