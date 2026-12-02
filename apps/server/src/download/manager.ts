import fs from 'node:fs';
import path from 'node:path';
import type { AppConfig } from '../config';
import type { DB } from '../db';
import { AppError, notFound, validation } from '../errors';
import type { EventHub } from '../events';
import type { LocalLibrary } from '../local/scanner';
import { logger } from '../logger';
import type { MediaService } from '../media/image';
import type { ChapterPageCache } from '../media/pages';
import type { SourceApi } from '../sources/api';
import { getChapterDirectoryName, resolveInside, sleep } from '../util';
import { LibraryWriter, type ComicMarker } from './writer';

export type TaskStatus = 'queued' | 'running' | 'paused' | 'error' | 'done' | 'canceled';
export type ChapterStatus = 'pending' | 'running' | 'done' | 'error' | 'skipped';

export interface TaskRow {
  id: number;
  source_key: string;
  comic_id: string;
  comic_title: string;
  cover_url: string | null;
  root_id: string;
  target_rel_path: string | null;
  status: TaskStatus;
  priority: number;
  chapters_total: number;
  chapters_done: number;
  pages_total: number;
  pages_done: number;
  error: string | null;
  created_at: number;
  started_at: number | null;
  finished_at: number | null;
  updated_at: number;
}

export interface ChapterRow {
  id: number;
  task_id: number;
  chapter_id: string;
  chapter_title: string;
  sort_index: number;
  status: ChapterStatus;
  pages_total: number | null;
  pages_done: number;
  error: string | null;
  updated_at: number;
}

interface RunControl {
  canceled: boolean;
  paused: boolean;
}

interface RunState {
  taskId: number;
  control: RunControl;
  bytesWindow: { at: number; bytes: number }[];
  lastFlush: number;
}

const MAX_CHAPTER_RETRY = 2;
const FLUSH_INTERVAL_MS = 400;

export class DownloadManager {
  private run: RunState | null = null;
  private writer = new LibraryWriter();
  private stopping = false;
  private speedByTask = new Map<number, number>();

  constructor(
    private readonly db: DB,
    private readonly cfg: AppConfig,
    private readonly sourceApi: SourceApi,
    private readonly chapterCache: ChapterPageCache,
    private readonly media: MediaService,
    private readonly library: LocalLibrary,
    private readonly hub: EventHub,
  ) {}

  /** 启动时恢复：running → queued。 */
  init(): void {
    this.db.prepare("UPDATE download_tasks SET status = 'queued', updated_at = ? WHERE status = 'running'").run(Date.now());
    this.db
      .prepare("UPDATE download_chapters SET status = 'pending', updated_at = ? WHERE status = 'running'")
      .run(Date.now());
    void this.pump();
  }

  stop(): void {
    this.stopping = true;
    if (this.run) this.run.control.canceled = true;
  }

  /* ------------------------------ 查询 ------------------------------ */

  row(id: number): TaskRow {
    const row = this.db.prepare('SELECT * FROM download_tasks WHERE id = ?').get(id) as TaskRow | undefined;
    if (!row) throw notFound('下载任务不存在');
    return row;
  }

  chapterRows(taskId: number): ChapterRow[] {
    return this.db
      .prepare('SELECT * FROM download_chapters WHERE task_id = ? ORDER BY sort_index')
      .all(taskId) as ChapterRow[];
  }

  list(): TaskRow[] {
    return this.db
      .prepare("SELECT * FROM download_tasks WHERE status != 'canceled' ORDER BY (status = 'running') DESC, priority DESC, created_at DESC")
      .all() as TaskRow[];
  }

  speedOf(taskId: number): number {
    return this.speedByTask.get(taskId) ?? 0;
  }

  /* ------------------------------ 入队 ------------------------------ */

  async enqueue(input: {
    sourceKey: string;
    comicId: string;
    chapters?: string[] | null;
    rootId?: string | null;
  }): Promise<TaskRow> {
    const { sourceKey, comicId } = input;
    if (!sourceKey || !comicId) throw validation('缺少 sourceKey 或 comicId');
    if (sourceKey === 'local') throw validation('本地漫画无需下载');

    const active = this.db
      .prepare(
        "SELECT * FROM download_tasks WHERE source_key = ? AND comic_id = ? AND status IN ('queued','running','paused') LIMIT 1",
      )
      .get(sourceKey, comicId) as TaskRow | undefined;
    if (active) throw new AppError('DOWNLOAD_CONFLICT', '该漫画已有进行中的下载任务', { taskId: active.id });

    const root = input.rootId ? this.library.getRoot(input.rootId) : this.library.defaultWritableRoot();
    if (!root.writable) throw validation('目标根目录不可写');

    const info = await this.sourceApi.loadComic(sourceKey, comicId);
    const allChapters = info.chapters;
    const wanted = input.chapters && input.chapters.length ? new Set(input.chapters) : null;
    const selected = wanted ? allChapters.filter((c) => wanted.has(c.id)) : allChapters;
    if (!selected.length && allChapters.length) throw validation('指定章节不存在');

    const now = Date.now();
    const taskInfo = this.db
      .prepare(
        `INSERT INTO download_tasks(source_key, comic_id, comic_title, cover_url, root_id, status, priority,
           chapters_total, chapters_done, pages_total, pages_done, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'queued', 0, ?, 0, 0, 0, ?, ?)`,
      )
      .run(
        sourceKey,
        comicId,
        info.comic.title,
        info.comic.coverRaw || null,
        root.id,
        selected.length,
        now,
        now,
      );
    const taskId = Number(taskInfo.lastInsertRowid);

    const insertChapter = this.db.prepare(
      `INSERT INTO download_chapters(task_id, chapter_id, chapter_title, sort_index, status, updated_at)
       VALUES (?, ?, ?, ?, 'pending', ?)`,
    );
    if (selected.length === 0) {
      // 无章节漫画：单章节占位
      insertChapter.run(taskId, '', info.comic.title, 0, now);
    } else {
      selected.forEach((c, index) => {
        insertChapter.run(taskId, c.id, c.title, index, now);
      });
    }

    const task = this.row(taskId);
    this.hub.broadcast('download.updated', this.eventPayload(task));
    logger.info('download', `入队任务 #${taskId} ${info.comic.title}（${selected.length} 章）`);
    void this.pump();
    return task;
  }

  /* ------------------------------ 控制 ------------------------------ */

  async pause(id: number): Promise<TaskRow> {
    const task = this.row(id);
    if (this.run && this.run.taskId === id) {
      this.run.control.paused = true;
    } else if (task.status === 'queued') {
      this.updateTask(id, { status: 'paused' });
    }
    return this.row(id);
  }

  async resume(id: number): Promise<TaskRow> {
    const task = this.row(id);
    if (task.status === 'paused' || task.status === 'error') {
      this.updateTask(id, { status: 'queued', error: null });
      void this.pump();
    }
    return this.row(id);
  }

  async retry(id: number): Promise<TaskRow> {
    const task = this.row(id);
    if (task.status === 'running') throw new AppError('CONFLICT', '任务正在下载中');
    this.db
      .prepare("UPDATE download_chapters SET status = 'pending', error = NULL, updated_at = ? WHERE task_id = ? AND status IN ('error','pending')")
      .run(Date.now(), id);
    this.db
      .prepare(
        "UPDATE download_tasks SET status = 'queued', error = NULL, chapters_done = (SELECT COUNT(*) FROM download_chapters WHERE task_id = ? AND status = 'done'), pages_done = (SELECT COALESCE(SUM(pages_done),0) FROM download_chapters WHERE task_id = ?), updated_at = ? WHERE id = ?",
      )
      .run(id, id, Date.now(), id);
    void this.pump();
    return this.row(id);
  }

  async cancel(id: number): Promise<TaskRow> {
    const task = this.row(id);
    if (this.run && this.run.taskId === id) {
      this.run.control.canceled = true;
      // 等待循环收敛
      for (let i = 0; i < 200 && this.run && this.run.taskId === id; i += 1) await sleep(50);
    }
    this.updateTask(id, { status: 'canceled', error: null });
    return this.row(id);
  }

  moveToFront(id: number): TaskRow {
    const task = this.row(id);
    const maxPriority = (this.db.prepare('SELECT COALESCE(MAX(priority),0) AS p FROM download_tasks').get() as { p: number }).p;
    this.db.prepare('UPDATE download_tasks SET priority = ?, updated_at = ? WHERE id = ?').run(maxPriority + 1, Date.now(), id);
    void this.pump();
    return this.row(task.id);
  }

  delete(id: number, deleteFiles: boolean): void {
    const task = this.row(id);
    if (this.run && this.run.taskId === id) {
      this.run.control.canceled = true;
    }
    if (deleteFiles && task.target_rel_path) {
      try {
        const root = this.library.getRoot(task.root_id);
        this.writer.removeComicDir(root.path, task.target_rel_path);
      } catch (e) {
        logger.warn('download', `删除目录失败：${(e as Error).message}`);
      }
    }
    this.db.prepare('DELETE FROM download_tasks WHERE id = ?').run(id);
    this.hub.broadcast('download.finished', { taskId: id, status: 'canceled' });
  }

  /* ------------------------------ 调度 ------------------------------ */

  private async pump(): Promise<void> {
    if (this.stopping || this.run) return;
    const next = this.db
      .prepare("SELECT * FROM download_tasks WHERE status = 'queued' ORDER BY priority DESC, created_at ASC LIMIT 1")
      .get() as TaskRow | undefined;
    if (!next) {
      this.hub.broadcast('library.changed', { reason: 'download-idle' });
      return;
    }
    const control: RunControl = { canceled: false, paused: false };
    this.run = { taskId: next.id, control, bytesWindow: [], lastFlush: 0 };
    try {
      await this.runTask(next, control);
    } catch (e) {
      const message = (e as Error).message;
      logger.error('download', `任务 #${next.id} 失败：${message}`);
      this.updateTask(next.id, { status: 'error', error: message, finished_at: Date.now() });
      this.hub.broadcast('download.finished', { taskId: next.id, status: 'error' });
    } finally {
      this.run = null;
      this.speedByTask.delete(next.id);
      if (!this.stopping) setImmediate(() => void this.pump());
    }
  }

  private async runTask(task: TaskRow, control: RunControl): Promise<void> {
    const root = this.library.getRoot(task.root_id);
    const rootPath = path.resolve(root.path);
    const marker: ComicMarker = {
      sourceKey: task.source_key,
      comicId: task.comic_id,
      title: task.comic_title,
      createdAt: Date.now(),
    };

    this.updateTask(task.id, { status: 'running', started_at: task.started_at ?? Date.now() });
    const target = this.writer.resolveComicDir(rootPath, task.comic_title, marker);
    this.writer.reserve(target.dirName);
    this.writer.writeMarker(target.fullPath, marker);
    this.updateTask(task.id, { target_rel_path: target.dirName });

    // 封面
    if (task.cover_url && !this.writer.hasCover(target.fullPath)) {
      try {
        const cover = await this.media.fetchImageBytes({
          sourceKey: task.source_key,
          url: task.cover_url,
          comicId: task.comic_id,
        });
        this.writer.writeCover(target.fullPath, cover.bytes);
      } catch (e) {
        logger.warn('download', `封面下载失败 #${task.id}: ${(e as Error).message}`);
      }
    }

    const chapters = this.chapterRows(task.id);
    const hasChapters = !(chapters.length === 1 && chapters[0]!.chapter_id === '');

    let pagesTotal = 0;
    for (const chapter of chapters) {
      if (control.canceled) break;
      while (control.paused) {
        this.updateTask(task.id, { status: 'paused' });
        await sleep(500);
        if (control.canceled) break;
      }
      if (control.canceled) break;

      if (chapter.status === 'done') {
        pagesTotal += chapter.pages_total ?? chapter.pages_done;
        continue;
      }
      try {
        const pages = await this.downloadChapter(task, chapter, target.fullPath, hasChapters, control, marker);
        pagesTotal += pages.pages;
      } catch (e) {
        if (control.canceled) break;
        logger.warn('download', `章节 ${chapter.chapter_id} 失败：${(e as Error).message}`);
        this.db
          .prepare("UPDATE download_chapters SET status = 'error', error = ?, updated_at = ? WHERE id = ?")
          .run((e as Error).message, Date.now(), chapter.id);
        this.hub.broadcast('download.chapter', {
          taskId: task.id,
          chapterId: chapter.chapter_id,
          status: 'error',
        });
      }
    }

    if (control.canceled) {
      this.updateTask(task.id, { status: 'canceled', finished_at: Date.now() });
      this.hub.broadcast('download.finished', { taskId: task.id, status: 'canceled' });
      return;
    }
    if (control.paused) {
      this.updateTask(task.id, { status: 'paused' });
      return;
    }

    const errorCount = (
      this.db.prepare("SELECT COUNT(*) AS c FROM download_chapters WHERE task_id = ? AND status = 'error'").get(task.id) as {
        c: number;
      }
    ).c;

    this.updateTask(task.id, {
      status: errorCount > 0 ? 'error' : 'done',
      error: errorCount > 0 ? `${errorCount} 个章节失败` : null,
      finished_at: Date.now(),
    });

    // 加入本地索引并关联源
    try {
      const row = await this.library.indexPath(task.root_id, target.dirName);
      if (row) this.library.linkSource(row.id, task.source_key, task.comic_id);
    } catch (e) {
      logger.warn('download', `索引失败：${(e as Error).message}`);
    }

    this.hub.broadcast('download.finished', { taskId: task.id, status: errorCount > 0 ? 'error' : 'done' });
    this.hub.broadcast('library.changed', { reason: 'download' });
    logger.info('download', `任务 #${task.id} ${errorCount > 0 ? '部分失败' : '完成'}：${target.dirName}`);
  }

  private async downloadChapter(
    task: TaskRow,
    chapter: ChapterRow,
    comicDir: string,
    hasChapters: boolean,
    control: RunControl,
    marker: ComicMarker,
  ): Promise<{ pages: number }> {
    const chapterKey = chapter.chapter_id === '' ? null : chapter.chapter_id;
    const dir = this.writer.chapterDir(comicDir, chapterKey, hasChapters);
    this.db
      .prepare("UPDATE download_chapters SET status = 'running', updated_at = ? WHERE id = ?")
      .run(Date.now(), chapter.id);

    const images = await this.chapterCache.get(task.source_key, task.comic_id, chapterKey);
    if (!images.length) throw new Error('章节没有图片');
    this.db
      .prepare('UPDATE download_chapters SET pages_total = ?, updated_at = ? WHERE id = ?')
      .run(images.length, Date.now(), chapter.id);
    this.updateTask(task.id, { pages_total: this.totalPagesOf(task.id) });

    const existing = this.writer.existingPageIndexes(dir);
    const pending: number[] = [];
    for (let i = 0; i < images.length; i += 1) {
      if (!existing.has(i)) pending.push(i);
    }
    let done = images.length - pending.length;

    const concurrency = Math.max(1, Math.min(8, this.cfg.downloadConcurrency));
    let cursor = 0;
    const failure: { error: Error | null } = { error: null };
    const currentError = (): Error | null => failure.error;

    const worker = async (): Promise<void> => {
      while (true) {
        if (control.canceled || control.paused || failure.error) return;
        const index = cursor;
        cursor += 1;
        if (index >= pending.length) return;
        const pageIndex = pending[index]!;
        try {
          const fetched = await this.media.fetchImageBytes({
            sourceKey: task.source_key,
            url: images[pageIndex]!,
            comicId: task.comic_id,
            chapterId: chapterKey,
          });
          this.writer.writePage(dir, pageIndex, fetched.bytes);
          done += 1;
          this.recordBytes(task.id, fetched.bytes.length);
          this.progress(task, chapter, done);
        } catch (e) {
          failure.error = e as Error;
          return;
        }
      }
    };

    let attempt = 0;
    while (attempt <= MAX_CHAPTER_RETRY) {
      failure.error = null;
      await Promise.all(Array.from({ length: concurrency }, () => worker()));
      if (!failure.error || control.canceled || control.paused) break;
      attempt += 1;
      if (attempt > MAX_CHAPTER_RETRY) break;
      logger.warn('download', `章节 ${chapter.chapter_id} 第 ${attempt} 次重试：${currentError()?.message ?? "未知错误"}`);
      await sleep(500 * attempt);
    }

    if (failure.error && !control.canceled && !control.paused) throw failure.error;
    if (control.canceled) throw new Error('已取消');

    this.db
      .prepare("UPDATE download_chapters SET status = 'done', pages_done = ?, error = NULL, updated_at = ? WHERE id = ?")
      .run(done, Date.now(), chapter.id);
    this.db
      .prepare('UPDATE download_tasks SET chapters_done = (SELECT COUNT(*) FROM download_chapters WHERE task_id = ? AND status = \'done\'), updated_at = ? WHERE id = ?')
      .run(task.id, Date.now(), task.id);
    this.hub.broadcast('download.chapter', { taskId: task.id, chapterId: chapter.chapter_id, status: 'done' });
    this.flush(task.id);
    return { pages: images.length };
  }

  private totalPagesOf(taskId: number): number {
    const row = this.db
      .prepare('SELECT COALESCE(SUM(pages_total),0) AS c FROM download_chapters WHERE task_id = ?')
      .get(taskId) as { c: number };
    return Number(row.c ?? 0);
  }

  private recordBytes(taskId: number, bytes: number): void {
    if (!this.run || this.run.taskId !== taskId) return;
    const now = Date.now();
    this.run.bytesWindow.push({ at: now, bytes });
    const cutoff = now - 3000;
    this.run.bytesWindow = this.run.bytesWindow.filter((b) => b.at >= cutoff);
    const total = this.run.bytesWindow.reduce((sum, b) => sum + b.bytes, 0);
    const span = Math.max(1000, now - (this.run.bytesWindow[0]?.at ?? now));
    this.speedByTask.set(taskId, Math.round((total / span) * 1000));
  }

  private progress(task: TaskRow, chapter: ChapterRow, doneInChapter: number): void {
    const current = this.row(task.id);
    const pagesDone = this.db
      .prepare('SELECT COALESCE(SUM(pages_done),0) AS c FROM download_chapters WHERE task_id = ? AND id != ?')
      .get(task.id, chapter.id) as { c: number };
    const total = Number(pagesDone.c ?? 0) + doneInChapter;
    this.db
      .prepare('UPDATE download_chapters SET pages_done = ?, updated_at = ? WHERE id = ?')
      .run(doneInChapter, Date.now(), chapter.id);
    this.db.prepare('UPDATE download_tasks SET pages_done = ?, updated_at = ? WHERE id = ?').run(total, Date.now(), task.id);

    const now = Date.now();
    if (this.run && this.run.taskId === task.id && now - this.run.lastFlush < FLUSH_INTERVAL_MS) return;
    if (this.run) this.run.lastFlush = now;
    const latest = this.row(task.id);
    this.hub.broadcast('download.updated', this.eventPayload(latest));
    void current;
  }

  private flush(taskId: number): void {
    const row = this.row(taskId);
    this.hub.broadcast('download.updated', this.eventPayload(row));
  }

  private eventPayload(row: TaskRow) {
    return {
      taskId: row.id,
      status: row.status,
      chaptersDone: row.chapters_done,
      chaptersTotal: row.chapters_total,
      pagesDone: row.pages_done,
      pagesTotal: row.pages_total,
      speed: this.speedOf(row.id),
    };
  }

  private updateTask(id: number, patch: Partial<TaskRow>): void {
    const fields: string[] = [];
    const values: unknown[] = [];
    for (const [key, value] of Object.entries(patch)) {
      if (key === 'id') continue;
      fields.push(`${key} = ?`);
      values.push(value as never);
    }
    fields.push('updated_at = ?');
    values.push(Date.now());
    values.push(id);
    this.db.prepare(`UPDATE download_tasks SET ${fields.join(', ')} WHERE id = ?`).run(...values);
    const row = this.row(id);
    this.hub.broadcast('download.updated', this.eventPayload(row));
  }

  /** 供测试/诊断：当前运行任务 */
  get currentTaskId(): number | null {
    return this.run?.taskId ?? null;
  }
}
