# Venera Web · 后端 API 草案（v0.1）

- 适用于 [PLAN.md](PLAN.md) 的方案 A。
- 后端始终挂载在**根路径**：`/api/*`、`/assets/*`、`/manifest.webmanifest`、`/sw.js`。Nginx 负责剥离 `/reader/`。
- 所有响应 `Content-Type: application/json; charset=utf-8`，媒体接口除外。
- 所有时间为 Unix 毫秒（`number`）。

---

## 1. 通用约定

### 1.1 认证

| 项 | 说明 |
|---|---|
| Cookie | `vw_session=<32B 随机 token>`；`HttpOnly; SameSite=Lax; Path=<PUBLIC_BASE_PATH 去尾斜杠，默认 /reader>; Max-Age=2592000`；HTTPS 时 `Secure` |
| 服务端存储 | `sessions.token_hash = sha256(token)`，滑动续期（剩余 < 7 天时刷新） |
| 需要认证 | 除 `POST /api/auth/login`、`GET /healthz` 外的所有 `/api/*` 与 HTML 页面 |
| API 未认证 | `401 { "error": { "code": "UNAUTHORIZED", "message": "Login required" } }` |
| 页面未认证 | `302 Location: <PUBLIC_BASE_PATH>login?next=<相对路径>` |
| CSRF | 写请求（POST/PUT/PATCH/DELETE）校验 `Origin`/`Referer` 与 `Host` 同源，否则 `403 CSRF` |

### 1.2 错误格式

```json
{ "error": { "code": "SOURCE_ERROR", "message": "源返回了非 JSON 数据", "details": {} } }
```

| code | HTTP | 场景 |
|---|---|---|
| `UNAUTHORIZED` | 401 | 未登录/会话过期 |
| `INVALID_CREDENTIALS` | 401 | 密码错误（不区分用户不存在） |
| `RATE_LIMITED` | 429 | 登录失败过多；带 `Retry-After` |
| `CSRF` | 403 | Origin 校验失败 |
| `NOT_FOUND` | 404 | 资源不存在 |
| `VALIDATION` | 400 | 参数校验失败（`details.issues`） |
| `SOURCE_NOT_FOUND` | 404 | 源未导入/未启用 |
| `SOURCE_ERROR` | 502 | 源脚本抛错/返回非法数据（`details.phase`） |
| `SOURCE_NOT_LOGGED_IN` | 409 | 源需要登录 |
| `SOURCE_UNSUPPORTED` | 501 | 源未实现该能力 |
| `UNSUPPORTED_ARCHIVE` | 415 | `.rar/.cbt/.pdf` |
| `PATH_OUTSIDE_ROOT` | 400 | 路径穿越/越界 |
| `ARCHIVE_BROKEN` | 422 | 归档损坏/超限 |
| `DOWNLOAD_CONFLICT` | 409 | 同一漫画已有活动任务 |
| `CONFLICT` | 409 | 其他并发冲突 |
| `INTERNAL` | 500 | 未分类错误（不返回堆栈） |

### 1.3 分页与列表

- 请求：`?page=1&pageSize=40`（默认 40，最大 100）。
- 响应：`{ "items": [...], "page": 1, "pageSize": 40, "total": 123 }`。
- 源结果不强行分页：`{ "comics": [...], "maxPage": 12, "next": null }`，与 Venera 语义一致。

### 1.4 URL 与媒体地址

- 响应中所有媒体地址都是**根相对路径**（以 `/api/` 开头）。前端必须拼上 `import.meta.env.BASE_URL` 后再使用，例如 `mediaUrl(p) = BASE + p.replace(/^\//, "")`。
- 需要鉴权的媒体也走 Cookie，`<img>` 同源请求会自动携带。

### 1.5 内部标识

| 概念 | 规则 |
|---|---|
| `sourceKey` | `^[A-Za-z0-9_]+$`，`local` 为保留字（本地漫画） |
| 源内 `comicId` / `chapterId` | 任意字符串，只出现在 query/body，**不拼进路径** |
| 本地漫画 ID | 整数（`local_comics.id`） |
| 书架条目 ID | 整数（`library_items.id`） |

---

## 2. 认证

### `POST /api/auth/login`

```json
{ "password": "…", "remember": true }
```

- `200`：`{ "ok": true, "expiresAt": 1767225600000 }` + `Set-Cookie`。
- `401 INVALID_CREDENTIALS`；`429 RATE_LIMITED`（`Retry-After: 900`）。
- 失败固定延迟 300 ms；成功清空该 IP 失败计数。

### `POST /api/auth/logout`
- `204`，删除当前会话并清 Cookie。

### `POST /api/auth/logout-all`
- `204`，删除所有会话（设置页“退出所有设备”）。

### `GET /api/auth/session`
- `200`：`{ "authenticated": true, "expiresAt": … }` 或 `{ "authenticated": false }`。

### `POST /api/auth/change-password`（可选，见 Q4）
- 密码来自环境变量，**默认不支持在线改密**；如需支持，只能改 `DATA_DIR/auth.json` 并以环境变量为初始值。默认不实现。

---

## 3. 系统与设置

### `GET /api/system/info`
```json
{
  "version": "0.1.0",
  "node": "22.14.0",
  "startedAt": 1767225600000,
  "basePath": "/reader/",
  "dataDir": "/data",
  "runtime": { "sourcesLoaded": 3, "sourcesFailed": 0 },
  "roots": [
    { "id": "venera", "label": "Venera 下载", "path": "/library", "writable": true,
      "enabled": true, "comicCount": 182, "lastScanAt": 1767225600000 }
  ],
  "cache": { "thumbsBytes": 123, "imagesBytes": 456, "archivesBytes": 0 },
  "disk": { "free": 123456789, "total": 987654321 }
}
```

### `GET /api/settings`
```json
{
  "reader": {
    "mode": "galleryRightToLeft",
    "tapToTurnPages": true,
    "reverseTapZones": false,
    "pageAnimation": true,
    "preloadCount": 4,
    "screenPicsLandscape": 1,
    "screenPicsPortrait": 1,
    "singleFirstPage": false,
    "splitWideImages": "auto",
    "splitThreshold": 1.2,
    "dimLevel": 0,
    "nightMode": false,
    "continuousAcrossChapters": false,
    "showPageNumber": true
  },
  "appearance": { "theme": "system", "accent": "violet" },
  "library": { "sort": "added_desc", "view": "grid" },
  "downloads": { "concurrency": 4, "autoStart": true },
  "basePath": "/reader/"
}
```

### `PATCH /api/settings`
- 局部合并（未出现的键保持不变），`200` 返回完整设置。
- 校验失败 `400 VALIDATION`。

### `POST /api/system/cache/clear`
```json
{ "scope": "all" }  // thumbs | images | archives | all
```
- `200 { "freedBytes": 123 }`。

### `GET /api/system/logs?source=<key>&limit=200`
- 返回内存环形缓冲：`{ "lines": [{ "time": 0, "level": "info", "source": "x", "message": "…" }] }`。

### `GET /healthz`（无认证）
- `200 { "ok": true, "uptime": 123 }`；DB 不可写时 `503`。

---

## 4. 源管理

### `GET /api/sources`
```json
{
  "sources": [
    {
      "key": "copymanga", "name": "拷贝漫画", "version": "1.2.3", "url": "https://…",
      "enabled": true, "isLogged": true, "lastError": null,
      "capabilities": { "search": true, "explore": true, "account": true,
                        "cookiesLogin": false, "archive": false }
    }
  ]
}
```

### `POST /api/sources/import`
- `multipart/form-data`：`file`（`.js`，≤ 5 MB）或 `application/json`：`{ "code": "…", "fileName": "x.js" }`。
- 行为：校验 → 写 `DATA_DIR/sources/<key>.js` → 注册 → `200 { "source": { … } }`。
- 已存在同 key：默认 `409 CONFLICT`；`?overwrite=1` 覆盖（旧文件留存为 `.bak`）。

### `POST /api/sources/import-from-dir`
```json
{ "path": "/venera-appdata/comic_source" }
```
- 批量导入目录下 `*.js`（可配合 `VENERA_APPDATA_DIR` 默认值）。
- `200 { "imported": ["a","b"], "failed": [{ "file": "c.js", "error": "…" }] }`。
- 路径必须在允许目录内（`IMPORT_DIRS` 白名单），否则 `400 PATH_OUTSIDE_ROOT`。

### `GET /api/sources/:key`
```json
{
  "key": "copymanga", "name": "拷贝漫画", "version": "1.2.3",
  "capabilities": { "search": true, "explore": true, "account": true,
                    "cookiesLogin": true, "settings": true },
  "isLogged": true,
  "account": {
    "registerWebsite": "https://…",
    "cookieFields": ["Cookie"],
    "hasWebviewLogin": false
  },
  "explorePages": [{ "index": 0, "title": "推荐", "type": "multiPageComicList" }],
  "searchOptions": [
    { "label": "排序", "type": "select", "options": ["最新-updated", "人气-popular"], "default": "updated" }
  ],
  "settingsSchema": { "domain": { "type": "select", "title": "域名", "options": [] } }
}
```

### `PATCH /api/sources/:key`
```json
{ "enabled": false }
```

### `DELETE /api/sources/:key`
- 删除脚本与元数据；运行时 DB 中的源数据保留（可 `?purge=1` 一并删除）。

### `POST /api/sources/:key/reload`
- 重载脚本（用于本地修改后），`200` 或 `502 SOURCE_ERROR`。

### 账户

#### `POST /api/sources/:key/account/login`
```json
{ "account": "user", "password": "pass" }
```
- `200 { "ok": true }`；源抛错 → `502 SOURCE_ERROR`；源无密码登录 → `501 SOURCE_UNSUPPORTED`。

#### `POST /api/sources/:key/account/cookies`
```json
{ "values": ["cookie-string"] }
```
- 走源 `account.loginWithCookies.validate`；`200 { "ok": true }` 或 `400 { "ok": false }`。

#### `POST /api/sources/:key/account/logout`
- `204`。

> `loginWithWebview` 不在 v1（见 Q5）；返回 `501 SOURCE_UNSUPPORTED`。

---

## 5. 源内容

### `GET /api/sources/:key/explore`
- 返回 `{ "pages": [{ "index": 0, "title": "推荐", "type": "singlePageWithMultiPart" }] }`。

### `GET /api/sources/:key/explore/:index?page=1&next=`
两种归一化结果：

```json
{ "kind": "parts", "parts": [ { "title": "本周热门", "comics": [Comic…] } ] }
```
```json
{ "kind": "comics", "comics": [Comic…], "maxPage": 10, "next": null }
```

`Comic`：
```json
{ "sourceKey": "copymanga", "id": "abc", "title": "…", "subtitle": "…",
  "cover": "/api/media/image?u=…&s=copymanga&k=…",
  "tags": ["…"], "maxPage": 1 }
```

### `GET /api/sources/:key/search?q=&page=1&option=sort:updated&option=…`
- `option` 可重复；也接受 `options=a,b`。
- `200 { "comics": [Comic…], "maxPage": 12, "next": null }`。

### `GET /api/sources/:key/comic?comicId=`
```json
{
  "comic": {
    "sourceKey": "copymanga", "id": "abc", "title": "…", "subtitle": "…",
    "cover": "/api/media/image?…", "description": "…",
    "tags": { "作者": ["…"], "标签": ["…"] },
    "uploader": "…", "updateTime": "2026-11-01", "url": "https://…"
  },
  "chapters": [
    { "id": "ch1", "title": "第1话", "index": 0, "group": null,
      "downloaded": true, "localChapterId": 12 }
  ],
  "inLibrary": true,
  "libraryItemId": 7,
  "progress": { "chapterId": "ch2", "page": 5, "totalPages": 30, "updatedAt": 0 }
}
```

### `GET /api/sources/:key/comic/pages?comicId=&chapterId=`
```json
{
  "chapterId": "ch2",
  "count": 30,
  "pages": [
    { "index": 0, "src": "/api/media/page?sourceKey=copymanga&comicId=abc&chapterId=ch2&index=0" }
  ]
}
```
- 服务端缓存该章图片 URL 列表 10 分钟（内存 LRU，按 `sourceKey|comicId|chapterId`）。
- 若该章已下载到本地且本地索引有效，`src` 返回本地媒体地址（优先本地，避免重复下载）。

### `GET /api/sources/:key/comic/thumbnails?comicId=&next=`
- 详情页多图缩略（可选，源实现 `loadThumbnails` 时）：`{ "thumbnails": ["/api/media/image?…"], "next": null }`。

---

## 6. 媒体

### `GET /api/media/page?sourceKey=&comicId=&chapterId=&index=`
- 返回图片字节；`Content-Type` 按魔数探测；`Cache-Control: private, max-age=86400`。
- 取图链：`comic.onImageLoad(url, comicId, chapterId)` → 合并默认 UA → `Network` 请求 → `onResponse` → `modifyImage` → 磁盘缓存。
- 失败：`502 SOURCE_ERROR`；缓存命中时 `ETag`/`304`。

### `GET /api/media/image?u=<base64url(url)>&s=<sourceKey>&k=<hmac>&w=480`
- 缩略图/封面代理；`u` 为原始 URL，`k = HMAC-SHA256(secret, s + "\n" + u)`，有效期 24 h。
- SSRF 防护：仅 http/https；解析后拒绝私网/回环/链路本地（除非 `ALLOW_PRIVATE_FETCH=1`）。
- `w` 可选（默认 480，最大 1280）；输出 WebP。
- 该 URL 由 API 生成（客户端不应自行拼接任意 URL）。

### `GET /api/media/local/:id/cover`
- 本地漫画封面；`?v=<mtime>` 用于缓存失效。

### `GET /api/media/local/:id/page?chapter=<chapterKey>&index=0`
- 本地页（目录文件或归档条目）；支持 `Range`（归档条目除外）。
- `chapter` 省略时用于无章节漫画。
- `404 NOT_FOUND`（索引失效）；`415 UNSUPPORTED_ARCHIVE`。

---

## 7. 本地漫画

### `GET /api/local/roots`
```json
{ "roots": [ { "id": "venera", "label": "Venera 下载", "path": "/library",
               "writable": true, "enabled": true, "comicCount": 182 } ] }
```

### `POST /api/local/roots` / `PATCH /api/local/roots/:id` / `DELETE /api/local/roots/:id`
```json
{ "id": "extra", "label": "旧硬盘", "path": "/mnt/old", "writable": false }
```
- 添加时校验目录存在、可读、且不在禁止目录（`/`, `/etc`, `/proc`, 数据目录除外）。
- 删除只移除索引，不动文件。

### `POST /api/local/scan`
```json
{ "rootId": "venera", "full": false }
```
- `202 { "jobId": "…" }`；进度通过 SSE `scan.progress` 推送（也可轮询）。

### `GET /api/local/scan/:jobId`
```json
{ "status": "running|done|error", "scanned": 10, "total": 182,
  "added": 2, "updated": 1, "removed": 0,
  "errors": [ { "path": "broken.cbz", "error": "ARCHIVE_BROKEN" } ] }
```

### `GET /api/local/comics?sort=title&q=&rootId=&page=1`
```json
{ "items": [LocalComic…], "page": 1, "pageSize": 40, "total": 182 }
```
`LocalComic`：
```json
{ "id": 12, "title": "…", "subtitle": "…", "tags": ["…"],
  "cover": "/api/media/local/12/cover?v=0",
  "hasChapters": true, "chapterCount": 12, "pageCount": null,
  "kind": "dir", "sizeBytes": 123, "mtime": 0,
  "sourceKey": "copymanga", "comicId": "abc",
  "progress": { "chapterId": "ch1", "page": 3, "totalPages": 20 } }
```
排序：`title`（默认）、`time_desc`、`time_asc`、`size_desc`。

### `GET /api/local/comics/:id`
- 同 `LocalComic` + `chapters: [{ "id": "ch1", "title": "第1话", "index": 0, "pageCount": 20 }]`。

### `GET /api/local/comics/:id/pages?chapter=ch1`
```json
{ "chapterId": "ch1", "count": 20,
  "pages": [{ "index": 0, "src": "/api/media/local/12/page?chapter=ch1&index=0" }] }
```

### `POST /api/local/comics/:id/refresh`
- 重新扫描单本（文件变化后），`200` 更新后的 `LocalComic`。

### `DELETE /api/local/comics/:id`
- 仅从索引移除；`?deleteFiles=1` 时删除目录（需二次确认头 `X-Confirm-Delete: <title>`），默认禁止。

---

## 8. 书架

### `GET /api/library?categoryId=&tag=&q=&sort=added_desc&page=1`
```json
{
  "items": [
    { "id": 7, "sourceKey": "copymanga", "comicId": "abc", "title": "…",
      "subtitle": "…", "cover": "/api/media/image?…", "tags": ["…"],
      "categoryId": 2, "sortOrder": 0, "addedAt": 0, "lastReadAt": 0,
      "progress": { "chapterId": "ch2", "page": 5, "totalPages": 30 } }
  ],
  "page": 1, "pageSize": 40, "total": 1
}
```
- `sort`：`added_desc`、`added_asc`、`title`、`last_read`、`manual`（`sortOrder`）。

### `POST /api/library`
```json
{ "sourceKey": "copymanga", "comicId": "abc", "categoryId": 2, "tags": ["…"] }
```
- 已存在则 `200` 返回现有条目（幂等）；服务端可补全标题/封面（调用源详情，失败则用客户端传入快照）。
- `sourceKey=local` 时 `comicId` 为本地漫画 ID 字符串。

### `PATCH /api/library/:id`
```json
{ "categoryId": 3, "tags": ["…"], "sortOrder": 10, "title": "…" }
```
- `categoryId: null` 表示移出分类。

### `DELETE /api/library/:id`
- `204`；不删除下载文件。

### `POST /api/library/reorder`
```json
{ "categoryId": 2, "ids": [7, 3, 9] }
```

### 分类

- `GET /api/categories` → `{ "categories": [{ "id": 1, "name": "在看", "sortOrder": 0, "count": 12 }] }`
- `POST /api/categories` `{ "name": "…" }` → `201`
- `PATCH /api/categories/:id` `{ "name": "…", "sortOrder": 1 }`
- `DELETE /api/categories/:id?mode=detach|withItems`（默认 `detach`：条目变为未分类）

---

## 9. 进度与历史

### `GET /api/progress?sourceKey=&comicId=`
```json
{ "progress": { "chapterId": "ch2", "chapterIndex": 1, "page": 5,
                "totalPages": 30, "readChapters": ["ch1"],
                "updatedAt": 0 } }
```
- 不存在时 `{ "progress": null }`。

### `PUT /api/progress`
```json
{ "sourceKey": "copymanga", "comicId": "abc",
  "title": "…", "subtitle": "…", "cover": "/api/media/image?…",
  "chapterId": "ch2", "chapterIndex": 1, "page": 5, "totalPages": 30,
  "markChapterRead": true }
```
- 幂等 upsert；`200` 返回服务端最终值 + `updatedAt`。
- `page` 从 1 开始；`readChapters` 由服务端并集维护（不因回退而丢失）。

### `GET /api/history?limit=30&cursor=`
```json
{ "items": [ { "sourceKey": "…", "comicId": "…", "title": "…", "cover": "…",
               "chapterId": "…", "page": 5, "totalPages": 30, "updatedAt": 0 } ],
  "nextCursor": null }
```

### `DELETE /api/history?sourceKey=&comicId=`
### `DELETE /api/history/all`
- `204`。

---

## 10. 下载

### `GET /api/downloads`
```json
{ "tasks": [
  { "id": 3, "sourceKey": "copymanga", "comicId": "abc", "title": "…",
    "cover": "/api/media/image?…", "status": "running",
    "chaptersTotal": 12, "chaptersDone": 4,
    "pagesTotal": 240, "pagesDone": 81,
    "speedBytesPerSec": 123456, "error": null,
    "createdAt": 0, "updatedAt": 0, "finishedAt": null,
    "targetPath": "漫画名/第1话" }
] }
```

### `POST /api/downloads`
```json
{ "sourceKey": "copymanga", "comicId": "abc",
  "chapters": ["ch1", "ch2"],      // 省略 = 全部
  "rootId": "venera" }             // 省略 = 默认写根
```
- `201 { "task": { … } }`。
- 同一 `(sourceKey,comicId)` 已有 `queued|running|paused` → `409 DOWNLOAD_CONFLICT`（`details.taskId`）。

### `GET /api/downloads/:id`
- 任务详情 + `chapters: [{ "id", "title", "status", "pagesTotal", "pagesDone", "error" }]`。

### `POST /api/downloads/:id/pause|resume|retry|cancel`
- `200 { "task": … }`；`cancel` 保留已完成的章节文件。

### `DELETE /api/downloads/:id?deleteFiles=1`
- 删除任务记录；`deleteFiles=1` 时删除该任务目标目录（需 `X-Confirm-Delete`）。

### `POST /api/downloads/:id/move-to-front`
- `200`，调整队列顺序。

---

## 11. 事件（SSE）

### `GET /api/events`
- `Content-Type: text/event-stream`；浏览器 `EventSource` 自动带 Cookie。
- 心跳：每 20 s 发送注释行 `: ping`。
- 断线重连：`retry: 3000`；`Last-Event-ID` 仅用于下载进度的增量（服务端保留最近 100 条）。

| event | data |
|---|---|
| `hello` | `{ "serverTime": 0, "version": "0.1.0" }` |
| `download.updated` | `{ "taskId": 3, "status": "running", "chaptersDone": 4, "chaptersTotal": 12, "pagesDone": 81, "pagesTotal": 240, "speed": 123456 }` |
| `download.chapter` | `{ "taskId": 3, "chapterId": "ch2", "status": "done" }` |
| `download.finished` | `{ "taskId": 3, "status": "done" }` |
| `scan.progress` | `{ "jobId": "…", "scanned": 42, "total": 182 }` |
| `source.ui` | `{ "requestId": "uuid", "kind": "message\|dialog\|input\|select\|loading\|url", "payload": { … } }` |
| `source.ui.done` | `{ "requestId": "uuid" }`（取消/超时也发） |
| `library.changed` | `{ "reason": "progress\|add\|remove" }` |
| `ping` | `{}` |

### 源 UI 应答

#### `POST /api/source-ui/:requestId`
```json
{ "value": "输入的文本" }
```
或
```json
{ "action": 0 }
```
或
```json
{ "canceled": true }
```
- `204`；请求不存在/已超时 → `404`。
- 服务端对未应答的请求 5 分钟超时，源继续执行（`showInputDialog` 返回 `null`）。

`source.ui` 的 `payload`：

| kind | payload |
|---|---|
| `message` | `{ "text": "…" }` |
| `dialog` | `{ "title": "…", "content": "…", "actions": [{ "text": "…", "style": "text" }] }` |
| `input` | `{ "title": "…", "image": "/api/media/…" \| null }`（验证错误通过再次 `source.ui` 发送 `error` 字段） |
| `select` | `{ "title": "…", "options": ["…"], "initialIndex": 0 }` |
| `loading` | `{ "id": 1, "cancelable": true }` |
| `url` | `{ "url": "https://…" }`（前端提示“源请求打开链接”，不自动跳转） |

---

## 12. 兼容与变更策略

- API 前缀 `/api`，v1 内保持向后兼容；破坏性变更提升 `/api/v2`。
- 媒体 URL 的 HMAC 密钥存 `DATA_DIR/secret.key`（首次启动生成，权限 600）；轮换会使旧封面链接失效，可接受。
- 所有列表接口对源异常做“降级返回 + `warnings`”而不是 500（除非用户显式操作单个资源）。


---

## 13. 实现说明（与草案的差异）

本仓库实现与上文一致，差异点如下：

1. **Cookie Path 默认 `/`**（`COOKIE_PATH` 可改）。Nginx 剥离前缀与直连两种部署下都能正常携带；草案中的 `/reader` 会导致直连 `/api` 时不带 Cookie。
2. **API 双前缀**：同时挂载 `/api/*` 与 `${PUBLIC_BASE_PATH}api/*`（默认 `/reader/api/*`），前端统一用后者。
3. **新增端点**：
   - `GET /api/sources/catalog`：拉取 venera-configs 索引（含已安装标记）
   - `POST /api/sources/catalog/install` `{fileName, overwrite}`：从在线目录安装源
   - `GET /api/system/config`：运行期配置摘要
   - `GET /api/system/sources-status`：运行时已注册/加载失败的源
   - `GET /api/auth/csrf-check`
4. **`GET /api/sources/:key/comic/pages`** 额外返回 `source: 'local' | 'remote'`；若该章已下载，直接返回本地页地址（`/api/media/local/...`）。
5. **`GET /api/settings`** 不含 `reader.dimLevel`（调光不做），新增 `reader.keepScreenAwake`。
6. **`GET /api/system/info`** 额外返回 `webDir`、`disk`、`library` 计数。
7. **下载**：单任务内图片并发来自环境变量 `DOWNLOAD_CONCURRENCY`（设置页的 `downloads.concurrency` 仅作展示，不改变运行期并发）。
8. **删除文件**：`DELETE /api/local/comics/:id?deleteFiles=1` 与 `DELETE /api/downloads/:id?deleteFiles=1` 需要 `X-Confirm-Delete` 头等于目标标题；Web UI 默认只删记录。
9. **源 UI**：`showSelectDialog` 同时接受 `{action:index}` 与 `{value:index}`。
