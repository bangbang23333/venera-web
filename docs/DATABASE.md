# Venera Web · 数据库设计（v0.1）

- 引擎：SQLite 3（better-sqlite3，同步 API，单进程单写者）。
- 业务库：`$DATA_DIR/web.db`。
- 运行时库：`$DATA_DIR/venera-runtime/assets/database.db`（由 `venera-runtime` 管理：源数据、源设置、Cookie、locale）。**两库分离**，互不直接读写对方表。
- 只读参考：Venera 的 `local.db` / `history.db` / `cookie.db` 仅在“导入/迁移”功能中读取，不参与日常查询。

---

## 1. 连接与 PRAGMA

```sql
PRAGMA journal_mode = WAL;
PRAGMA synchronous  = NORMAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;
PRAGMA temp_store   = MEMORY;
```

- 单进程内使用一个 `Database` 实例；所有写操作走同步事务（`db.transaction`）。
- 迁移用 `PRAGMA user_version` 记录版本，迁移文件按序号执行，单个事务提交。
- WAL 文件会随写入增长；每小时 `PRAGMA wal_checkpoint(TRUNCATE)` 一次（空闲时）。

---

## 2. 表结构（DDL）

> 版本：v1（`user_version = 1`）。注释中的“用途”不要写进正式 SQL。

```sql
-- 安装元信息（单行键值）
CREATE TABLE app_meta (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

-- 登录会话（token 只存哈希）
CREATE TABLE sessions (
  token_hash   TEXT PRIMARY KEY,
  created_at   INTEGER NOT NULL,
  last_used_at INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL,
  ip           TEXT,
  user_agent   TEXT
);
CREATE INDEX idx_sessions_expires ON sessions(expires_at);

-- 全局设置：reader / appearance / library / downloads 各一行 JSON
CREATE TABLE settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,          -- JSON
  updated_at INTEGER NOT NULL
);

-- 本地漫画根目录
CREATE TABLE library_roots (
  id         TEXT PRIMARY KEY,       -- slug: venera / extra
  label      TEXT NOT NULL,
  path       TEXT NOT NULL UNIQUE,   -- 绝对路径
  writable   INTEGER NOT NULL DEFAULT 0,
  enabled    INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);

-- 书架分类（对应 Venera 的收藏文件夹）
CREATE TABLE categories (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL UNIQUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

-- 书架条目（在线源漫画或本地漫画）
CREATE TABLE library_items (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  source_key  TEXT NOT NULL,               -- 源 key；本地漫画为 'local'
  comic_id    TEXT NOT NULL,               -- 源漫画 ID；本地漫画为 local_comics.id 的十进制字符串
  title       TEXT NOT NULL,
  subtitle    TEXT NOT NULL DEFAULT '',
  cover       TEXT NOT NULL DEFAULT '',    -- 远程 URL 或本地封面路径（本地用 /api/media/local/…）
  description TEXT NOT NULL DEFAULT '',
  tags        TEXT NOT NULL DEFAULT '[]',  -- JSON string[]
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  added_at    INTEGER NOT NULL,
  last_read_at INTEGER,
  UNIQUE (source_key, comic_id)
);
CREATE INDEX idx_library_category ON library_items(category_id, sort_order, id);
CREATE INDEX idx_library_added    ON library_items(added_at DESC);

-- 本地漫画扫描索引（不依赖 Venera local.db）
CREATE TABLE local_comics (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  root_id       TEXT NOT NULL REFERENCES library_roots(id) ON DELETE CASCADE,
  rel_path      TEXT NOT NULL,             -- 相对 root path；目录名或归档文件名
  kind          TEXT NOT NULL CHECK (kind IN ('dir','archive')),
  archive_format TEXT CHECK (archive_format IN ('zip','cbz','7z','cb7') OR archive_format IS NULL),
  title         TEXT NOT NULL,
  subtitle      TEXT NOT NULL DEFAULT '',
  tags          TEXT NOT NULL DEFAULT '[]',
  cover_rel     TEXT NOT NULL DEFAULT '',  -- 相对 rel_path 的封面文件；归档时为条目名
  has_chapters  INTEGER NOT NULL DEFAULT 0,
  page_count    INTEGER,                   -- 无章节时有效；归档可能为 NULL（懒计算）
  size_bytes    INTEGER NOT NULL DEFAULT 0,
  mtime          INTEGER NOT NULL,
  fingerprint   TEXT,                      -- 目录 mtime+条目数 / 归档 size+mtime
  source_key    TEXT,                      -- 由 Web 下载产生时关联源
  comic_id      TEXT,
  scanned_at    INTEGER NOT NULL,
  missing       INTEGER NOT NULL DEFAULT 0,
  UNIQUE (root_id, rel_path)
);
CREATE INDEX idx_local_root     ON local_comics(root_id, title);
CREATE INDEX idx_local_source   ON local_comics(source_key, comic_id);
CREATE INDEX idx_local_mtime    ON local_comics(mtime DESC);

-- 本地章节（带章节型 / 归档内章节）
CREATE TABLE local_chapters (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  local_comic_id INTEGER NOT NULL REFERENCES local_comics(id) ON DELETE CASCADE,
  chapter_key    TEXT NOT NULL,            -- 目录名（=清洗后的章节 ID）或归档内目录前缀
  title          TEXT NOT NULL,            -- 默认等于 chapter_key；metadata.json 可覆盖
  rel_path       TEXT NOT NULL,            -- 相对漫画目录；无章节漫画为 ''
  sort_index     INTEGER NOT NULL,
  page_count     INTEGER,
  mtime          INTEGER,
  UNIQUE (local_comic_id, chapter_key)
);
CREATE INDEX idx_local_chapters ON local_chapters(local_comic_id, sort_index);

-- 阅读进度 / 历史（每本漫画一行）
CREATE TABLE reading_progress (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  source_key    TEXT NOT NULL,
  comic_id      TEXT NOT NULL,
  title         TEXT NOT NULL,
  subtitle      TEXT NOT NULL DEFAULT '',
  cover         TEXT NOT NULL DEFAULT '',
  chapter_id    TEXT,
  chapter_index INTEGER,
  page          INTEGER NOT NULL DEFAULT 1,
  total_pages   INTEGER,
  read_chapters TEXT NOT NULL DEFAULT '[]',  -- JSON string[]（并集）
  updated_at    INTEGER NOT NULL,
  UNIQUE (source_key, comic_id)
);
CREATE INDEX idx_progress_updated ON reading_progress(updated_at DESC);

-- 下载任务
CREATE TABLE download_tasks (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  source_key     TEXT NOT NULL,
  comic_id       TEXT NOT NULL,
  comic_title    TEXT NOT NULL,
  cover_url      TEXT,
  root_id        TEXT NOT NULL REFERENCES library_roots(id),
  target_rel_path TEXT,                     -- 漫画目录相对 root（完成后写入）
  status         TEXT NOT NULL CHECK (status IN ('queued','running','paused','error','done','canceled')),
  priority       INTEGER NOT NULL DEFAULT 0,
  chapters_total INTEGER NOT NULL DEFAULT 0,
  chapters_done  INTEGER NOT NULL DEFAULT 0,
  pages_total    INTEGER NOT NULL DEFAULT 0,
  pages_done     INTEGER NOT NULL DEFAULT 0,
  error          TEXT,
  created_at     INTEGER NOT NULL,
  started_at     INTEGER,
  finished_at    INTEGER,
  updated_at     INTEGER NOT NULL
);
CREATE INDEX idx_tasks_queue ON download_tasks(status, priority DESC, created_at);
CREATE INDEX idx_tasks_comic ON download_tasks(source_key, comic_id);

-- 下载章节（任务内逐章状态，用于重试/恢复）
CREATE TABLE download_chapters (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id       INTEGER NOT NULL REFERENCES download_tasks(id) ON DELETE CASCADE,
  chapter_id    TEXT NOT NULL,
  chapter_title TEXT NOT NULL,
  sort_index    INTEGER NOT NULL,
  status        TEXT NOT NULL CHECK (status IN ('pending','running','done','error','skipped')),
  pages_total   INTEGER,
  pages_done    INTEGER NOT NULL DEFAULT 0,
  error         TEXT,
  updated_at    INTEGER NOT NULL,
  UNIQUE (task_id, chapter_id)
);

-- 已导入的源（脚本文件在 DATA_DIR/sources/<key>.js）
CREATE TABLE sources (
  key         TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  version     TEXT NOT NULL,
  url         TEXT NOT NULL DEFAULT '',
  file_name   TEXT NOT NULL,
  enabled     INTEGER NOT NULL DEFAULT 1,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  imported_at INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  last_error  TEXT
);
```

### 设计说明

| 表 | 关键点 |
|---|---|
| `sessions` | 只存 `sha256(token)`；`expires_at` 索引用于清理与校验；`last_used_at` 用于滑动续期（剩余 < 7 天时写回）。 |
| `settings` | 一行一个 JSON 对象，避免频繁迁移；读取时与默认值深合并；未知键保留，便于版本回退。 |
| `library_items` | `UNIQUE(source_key, comic_id)` 保证幂等；`cover` 存 API 返回的代理路径，避免前端重复签名。 |
| `local_comics` | `rel_path` 为稳定键；`fingerprint` 用于增量扫描跳过；`missing=1` 表示文件已消失但保留进度/书架引用，UI 显示“文件缺失”。 |
| `local_chapters` | `chapter_key` 与磁盘目录名一致（Venera 规则）；`title` 默认同 key，避免显示错乱；`sort_index` 由扫描器计算（自然排序）。 |
| `reading_progress` | 与 `library_items` 解耦：未加入书架也可以有历史；`read_chapters` 用 JSON 并集，量级（数千章）可接受。 |
| `download_tasks` | 任务不删除已完成行（保留 30 天，定时清理）；`target_rel_path` 记录最终目录，便于“删除文件”。 |
| `sources` | 脚本正文不入库（文件系统），DB 只存元数据；`last_error` 记录加载失败原因。 |

### 不建表的东西

- 源脚本的源数据 / Cookie：由 `venera-runtime` 的库管理（避免双写）。
- 图片缓存索引：文件系统 + 内存 LRU（`cache/thumbs/<sha1>.webp`），不落 DB。
- 扫描任务：内存态，进程重启后重新扫描。

---

## 3. 常用查询（实现参考）

```sql
-- 书架：按分类 + 进度
SELECT li.*, rp.chapter_id, rp.page, rp.total_pages
FROM library_items li
LEFT JOIN reading_progress rp
  ON rp.source_key = li.source_key AND rp.comic_id = li.comic_id
WHERE (?1 IS NULL OR li.category_id = ?1)
  AND (?2 IS NULL OR li.tags LIKE '%' || ?2 || '%')
ORDER BY li.sort_order, li.id
LIMIT ?3 OFFSET ?4;

-- 最近阅读
SELECT * FROM reading_progress ORDER BY updated_at DESC LIMIT 30;

-- 某源漫画已下载章节（本地索引）
SELECT lc.chapter_key, lc.page_count
FROM local_comics c JOIN local_chapters lc ON lc.local_comic_id = c.id
WHERE c.source_key = ?1 AND c.comic_id = ?2;

-- 任务恢复：重启后把 running 置回 queued
UPDATE download_tasks SET status='queued', updated_at=?1 WHERE status='running';
```

---

## 4. 增量扫描算法

1. 读取 root 下所有顶层条目（`fs.readdir(dir, {withFileTypes:true})`）。
2. 对每个条目计算指纹：
   - 目录：`mtimeMs` + 顶层条目数 + 是否含子目录；
   - 归档：`size` + `mtimeMs`。
3. 与 `local_comics.fingerprint` 比较，未变化则跳过（仅更新 `scanned_at`）。
4. 变化项：重建 `local_comics` 行与 `local_chapters` 行（事务内 `DELETE`+`INSERT` 或 upsert）。
5. 本轮未出现的旧行：`missing=1`（不立即删除，保留进度）；连续 3 次完整扫描仍缺失才可清理（手动“清理失效项”）。
6. 全量扫描（`full=1`）：忽略指纹，重建全部行。

性能目标：200 本、每本 ≤ 100 章的目录，冷扫描 < 5 s；7z 页数惰性计算。

---

## 5. 迁移与版本

- 目录：`apps/server/src/db/migrations/`
- 文件：`001_init.sql`、`002_xxx.sql`…；启动时读取 `user_version`，顺序执行未应用的迁移。
- 每个迁移在事务中执行；失败回滚并拒绝启动（避免半迁移）。
- 迁移只允许增量（`ALTER TABLE ADD COLUMN` / 建表 / 建索引）；破坏性变更走“新表 + 复制 + 重命名”。
- 备份建议：升级前 `sqlite3 web.db ".backup web.db.bak"`。

---

## 6. 容量估算

| 数据 | 规模假设 | 占用 |
|---|---|---|
| 200 本 × 平均 50 章 | `local_chapters` 1 万行 | < 2 MB |
| 阅读进度 200 行 | 含 JSON | < 1 MB |
| 下载任务 500 行 + 章节 2 万行 | | < 10 MB |
| 会话（≤ 10） | | 可忽略 |

- 业务库预计 < 50 MB（不含缓存与图片）。
- 图片缓存独立目录，由 `IMAGE_CACHE_MB` 控制上限。

---

## 7. 与 Venera `local.db` 的关系

- **日常不读取**：扫描器以文件系统为准，`local.db` 缺失/损坏不影响运行。
- 可选（默认关闭，Q1 决定）：只读补全标题/标签/章节名；或在用户明确要求“写入模式”时，按 Venera 表结构追加 `comics` 行（`comic_type=0`），并承担双向同步风险。
- 迁移工具（一次性，只读）：
  - `comic_source/*.js` → 导入源；
  - `comic_source/*.data` → 写入运行时库 `venera_source_data`；
  - `cookie.db` → 写入运行时库 `venera_runtime_cookiejar`；
  - `local_path` → 作为默认下载根目录建议值；
  - `appdata.json` → 可选映射阅读偏好（默认不导入）。

---

## 8. 备份与恢复

```bash
# 在线备份（推荐，WAL 安全）
sqlite3 /data/web.db ".backup '/backup/web-$(date +%F).db'"

# 停服冷备
docker compose stop reader
tar czf backup.tgz -C /data web.db venera-runtime sources secret.key
docker compose start reader
```

- `secret.key` 丢失会导致已签发的封面 URL 失效（重新签发即可），但**不影响数据**。
- 恢复时保持 `DATA_DIR` 路径一致；`library_roots.path` 变化需通过设置页修改并重扫。
