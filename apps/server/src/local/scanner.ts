import fs from 'node:fs';
import path from 'node:path';
import type { DB } from '../db';
import type { AppConfig } from '../config';
import { AppError, notFound, pathOutside, validation } from '../errors';
import type { EventHub } from '../events';
import { logger } from '../logger';
import {
  archiveFormatOf,
  compareNatural,
  comparePageFiles,
  detectImageType,
  isHiddenName,
  isImageFile,
  isInside,
  newId,
  resolveInside,
  stripArchiveExtension,
  UNSUPPORTED_ARCHIVE_EXTENSIONS,
} from '../util';
import { analyzeArchiveEntries, listArchive, readArchiveEntry, type ArchiveKind } from './archive';

export interface RootRow {
  id: string;
  label: string;
  path: string;
  writable: number;
  enabled: number;
  created_at: number;
}

export interface LocalComicRow {
  id: number;
  root_id: string;
  rel_path: string;
  kind: 'dir' | 'archive';
  archive_format: ArchiveKind | null;
  title: string;
  subtitle: string;
  tags: string;
  cover_rel: string;
  has_chapters: number;
  page_count: number | null;
  size_bytes: number;
  mtime: number;
  fingerprint: string | null;
  source_key: string | null;
  comic_id: string | null;
  scanned_at: number;
  missing: number;
}

export interface LocalChapterRow {
  id: number;
  local_comic_id: number;
  chapter_key: string;
  title: string;
  rel_path: string;
  sort_index: number;
  page_count: number | null;
  mtime: number | null;
}

export interface ScanJobState {
  jobId: string;
  rootId: string;
  status: 'running' | 'done' | 'error';
  scanned: number;
  total: number;
  added: number;
  updated: number;
  removed: number;
  unchanged: number;
  errors: { path: string; error: string }[];
  startedAt: number;
  finishedAt: number | null;
}

interface DirAnalysis {
  title: string;
  coverRel: string;
  hasChapters: boolean;
  pageCount: number | null;
  totalPages: number;
  chapters: { key: string; title: string; relPath: string; pageCount: number; mtime: number }[];
  mtime: number;
  fingerprint: string;
}

export class LocalLibrary {
  private jobs = new Map<string, ScanJobState>();
  private scanning = new Set<string>();

  constructor(
    private readonly db: DB,
    private readonly cfg: AppConfig,
    private readonly hub: EventHub,
  ) {}

  /* ------------------------------- 根目录 ------------------------------- */

  syncRootsFromConfig(): void {
    const insert = this.db.prepare(
      `INSERT INTO library_roots(id, label, path, writable, enabled, created_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET label = excluded.label, path = excluded.path,
         writable = excluded.writable`,
    );
    for (const root of this.cfg.libraryRoots) {
      insert.run(root.id, root.label, path.resolve(root.path), root.writable ? 1 : 0, root.enabled === false ? 0 : 1, Date.now());
    }
  }

  listRoots(withCounts = true) {
    const rows = this.db.prepare('SELECT * FROM library_roots ORDER BY id').all() as RootRow[];
    return rows.map((r) => {
      const count = withCounts
        ? (this.db
            .prepare('SELECT COUNT(*) AS c FROM local_comics WHERE root_id = ? AND missing = 0')
            .get(r.id) as { c: number }).c
        : 0;
      const last = this.db
        .prepare('SELECT MAX(scanned_at) AS t FROM local_comics WHERE root_id = ?')
        .get(r.id) as { t: number | null };
      return {
        id: r.id,
        label: r.label,
        path: r.path,
        writable: Boolean(r.writable),
        enabled: Boolean(r.enabled),
        comicCount: count,
        lastScanAt: last?.t ?? null,
      };
    });
  }

  getRoot(id: string): RootRow {
    const row = this.db.prepare('SELECT * FROM library_roots WHERE id = ?').get(id) as RootRow | undefined;
    if (!row) throw notFound(`根目录 ${id} 不存在`);
    return row;
  }

  defaultWritableRoot(): RootRow {
    const preferred = this.db.prepare('SELECT * FROM library_roots WHERE id = ?').get(this.cfg.downloadRootId) as
      | RootRow
      | undefined;
    if (preferred && preferred.writable) return preferred;
    const anyWritable = this.db.prepare('SELECT * FROM library_roots WHERE writable = 1 ORDER BY id LIMIT 1').get() as
      | RootRow
      | undefined;
    if (anyWritable) return anyWritable;
    throw validation('没有可写的库根目录，请先在设置中配置 LIBRARY_ROOTS');
  }

  addRoot(input: { id?: string; label?: string; path: string; writable?: boolean }): RootRow {
    if (!input.path || !fs.existsSync(input.path) || !fs.statSync(input.path).isDirectory()) {
      throw validation(`目录不存在或不是目录：${input.path}`);
    }
    const abs = path.resolve(input.path);
    const id =
      (input.id ?? path.basename(abs))
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '') || `root${Date.now()}`;
    this.db
      .prepare(
        `INSERT INTO library_roots(id, label, path, writable, enabled, created_at) VALUES (?, ?, ?, ?, 1, ?)
         ON CONFLICT(id) DO UPDATE SET label = excluded.label, path = excluded.path, writable = excluded.writable`,
      )
      .run(id, input.label ?? path.basename(abs), abs, input.writable === false ? 0 : 1, Date.now());
    return this.getRoot(id);
  }

  updateRoot(id: string, patch: { label?: string; writable?: boolean; enabled?: boolean }): RootRow {
    const root = this.getRoot(id);
    this.db
      .prepare('UPDATE library_roots SET label = ?, writable = ?, enabled = ? WHERE id = ?')
      .run(
        patch.label ?? root.label,
        patch.writable === undefined ? root.writable : patch.writable ? 1 : 0,
        patch.enabled === undefined ? root.enabled : patch.enabled ? 1 : 0,
        id,
      );
    return this.getRoot(id);
  }

  removeRoot(id: string): void {
    const root = this.getRoot(id);
    this.db.prepare('DELETE FROM local_comics WHERE root_id = ?').run(root.id);
    this.db.prepare('DELETE FROM library_roots WHERE id = ?').run(root.id);
  }

  /* ------------------------------- 扫描 ------------------------------- */

  getJob(jobId: string): ScanJobState {
    const job = this.jobs.get(jobId);
    if (!job) throw notFound('扫描任务不存在');
    return job;
  }

  isScanning(rootId?: string): boolean {
    return rootId ? this.scanning.has(rootId) : this.scanning.size > 0;
  }

  /** 启动后台扫描，立即返回 job 快照。 */
  startScan(rootId: string, full = false): ScanJobState {
    const root = this.getRoot(rootId);
    if (this.scanning.has(rootId)) {
      const running = [...this.jobs.values()].find((j) => j.rootId === rootId && j.status === 'running');
      if (running) return running;
    }
    const job: ScanJobState = {
      jobId: newId('scan_'),
      rootId,
      status: 'running',
      scanned: 0,
      total: 0,
      added: 0,
      updated: 0,
      removed: 0,
      unchanged: 0,
      errors: [],
      startedAt: Date.now(),
      finishedAt: null,
    };
    this.jobs.set(job.jobId, job);
    this.scanning.add(rootId);
    void this.runScan(job, root, full).finally(() => {
      this.scanning.delete(rootId);
    });
    return job;
  }

  /** 同步执行完整扫描（测试与启动时可用）。 */
  async scanNow(rootId: string, full = false): Promise<ScanJobState> {
    const job: ScanJobState = {
      jobId: newId('scan_'),
      rootId,
      status: 'running',
      scanned: 0,
      total: 0,
      added: 0,
      updated: 0,
      removed: 0,
      unchanged: 0,
      errors: [],
      startedAt: Date.now(),
      finishedAt: null,
    };
    this.jobs.set(job.jobId, job);
    const root = this.getRoot(rootId);
    await this.runScan(job, root, full);
    return job;
  }

  private async runScan(job: ScanJobState, root: RootRow, full: boolean): Promise<void> {
    const rootPath = path.resolve(root.path);
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(rootPath, { withFileTypes: true });
    } catch (e) {
      job.status = 'error';
      job.errors.push({ path: rootPath, error: `无法读取根目录：${(e as Error).message}` });
      job.finishedAt = Date.now();
      logger.error('scan', `根目录不可读 ${rootPath}: ${(e as Error).message}`);
      return;
    }

    const candidates = entries.filter((e) => {
      if (isHiddenName(e.name)) return false;
      if (e.isDirectory()) return true;
      if (e.isFile()) {
        const fmt = archiveFormatOf(e.name);
        const unsupported = UNSUPPORTED_ARCHIVE_EXTENSIONS.has(path.extname(e.name).toLowerCase());
        return Boolean(fmt) || unsupported;
      }
      return false;
    });
    job.total = candidates.length;

    const seen = new Set<string>();
    const startedAt = Date.now();

    for (const entry of candidates) {
      job.scanned += 1;
      try {
        const fullPath = path.join(rootPath, entry.name);
        if (entry.isDirectory()) {
          const analysis = this.analyzeDir(fullPath, entry.name);
          seen.add(entry.name);
          this.upsertComic(root.id, entry.name, 'dir', null, analysis, full, job);
        } else {
          const ext = path.extname(entry.name).toLowerCase();
          if (UNSUPPORTED_ARCHIVE_EXTENSIONS.has(ext)) {
            job.errors.push({ path: entry.name, error: 'UNSUPPORTED_ARCHIVE' });
            continue;
          }
          const fmt = archiveFormatOf(entry.name);
          if (!fmt) continue;
          const analysis = await this.analyzeArchive(fullPath, entry.name, fmt);
          seen.add(entry.name);
          this.upsertComic(root.id, entry.name, 'archive', fmt, analysis, full, job);
        }
      } catch (e) {
        job.errors.push({ path: entry.name, error: (e as Error).message });
        logger.warn('scan', `扫描 ${entry.name} 失败：${(e as Error).message}`);
      }
      if (job.scanned % 25 === 0 || job.scanned === job.total) {
        this.hub.broadcast('scan.progress', { jobId: job.jobId, scanned: job.scanned, total: job.total });
      }
    }

    // 标记消失项
    const existing = this.db
      .prepare('SELECT id, rel_path FROM local_comics WHERE root_id = ? AND missing = 0')
      .all(root.id) as { id: number; rel_path: string }[];
    for (const row of existing) {
      if (!seen.has(row.rel_path)) {
        this.db.prepare('UPDATE local_comics SET missing = 1, scanned_at = ? WHERE id = ?').run(Date.now(), row.id);
        job.removed += 1;
      }
    }

    job.status = 'done';
    job.finishedAt = Date.now();
    logger.info(
      'scan',
      `扫描完成 root=${root.id} 共 ${job.total} 项，新增 ${job.added}，更新 ${job.updated}，未变 ${job.unchanged}，缺失 ${job.removed}，耗时 ${job.finishedAt - startedAt}ms`,
    );
    this.hub.broadcast('scan.progress', { jobId: job.jobId, scanned: job.scanned, total: job.total, done: true });
    this.hub.broadcast('library.changed', { reason: 'scan' });
  }

  private analyzeDir(dirPath: string, name: string): DirAnalysis {
    const stat = fs.statSync(dirPath);
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(dirPath, { withFileTypes: true });
    } catch {
      entries = [];
    }
    const visible = entries.filter((e) => !isHiddenName(e.name));
    const dirs = visible.filter((e) => e.isDirectory());
    const files = visible.filter((e) => e.isFile());
    const images = files.filter((e) => isImageFile(e.name));
    const coverFile = files.find((e) => e.name.toLowerCase().startsWith('cover.'));

    if (dirs.length > 0) {
      const sortedDirs = [...dirs].sort((a, b) => compareNatural(a.name, b.name));
      const chapters: DirAnalysis['chapters'] = [];
      for (const d of sortedDirs) {
        const chapterPath = path.join(dirPath, d.name);
        let inner: fs.Dirent[] = [];
        try {
          inner = fs.readdirSync(chapterPath, { withFileTypes: true });
        } catch {
          inner = [];
        }
        const pageFiles = inner.filter((e) => e.isFile() && !isHiddenName(e.name) && isImageFile(e.name));
        let chapterMtime = 0;
        try {
          chapterMtime = Math.trunc(fs.statSync(chapterPath).mtimeMs);
        } catch {
          chapterMtime = 0;
        }
        if (!pageFiles.length) continue;
        chapters.push({
          key: d.name,
          title: d.name,
          relPath: d.name,
          pageCount: pageFiles.length,
          mtime: chapterMtime,
        });
      }
      const totalPages = chapters.reduce((sum, c) => sum + c.pageCount, 0);
      let coverRel = coverFile?.name ?? images[0]?.name ?? '';
      if (!coverRel && chapters.length) {
        const firstChapter = chapters[0]!;
        try {
          const inner = fs
            .readdirSync(path.join(dirPath, firstChapter.relPath))
            .filter((n) => isImageFile(n) && !isHiddenName(n))
            .sort(comparePageFiles);
          if (inner[0]) coverRel = `${firstChapter.relPath}/${inner[0]}`;
        } catch {
          /* ignore */
        }
      }
      return {
        title: name,
        coverRel,
        hasChapters: true,
        pageCount: null,
        totalPages,
        chapters,
        mtime: Math.trunc(stat.mtimeMs),
        fingerprint: `dir|${Math.trunc(stat.mtimeMs)}|${visible.length}|${dirs.length}|${totalPages}`,
      };
    }

    const pages = images
      .map((e) => e.name)
      .filter((n) => !n.toLowerCase().startsWith('cover.'))
      .sort(comparePageFiles);
    return {
      title: name,
      coverRel: coverFile?.name ?? pages[0] ?? '',
      hasChapters: false,
      pageCount: pages.length,
      totalPages: pages.length,
      chapters: [],
      mtime: Math.trunc(stat.mtimeMs),
      fingerprint: `dir|${Math.trunc(stat.mtimeMs)}|${visible.length}|0|${pages.length}`,
    };
  }

  private async analyzeArchive(fullPath: string, name: string, kind: ArchiveKind): Promise<DirAnalysis> {
    const stat = fs.statSync(fullPath);
    const entries = await listArchive(fullPath, kind, this.cfg.sevenZipPath);
    const structure = analyzeArchiveEntries(entries);
    const hasChapters = structure.groups.length > 1 || (structure.groups.length === 1 && structure.groups[0]!.key !== '');
    const chapters = structure.groups
      .filter((g) => g.key !== '' || !hasChapters)
      .map((g, _i) => {
        const pageEntries = g.entries
          .filter((e) => isImageFile(e.name))
          .sort((a, b) => comparePageFiles(a.name, b.name));
        return {
          key: hasChapters ? g.key : '',
          title: hasChapters ? g.key : stripArchiveExtension(name),
          relPath: g.key,
          pageCount: pageEntries.length,
          mtime: Math.trunc(stat.mtimeMs),
        };
      })
      .filter((c) => c.pageCount > 0);

    const totalPages = chapters.reduce((sum, c) => sum + c.pageCount, 0);
    const coverEntry =
      entries.find((e) => !e.isDir && path.basename(e.name).toLowerCase().startsWith('cover.')) ??
      (hasChapters ? undefined : chapters[0] && structure.groups[0]?.entries[0]);
    return {
      title: stripArchiveExtension(name),
      coverRel: coverEntry?.name ?? '',
      hasChapters,
      pageCount: hasChapters ? null : totalPages,
      totalPages,
      chapters,
      mtime: Math.trunc(stat.mtimeMs),
      fingerprint: `archive|${stat.size}|${Math.trunc(stat.mtimeMs)}|${totalPages}|${chapters.length}`,
    };
  }

  private upsertComic(
    rootId: string,
    relPath: string,
    kind: 'dir' | 'archive',
    fmt: ArchiveKind | null,
    analysis: DirAnalysis,
    full: boolean,
    job: ScanJobState,
  ): void {
    const existing = this.db
      .prepare('SELECT * FROM local_comics WHERE root_id = ? AND rel_path = ?')
      .get(rootId, relPath) as LocalComicRow | undefined;
    const now = Date.now();

    if (existing && !full && existing.fingerprint === analysis.fingerprint) {
      if (existing.missing) {
        this.db.prepare('UPDATE local_comics SET missing = 0, scanned_at = ? WHERE id = ?').run(now, existing.id);
      } else {
        this.db.prepare('UPDATE local_comics SET scanned_at = ? WHERE id = ?').run(now, existing.id);
      }
      job.unchanged += 1;
      return;
    }

    const sizeBytes =
      kind === 'archive' ? Math.trunc(fs.statSync(path.resolve(this.getRoot(rootId).path, relPath)).size) : 0;

    const tx = this.db.transaction(() => {
      if (existing) {
        this.db
          .prepare(
            `UPDATE local_comics SET kind = ?, archive_format = ?, title = ?, cover_rel = ?, has_chapters = ?,
               page_count = ?, size_bytes = ?, mtime = ?, fingerprint = ?, scanned_at = ?, missing = 0
             WHERE id = ?`,
          )
          .run(
            kind,
            fmt,
            analysis.title,
            analysis.coverRel,
            analysis.hasChapters ? 1 : 0,
            analysis.pageCount,
            sizeBytes,
            analysis.mtime,
            analysis.fingerprint,
            now,
            existing.id,
          );
        this.db.prepare('DELETE FROM local_chapters WHERE local_comic_id = ?').run(existing.id);
        this.insertChapters(existing.id, analysis);
      } else {
        const info = this.db
          .prepare(
            `INSERT INTO local_comics(root_id, rel_path, kind, archive_format, title, subtitle, tags, cover_rel,
               has_chapters, page_count, size_bytes, mtime, fingerprint, scanned_at, missing)
             VALUES (?, ?, ?, ?, ?, '', '[]', ?, ?, ?, ?, ?, ?, ?, 0)`,
          )
          .run(
            rootId,
            relPath,
            kind,
            fmt,
            analysis.title,
            analysis.coverRel,
            analysis.hasChapters ? 1 : 0,
            analysis.pageCount,
            sizeBytes,
            analysis.mtime,
            analysis.fingerprint,
            now,
          );
        this.insertChapters(Number(info.lastInsertRowid), analysis);
      }
    });
    tx();
    if (existing) job.updated += 1;
    else job.added += 1;
  }

  private insertChapters(comicId: number, analysis: DirAnalysis): void {
    if (!analysis.chapters.length) return;
    const stmt = this.db.prepare(
      `INSERT INTO local_chapters(local_comic_id, chapter_key, title, rel_path, sort_index, page_count, mtime)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    analysis.chapters.forEach((c, index) => {
      stmt.run(comicId, c.key || '', c.title, c.relPath, index, c.pageCount, c.mtime);
    });
  }

  /** 单本重新扫描。 */
  rescanComic(comicId: number): LocalComicRow {
    const row = this.getComicRow(comicId);
    const root = this.getRoot(row.root_id);
    const fullPath = resolveInside(root.path, row.rel_path);
    const job: ScanJobState = {
      jobId: 'inline',
      rootId: root.id,
      status: 'done',
      scanned: 1,
      total: 1,
      added: 0,
      updated: 0,
      removed: 0,
      unchanged: 0,
      errors: [],
      startedAt: Date.now(),
      finishedAt: null,
    };
    if (row.kind === 'dir') {
      this.upsertComic(root.id, row.rel_path, 'dir', null, this.analyzeDir(fullPath, row.rel_path), true, job);
    } else {
      const fmt = (row.archive_format ?? 'zip') as ArchiveKind;
      // 归档结构分析是异步的，这里同步路径不适用；由调用方使用 rescanComicAsync
      throw new AppError('INTERNAL', '归档漫画请使用异步刷新');
    }
    return this.getComicRow(comicId);
  }

  async rescanComicAsync(comicId: number): Promise<LocalComicRow> {
    const row = this.getComicRow(comicId);
    const root = this.getRoot(row.root_id);
    const fullPath = resolveInside(root.path, row.rel_path);
    const job: ScanJobState = {
      jobId: 'inline',
      rootId: root.id,
      status: 'done',
      scanned: 1,
      total: 1,
      added: 0,
      updated: 0,
      removed: 0,
      unchanged: 0,
      errors: [],
      startedAt: Date.now(),
      finishedAt: null,
    };
    if (row.kind === 'dir') {
      this.upsertComic(root.id, row.rel_path, 'dir', null, this.analyzeDir(fullPath, row.rel_path), true, job);
    } else {
      const fmt = (row.archive_format ?? 'zip') as ArchiveKind;
      const analysis = await this.analyzeArchive(fullPath, row.rel_path, fmt);
      this.upsertComic(root.id, row.rel_path, 'archive', fmt, analysis, true, job);
    }
    return this.getComicRow(comicId);
  }

  /* ------------------------------- 查询 ------------------------------- */

  getComicRow(id: number): LocalComicRow {
    const row = this.db.prepare('SELECT * FROM local_comics WHERE id = ?').get(id) as LocalComicRow | undefined;
    if (!row) throw notFound('本地漫画不存在');
    return row;
  }

  getChapters(comicId: number): LocalChapterRow[] {
    return this.db
      .prepare('SELECT * FROM local_chapters WHERE local_comic_id = ? ORDER BY sort_index')
      .all(comicId) as LocalChapterRow[];
  }

  listComics(options: { sort?: string; q?: string; rootId?: string; page: number; pageSize: number }): {
    rows: LocalComicRow[];
    total: number;
  } {
    const where: string[] = ['missing = 0'];
    const params: unknown[] = [];
    if (options.rootId) {
      where.push('root_id = ?');
      params.push(options.rootId);
    }
    if (options.q) {
      where.push('title LIKE ?');
      params.push(`%${options.q}%`);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = (this.db.prepare(`SELECT COUNT(*) AS c FROM local_comics ${whereSql}`).get(...params) as { c: number }).c;
    let orderSql = 'ORDER BY title COLLATE NOCASE ASC';
    switch (options.sort) {
      case 'time_desc':
        orderSql = 'ORDER BY mtime DESC';
        break;
      case 'time_asc':
        orderSql = 'ORDER BY mtime ASC';
        break;
      case 'size_desc':
        orderSql = 'ORDER BY size_bytes DESC';
        break;
      case 'title':
      default:
        break;
    }
    const rows = this.db
      .prepare(`SELECT * FROM local_comics ${whereSql} ${orderSql} LIMIT ? OFFSET ?`)
      .all(...params, options.pageSize, (options.page - 1) * options.pageSize) as LocalComicRow[];
    if (options.sort === 'title' || !options.sort) {
      rows.sort((a, b) => compareNatural(a.title, b.title));
    }
    return { rows, total };
  }

  /** 某本地漫画页面清单（含章节定位）。 */
  async pagesOf(comicId: number, chapterKey: string | null): Promise<{ index: number; name: string }[]> {
    const row = this.getComicRow(comicId);
    const root = this.getRoot(row.root_id);
    const fullPath = resolveInside(root.path, row.rel_path);

    if (row.kind === 'dir') {
      let dir = fullPath;
      if (row.has_chapters) {
        const chapters = this.getChapters(comicId);
        if (!chapters.length) throw notFound('该漫画没有章节');
        const chapter = chapterKey === null || chapterKey === undefined
          ? chapters[0]
          : chapters.find((c) => c.chapter_key === chapterKey);
        if (!chapter) throw notFound('章节不存在');
        dir = resolveInside(fullPath, chapter.rel_path);
      }
      let names: string[] = [];
      try {
        names = fs
          .readdirSync(dir, { withFileTypes: true })
          .filter((e) => e.isFile() && !isHiddenName(e.name) && isImageFile(e.name))
          .map((e) => e.name)
          .filter((n) => !(row.has_chapters === 0 && n.toLowerCase().startsWith('cover.')))
          .sort(comparePageFiles);
      } catch (e) {
        throw notFound(`章节目录不可读：${(e as Error).message}`);
      }
      return names.map((name, index) => ({ index, name }));
    }

    const fmt = (row.archive_format ?? 'zip') as ArchiveKind;
    const entries = await listArchive(fullPath, fmt, this.cfg.sevenZipPath);
    const structure = analyzeArchiveEntries(entries);
    let group = structure.groups.find((g) => g.key === (chapterKey ?? ''));
    if (!group) group = structure.groups[0];
    if (!group) return [];
    return group.entries
      .filter((e) => isImageFile(e.name))
      .sort((a, b) => comparePageFiles(a.name, b.name))
      .map((e, index) => ({ index, name: e.name }));
  }

  /** 解析某一页的物理位置。 */
  async locatePage(
    comicId: number,
    chapterKey: string | null,
    index: number,
  ): Promise<{ type: 'file'; path: string } | { type: 'archive'; file: string; kind: ArchiveKind; entry: string }> {
    const row = this.getComicRow(comicId);
    const root = this.getRoot(row.root_id);
    const fullPath = resolveInside(root.path, row.rel_path);
    const pages = await this.pagesOf(comicId, chapterKey);
    const page = pages[index];
    if (!page) throw notFound('页不存在');
    if (row.kind === 'dir') {
      const base = row.has_chapters
        ? resolveInside(fullPath, this.getChapters(comicId).find((c) => c.chapter_key === (chapterKey ?? ''))?.rel_path ?? '')
        : fullPath;
      const filePath = resolveInside(base, page.name);
      if (!isInside(fullPath, filePath)) throw pathOutside();
      return { type: 'file', path: filePath };
    }
    return { type: 'archive', file: fullPath, kind: (row.archive_format ?? 'zip') as ArchiveKind, entry: page.name };
  }

  /** 封面：返回文件路径或归档条目。 */
  async locateCover(
    comicId: number,
  ): Promise<{ type: 'file'; path: string } | { type: 'archive'; file: string; kind: ArchiveKind; entry: string } | null> {
    const row = this.getComicRow(comicId);
    if (!row.cover_rel) return null;
    const root = this.getRoot(row.root_id);
    const fullPath = resolveInside(root.path, row.rel_path);
    if (row.kind === 'dir') {
      const filePath = resolveInside(fullPath, row.cover_rel);
      if (!fs.existsSync(filePath)) return null;
      return { type: 'file', path: filePath };
    }
    return { type: 'archive', file: fullPath, kind: (row.archive_format ?? 'zip') as ArchiveKind, entry: row.cover_rel };
  }

  async readPageBytes(location: Awaited<ReturnType<LocalLibrary['locatePage']>>): Promise<Buffer> {
    if (location.type === 'file') return fs.promises.readFile(location.path);
    return readArchiveEntry(location.file, location.kind, location.entry, this.cfg.sevenZipPath);
  }

  /** 由下载器写入关联信息。 */
  linkSource(comicId: number, sourceKey: string, sourceComicId: string): void {
    this.db
      .prepare('UPDATE local_comics SET source_key = ?, comic_id = ? WHERE id = ?')
      .run(sourceKey, sourceComicId, comicId);
  }

  /** 下载完成后：把新落盘的目录/归档加入本地索引，返回行。 */
  async indexPath(rootId: string, relPath: string): Promise<LocalComicRow | null> {
    const root = this.getRoot(rootId);
    const fullPath = resolveInside(root.path, relPath);
    if (!fs.existsSync(fullPath)) return null;
    const stat = fs.statSync(fullPath);
    const job: ScanJobState = {
      jobId: 'inline',
      rootId,
      status: 'done',
      scanned: 1,
      total: 1,
      added: 0,
      updated: 0,
      removed: 0,
      unchanged: 0,
      errors: [],
      startedAt: Date.now(),
      finishedAt: null,
    };
    if (stat.isDirectory()) {
      this.upsertComic(rootId, relPath, 'dir', null, this.analyzeDir(fullPath, relPath), true, job);
    } else {
      const fmt = archiveFormatOf(relPath);
      if (!fmt) return null;
      const analysis = await this.analyzeArchive(fullPath, relPath, fmt);
      this.upsertComic(rootId, relPath, 'archive', fmt, analysis, true, job);
    }
    return this.findByPath(rootId, relPath);
  }

  findBySource(sourceKey: string, comicId: string): LocalComicRow | null {
    const row = this.db
      .prepare('SELECT * FROM local_comics WHERE source_key = ? AND comic_id = ? AND missing = 0 LIMIT 1')
      .get(sourceKey, comicId) as LocalComicRow | undefined;
    return row ?? null;
  }

  findByPath(rootId: string, relPath: string): LocalComicRow | null {
    const row = this.db.prepare('SELECT * FROM local_comics WHERE root_id = ? AND rel_path = ?').get(rootId, relPath) as
      | LocalComicRow
      | undefined;
    return row ?? null;
  }

  chapterPageCount(comicId: number, chapterKey: string): number | null {
    const row = this.db
      .prepare('SELECT page_count FROM local_chapters WHERE local_comic_id = ? AND chapter_key = ?')
      .get(comicId, chapterKey) as { page_count: number | null } | undefined;
    return row?.page_count ?? null;
  }

  stats(): { comics: number; chapters: number } {
    const comics = (this.db.prepare('SELECT COUNT(*) AS c FROM local_comics WHERE missing = 0').get() as { c: number }).c;
    const chapters = (this.db.prepare('SELECT COUNT(*) AS c FROM local_chapters').get() as { c: number }).c;
    return { comics, chapters };
  }

  /** 从磁盘读取图片并探测类型（用于封面）。 */
  static async readImage(buf: Buffer): Promise<{ mime: string; ext: string }> {
    return detectImageType(buf);
  }
}
