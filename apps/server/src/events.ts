import type { ServerResponse } from 'node:http';
import { logger } from './logger';

export interface SseEvent {
  id: number;
  type: string;
  data: unknown;
}

/** 单进程内的 SSE 事件总线（下载进度、扫描进度、源 UI 桥）。 */
export class EventHub {
  private clients = new Set<ServerResponse>();
  private nextId = 1;
  private recent: SseEvent[] = [];

  addClient(res: ServerResponse): void {
    this.clients.add(res);
    res.on('close', () => {
      this.clients.delete(res);
    });
    this.send(res, 'hello', { serverTime: Date.now(), version: process.env.npm_package_version ?? '0.1.0' });
    res.write('retry: 3000\n\n');
  }

  get clientCount(): number {
    return this.clients.size;
  }

  broadcast(type: string, data: unknown): void {
    const evt: SseEvent = { id: this.nextId++, type, data };
    this.recent.push(evt);
    if (this.recent.length > 100) this.recent.shift();
    for (const client of this.clients) {
      this.send(client, type, data, evt.id);
    }
  }

  /** 断线重连时补发最近事件（按 Last-Event-ID）。 */
  replay(res: ServerResponse, lastEventId: number | null): void {
    if (!lastEventId) return;
    for (const evt of this.recent) {
      if (evt.id > lastEventId) this.send(res, evt.type, evt.data, evt.id);
    }
  }

  private send(res: ServerResponse, type: string, data: unknown, id?: number): void {
    try {
      let chunk = '';
      if (id !== undefined) chunk += `id: ${id}\n`;
      chunk += `event: ${type}\ndata: ${JSON.stringify(data ?? {})}\n\n`;
      res.write(chunk);
    } catch (e) {
      logger.warn('sse', `写入失败: ${(e as Error).message}`);
      this.clients.delete(res);
    }
  }

  pingAll(): void {
    for (const client of this.clients) {
      try {
        client.write(': ping\n\n');
      } catch {
        this.clients.delete(client);
      }
    }
  }

  closeAll(): void {
    for (const client of this.clients) {
      try {
        client.end();
      } catch {
        /* ignore */
      }
    }
    this.clients.clear();
  }
}
