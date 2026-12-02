# Venera Web 实施计划（v0.1 草案 · 待确认）

- 日期：2026-12-03
- 状态：**已实现并验收**（见 [验收记录](ACCEPTANCE.md)、[Windows 部署](WINDOWS.md)）。本文件保留为设计与决策记录。
- 参考源码：本机 `venera/`（Venera 1.6.3，commit a0eba91）。本文所有“原版行为”结论均来自该源码，已逐条核对。
- 相关文档：[API 草案](API.md) · [数据库设计](DATABASE.md) · [部署配置](DEPLOY.md) · [待确认问题](QUESTIONS.md)

---

## 1. 结论摘要（TL;DR）

1. **技术栈**：Node.js 22 LTS + TypeScript + Fastify 5 + better-sqlite3；前端 React 19 + Vite 7 + React Router 7 + TanStack Query + Tailwind CSS 4 + vite-plugin-pwa。单个 Node 进程同时提供 API、SPA 静态文件、PWA manifest/SW；Nginx 负责 TLS 与 `/reader/` 前缀剥离。
2. **源脚本执行**：依赖社区项目 `venera-runtime@0.1.2`（与 Venera 1.6.3 对齐），由我们实现图片链、UI 桥、账户与下载；不自行重写整套 JS API。该库为 **GPL-3.0-only**，因此本项目整体按 GPL-3.0 发布（见问题 Q4）。
3. **本地漫画**：自建 SQLite 索引，直接扫描文件系统，**不读取、不写入 Venera 的 `local.db`**（可选的只读补全另议）。支持“无章节型 / 带章节型”目录与 `.cbz/.cb7/.zip/.7z`；`.rar/.cbt/.pdf` 明确拒绝并给出提示。
4. **下载写入**：严格复刻 Venera 的落盘规则（`cover.<ext>`、`<n>.<ext>`、章节目录=`清洗后的章节 ID`、漫画目录=`清洗后的标题`+80 字符截断+`(n)` 去重），使文件可被手机端 Venera 识别（识别等级见 §5.10）。
5. **阅读器**：复刻 Venera 6 种阅读模式；**双页拆分、跨章连读**为新增功能，已按默认交互实现（自动拆分阈值 1.2、连续模式自动续章）；**调光按需求不做**。
6. **规模预估**：15–21 人日（单人、含自测与文档）；其中 P0（运行时可行性验证）是第一个硬门槛。

---

## 2. 目标与边界

### 2.1 必须交付（对应任务书）

| # | 能力 | 本方案落点 |
|---|---|---|
| 1 | 单用户登录/登出，Session 持久化 | Cookie Session + SQLite `sessions`，见 §5.4 |
| 2 | 书架：添加/移除/分类/标签/排序 | `library_items` + `categories`，页面 `/library` |
| 3 | 在线源：导入/列出/浏览/搜索 | `venera-runtime` + 源管理页 + Explore/Search |
| 4 | 漫画详情：封面/简介/章节 | `/comic?source=&id=` |
| 5 | 阅读器：翻页/滚动、双页拆分、夜间、跨章连读、进度 | `/reader` |
| 6 | 本地漫画扫描与阅读 | 扫描器 + `/local` + 本地媒体服务 |
| 7 | 下载：队列/进度/重试/写入 Venera 目录 | `DownloadManager`，见 §5.8 |
| 8 | 历史与进度（SQLite） | `reading_progress`，页面 `/history` |
| 9 | 设置：阅读偏好/目录/源入口 | `/settings/*` |
| 10 | PWA 可安装、子路径可用 | manifest + SW + 子路径约定，见 §5.5 |

### 2.2 明确不做（任务书已排除）

- WebDAV / 云同步；AI 画质修复；多用户与账户隔离；OAuth/SSO。
- `.rar`、`.cbt`、`.pdf` 的阅读（检测到即标记“不支持”，不入库为可读漫画）。
- 不修改 Venera 手机端的 `history.db` / 收藏数据；不与手机端做阅读进度互同步。
- 不做源脚本自动更新/远程订阅（可手动导入新版本）。
- 不做源脚本沙箱（信任模型见 §5.1）。

### 2.3 原版有、但任务书未列出的功能

按开发规则，这些**不擅自纳入**，在 [QUESTIONS.md](QUESTIONS.md#c-原版功能取舍矩阵) 中逐项列出并给默认建议（默认：均不做）。

---

## 3. 技术选型与理由

| 层 | 选型 | 理由 / 备选 |
|---|---|---|
| 运行时 | Node.js 22 LTS（Docker `node:22-bookworm-slim`） | `venera-runtime` 支持 `^20.18.1 \|\| ^22 \|\| ^24 \|\| ^26`；22 的 better-sqlite3/sharp 预编译最稳。本机 Node 26 需在 P0 验证原生模块 |
| Web 框架 | Fastify 5 | 内置 JSON schema、路由性能好、`@fastify/static`/`cookie`/`rate-limit`/`multipart` 成熟。备选 Express 5（生态更杂，无收益） |
| 主库 | better-sqlite3（同步） | 与 `venera-runtime` 相同的底层库，减少一套驱动；单进程单写者，同步 API 简化事务。备选 `node:sqlite`（仍实验性，且 runtime 已依赖 better-sqlite3） |
| 源运行时 | `venera-runtime@0.1.2`（精确锁定） | 官方对齐 1.6.3：配置加载/校验、HTML(cheerio)、Network/Cookie、Convert、源数据持久化、图片脚本、归档下载。自研等价实现约 +2–3 周且兼容风险高 |
| 源 UI | 覆盖 `createVeneraRuntime()` 返回的 `UI` 对象，桥到浏览器 | 运行时通过 `new Function(...Object.keys(globals))` 注入 `UI`，可在加载源前替换；P0 必须实测（备选：`setCliIo` 文本桥 / 自定义 adapter） |
| 图片处理 | `sharp`（随 runtime 安装） | 缩略图、宽高探测；`modifyImage` 脚本由 runtime 执行 |
| 压缩包 | zip/cbz：`yauzl`；7z/cb7：系统 `7z`（Debian `p7zip-full`） | 纯 JS 7z 性能/兼容性差；7z 解压到缓存前做 zip-slip 后校验。备选 `7z-wasm`（内存占用高） |
| 前端 | React 19 + TypeScript + Vite 7 | 生态成熟、PWA 插件完善；`BrowserRouter basename={import.meta.env.BASE_URL}` |
| 数据获取 | TanStack Query 5 | 缓存/重试/失效模型适合书架与进度 |
| 样式 | Tailwind CSS 4 + 少量无样式组件（自建） | 不引整套 UI 库，控制包体与外观 |
| PWA | vite-plugin-pwa（Workbox） | 子路径 precache、SW scope、manifest 由构建时 base 决定 |
| 测试 | Vitest + Fastify `inject` + Playwright | 覆盖路径安全、扫描器、认证、阅读器关键流 |
| 部署 | Docker（可选）+ Nginx | 单容器；也提供 systemd 方式 |

> 许可：`venera-runtime` 为 GPL-3.0-only，Venera 本身也是 GPL-3.0。若采用方案 A，本仓库以 GPL-3.0 发布。若必须 MIT/闭源，只能走自研运行时（方案 B），工期与兼容风险显著增加。

---

## 4. 总体架构

```
┌──────────────┐   HTTPS  https://host/reader/…
│ Browser/PWA  │──────────────────────────────┐
└──────────────┘                              │
                                     ┌────────▼─────────┐
                                     │      Nginx       │  TLS、/reader/ → /
                                     └────────┬─────────┘
                                              │ http://reader:3000/
                        ┌─────────────────────▼──────────────────────┐
                        │              Node 进程（单实例）             │
                        │  Fastify                                   │
                        │  ├─ 认证插件（Cookie Session / 限流）        │
                        │  ├─ /api/*   业务 API                      │
                        │  ├─ /assets/* SPA 构建产物（immutable）      │
                        │  ├─ /manifest.webmanifest, /sw.js          │
                        │  ├─ SQLite: DATA_DIR/web.db（自建索引）      │
                        │  ├─ venera-runtime                         │
                        │  │   ├─ 源脚本 / Cookie / 源账号数据         │
                        │  │   └─ HTML、Convert、Network              │
                        │  ├─ 扫描器 ──► 本地漫画根目录（Venera 目录）  │
                        │  ├─ 下载管理器 ──► 同一根目录（原结构落盘）   │
                        │  └─ 媒体缓存（缩略图/远程图/7z 解压）         │
                        └────────────────────────────────────────────┘
```

关键请求流：

- **阅读在线章节**：SPA 请求 `/api/sources/:key/comic/pages` → 服务端调用源 `comic.loadEp` → 缓存图片 URL 列表（TTL 10 min）→ 返回本服务 `/api/media/page?...&index=` → `<img>` 带 Cookie 请求 → 服务端按源 `onImageLoad` 取图（带 Cookie/UA/Referer/onResponse/modifyImage）→ 磁盘缓存 → 返回字节。
- **阅读本地章节**：SPA 请求章节页列表 → `/api/media/local/...` → 扫描器已定位文件/归档条目 → `sendFile` 或流式解压条目。
- **下载**：任务入队 → 逐章 `loadEp` → 逐图经同一取图管线 → 写 `.part-<n>` → rename 为 `<n>.<ext>` → 章节完成 → 写本地索引并关联源 → 任务完成。
- **源 UI（验证码/选择框）**：源调用 `UI.showInputDialog` → 我们注入的 UI 发 SSE 事件 → 浏览器弹窗 → `POST /api/source-ui/:id` → 服务端 resolve Promise → 源继续执行（超时 5 min 自动取消）。

---

## 5. 核心设计决策

### 5.1 源脚本执行与信任模型

- 源脚本以 `new Function` 在**宿主 JS 环境**执行，无沙箱（与 Venera 一致）。`venera-runtime` 明确声明同一模型。
- 仅允许**手动导入**（粘贴/上传/从指定服务端目录导入），不自动拉取、不自动执行远程脚本；导入时静态校验为 `class X extends ComicSource` 且 `key` 符合 `^[A-Za-z0-9_]+$`。
- 源文件与元数据：脚本存 `DATA_DIR/sources/<key>.js`（保留最近 3 个历史版本），元数据存 `sources` 表；运行时自己的 DB（源数据/Cookie）独立，避免与业务库耦合。
- 每个源调用包一层超时（默认 30 s，可配置）与并发闸门；JS 死循环会阻塞进程（v1 已知风险，缓解见 §14），后续可迁移到 `worker_threads`。
- 源能力矩阵（v1）：`explore`、`search`、`comic.loadInfo/loadEp/onImageLoad/onThumbnailLoad`、`account.login`、`account.loginWithCookies`、`settings` 只读。`category/categoryComics/ranking/favorites/comments/archive` 默认不接（见 Q5）。
- 迁移便利：可从 Venera 数据目录导入 `comic_source/*.js`、`comic_source/*.data`（账号数据）、`cookie.db`（Cookie），避免重新登录（Q9）。

### 5.2 本地漫画索引

扫描规则（与 Venera 的导入逻辑对齐，但独立实现）：

- 根目录下：**子目录 = 漫画**；**归档文件 = 单本漫画**；隐藏项、`.nomedia`、非图片文件忽略。
- 无章节型：目录内直接是图片（`cover.*` 为封面；没有则取第一张）。
- 带章节型：目录内**子目录 = 章节**（章节内不得再有子目录，与 Venera 导入一致）；容器目录内的散图仅用于封面。
- 页序：按文件名 `.` 前的整数升序，其次字符串序；忽略 `cover.*` 与 `.` 开头文件（与 `LocalManager.getImages` 一致）。
- 章节顺序：自然排序（数字感知）——Venera 导入使用字典序，二者在 `1,2,10` 场景不同；本方案取自然序，并在文档中标注差异。
- 归档：`.cbz/.zip/.7z/.cb7`；若归档内是“单根目录”则剥掉该层；若归档内是多个含图片的子目录，则视为章节。`.rar/.cbt/.pdf` 记录为“不支持”，不进入可读列表。
- 元数据增强（可选）：`metadata.json`（Venera CBZ 导出格式）与 `ComicInfo.xml` 的 title/author/tags。
- 增量扫描：按 `(mtime, size)` 指纹比对；启动时后台扫描 + 手动“重新扫描”；不做文件监听（v1）。
- 7z 的页数在首次打开时计算并缓存（`7z l` 较慢）。

### 5.3 下载落盘布局（与 Venera 严格对齐）

| 项目 | Venera 规则（源码位置） | 本方案 |
|---|---|---|
| 漫画目录名 | `sanitizeFileName(title)`：非法字符 `[<>:"/\|?*]` → 空格、trim、按 `findValidDirectoryName` 加 `(1)`；标题先截断 80 字符（`local.dart`） | 完全一致 |
| 章节目录名 | `getChapterDirectoryName(chapterId)`：`/ \ : * ? " < > \|` → `_`（`local.dart:676`） | 完全一致（用**章节 ID**，不是标题） |
| 封面 | `cover` + 魔数探测扩展名（`download.dart`） | 一致；探测失败按 Content-Type 回退 |
| 页文件 | `<index><ext>`，index 从 **0** 开始 | 一致；先写 `.part-<index>` 再 rename（Venera 忽略 `.` 开头文件，不会读到半成品） |
| 无章节漫画 | 图片直接放漫画目录 | 一致 |
| 章节漫画 | 每章一个目录 | 一致 |
| 删除/重试 | 章节级重下 | 章节级；任务级 cancel 删除未完成的临时文件 |

> 兼容性说明：目录/文件命名与 Venera 完全一致，但**手机端 Venera 的“本地”列表来自 `local.db`**。Web 端下载的文件不会自动出现在手机端列表，需在手机端执行“从本地目录导入”。导入后章节名显示为目录名（即章节 ID），这是 Venera 导入逻辑决定的，无法在不写 `local.db` 的前提下避免（见 §5.10 与 Q1）。

### 5.4 认证与会话

- 单用户，无用户名；密码只从环境变量读取**哈希**（scrypt：`scrypt$N$r$p$salt$hash`，提供 `npm run hash-password` 生成）。
- 登录：`POST /api/auth/login`，成功后生成 32 字节随机 token，DB 存 `sha256(token)`；Cookie 名 `vw_session`，`HttpOnly`、`SameSite=Lax`、`Path=<PUBLIC_BASE_PATH 去掉尾部斜杠>`（默认 `/reader`）、`Secure`（`COOKIE_SECURE=auto` 时按 `X-Forwarded-Proto` 判定）、有效期 30 天滑动续期。
- 所有 `/api/*`（除 login/healthz）与 HTML 页面都要求有效会话；HTML 未登录 → `302 $PUBLIC_BASE_PATH/login?next=…`；API 未登录 → `401 {error.code:"UNAUTHORIZED"}`。
- 公开资源（不要求会话，均为无数据的静态文件）：`/login` 页面外壳、`/assets/*`、`/manifest.webmanifest`、`/sw.js`、图标。登录页本身不包含任何业务数据。
- CSRF：`SameSite=Lax` + 对写请求校验 `Origin`/`Referer` 同源；不额外引入 token（单用户、无跨站表单）。
- 登录限流：内存令牌桶，按 IP 5 次失败 / 15 min，失败响应固定延迟 300 ms，`429` 带 `Retry-After`；成功登录清空计数。
- 登出：删除当前会话行并清 Cookie；“退出所有设备”删除全部会话（设置页可选）。
- 服务重启后会话仍有效（SQLite 持久化）；过期会话由定时任务清理。

### 5.5 子路径与 PWA

- 构建期注入 `VITE_BASE_PATH=/reader/`（Docker build arg 或 `.env`），产出 `base-path.txt` 供服务端启动自检（与 `PUBLIC_BASE_PATH` 不一致直接拒绝启动，避免“页面白屏但 API 正常”的隐性故障）。
- 前端：`BrowserRouter basename={import.meta.env.BASE_URL}`；API 客户端 `baseURL = ${BASE}api`；所有图片地址由 `mediaUrl(path)` 拼接 base。
- Manifest：`start_url: "/reader/"`、`scope: "/reader/"`、`id: "/reader/"`；SW 注册 `register(`${BASE}sw.js`, { scope: BASE })`；`navigateFallback: BASE+"index.html"`，且 `navigateFallbackDenylist: [/\/api\//]`。
- 静态资源 `Cache-Control: public, max-age=31536000, immutable`（带 hash）；`index.html`/`sw.js`/manifest 为 `no-cache`。
- 深链接由后端 `setNotFoundHandler` 回落到 `index.html`（仅 GET + `Accept: text/html`）。
- Nginx 侧 `proxy_pass http://backend:3000/;` 必须带尾斜杠以剥离前缀；Cookie Path 由后端设置（也可用 `proxy_cookie_path`，二选一，文档说明）。
- sw 不缓存 `/api/*`；封面/页面可按需运行时缓存（离线范围见 Q7）。

### 5.6 媒体服务、缩略图与缓存

- 本地页：`/api/media/local/:id/page?chapter=<chapterKey>&index=N`（章节 key 可能含特殊字符，故不拼进路径），流式读文件；归档条目按需读。
- 在线页：`/api/media/page?sourceKey&comicId&chapterId&index`，服务端持有该章的图片 URL 列表（10 min TTL），避免每次请求重跑源、也避免 URL 篡改。
- 封面：在线封面统一走签名代理 `/api/media/image?u=…&s=…&k=…&w=480`（经源 `onThumbnailLoad`）；本地封面 `/api/media/local/:id/cover`。
- 列表卡片统一走缩略图（宽 480px WebP，`sharp` 生成），缓存键：远程 `sha256(sourceKey|url)`，本地 `sha256(path|mtime|size)`。
- 缓存目录 `DATA_DIR/cache/{thumbs,images,archives}`；LRU 按字节上限（默认 2 GB）清理；设置页可清空。
- 远程取图：UA 默认 Venera `webUA`，带 Cookie；`onResponse`/`modifyImage` 处理后再落缓存；失败重试 2 次（源提供 `onLoadFailed` 时按源配置）。
- SSRF 防护：代理取图只允许 http/https，解析后拒绝回环/私网/链路本地地址（`ALLOW_PRIVATE_FETCH=1` 可放开，供局域网源使用）；URL 用 HMAC 签名参数，避免被当作开放代理。

### 5.7 路径与文件安全

- 所有用户可控路径先 `path.resolve`，再用 `resolved === root || resolved.startsWith(root + sep)` 校验（禁止 `..`、绝对路径、盘符、UNC、`%2e%2e`）。
- 追加 `realpath` 校验，拒绝逃逸根目录的符号链接；扫描时跳过符号链接。
- 文件名清洗与 Venera 同规则；下载目标目录在写入前二次校验，且只允许落在 `writable=1` 的根目录。
- 本地媒体接口用 **ID + 索引** 寻址，不接受客户端传路径；归档条目名在解压后统一校验（zip-slip）。
- 上传源文件限制 5 MB、只收 `.js` 文本；请求体上限（默认 64 MB，仅封面/导入用不到）。
- 7z 解压限制：单包解压总量（默认 1 GB）与条目数上限，超限中止。

### 5.8 下载队列

- 数据模型：`download_tasks` + `download_chapters`；进程重启后从 DB 恢复（`running` → `queued`）。
- 并发：任务串行（同一时间 1 个任务），任务内图片并发默认 4（可配 1–8），章节顺序下载。
- 每章：取图列表 → 建章节目录 → 逐图下载 → 完成后更新计数；失败章重试 2 次（指数退避），仍失败则标记并继续下一章（可在任务详情重试单章）。
- 进度：图片/章节计数 + 当前速度（滑动窗口）+ 最近错误；通过 SSE 推送，页面兜底轮询。
- 完成：写本地索引行（含 `source_key/comic_id` 关联），若目标目录已存在同名漫画（Venera 已有），复用目录、只补缺失章节，不覆盖已有文件。
- 磁盘检查：开始前估算剩余空间（可选，v1 仅记录警告）。
- 与同步工具并发：写入方只有本服务（手机端 Venera 也会写同一目录时，按 Q1 结论处理；冲突时以 `(n)` 后缀或跳过已存在章节）。

### 5.9 阅读进度与多设备

- `reading_progress` 每 `(source_key, comic_id)` 一行：章节、页、总页数、已读章节集合、`updated_at`。
- 客户端每 2 s（或翻页后 1.5 s 防抖）`PUT`，页面隐藏/卸载时 `sendBeacon`。
- 多设备：服务端时间戳 LWW；客户端拉取时若服务端更新，提示“已在其他设备继续阅读”，可一键跳转。
- 历史页 = 按 `updated_at` 倒序；`read_chapters` 用于章节“已读”标记与跨章跳转。
- 开启阅读器时优先恢复 `chapter/page`；若章节已不存在（源更新），回退到最近有效章节并提示。

### 5.10 与手机端 Venera 的兼容等级（需确认）

| 等级 | 含义 | 本方案 |
|---|---|---|
| A | 目录/文件命名可被 Venera 扫描识别（“从本地目录导入”） | **保证** |
| B | 下载后**自动**出现在手机端“本地”列表 | 需要写 `local.db`（`comic_type=0`、chapters 映射、downloadedChapters）。有 SQLite 双向同步损坏风险，**默认不做**（Q1） |
| C | 手机端与 Web 端阅读进度/收藏互通 | **不做**（任务书未要求；可后续单独立项） |

---

## 6. 项目结构

```
venera-web/
├─ package.json                 # npm workspaces + 顶层脚本（dev/build/start/test）
├─ tsconfig.base.json
├─ docs/                        # 本方案与部署文档
├─ docker/
│  ├─ Dockerfile                # 多阶段：web build → server runtime
│  ├─ docker-compose.yml
│  └─ nginx.example.conf
├─ packages/shared/             # 前后端共享：zod schema、API 类型、错误码
│  └─ src/{api-types.ts,errors.ts,comic.ts}
├─ apps/server/
│  ├─ src/
│  │  ├─ index.ts               # 启动：配置校验 → DB 迁移 → 源加载 → 监听
│  │  ├─ config.ts              # 环境变量解析（zod）
│  │  ├─ app.ts                 # Fastify 装配（cookie/静态/限流/错误处理）
│  │  ├─ auth/{password,session,guard,rate-limit}.ts
│  │  ├─ db/{client,migrate,repo/*}.ts
│  │  ├─ routes/{auth,library,local,sources,comic,media,downloads,progress,settings,system,events,source-ui}.ts
│  │  ├─ sources/{registry,loader,ui-bridge,importer,migrate-venera,capabilities}.ts
│  │  ├─ library/{scanner,structure,archive,cover,path-safety}.ts
│  │  ├─ media/{image-fetch,thumbnails,cache,signing}.ts
│  │  ├─ download/{manager,task,writer}.ts
│  │  └─ util/{logger,ids,time,sse}.ts
│  └─ test/{unit,integration,fixtures}
├─ apps/web/
│  ├─ src/
│  │  ├─ main.tsx / App.tsx / router.tsx
│  │  ├─ api/{client.ts,queries.ts,media.ts}
│  │  ├─ pages/{Login,Home,Library,Local,LocalDetail,Sources,SourceDetail,Search,ComicDetail,Reader,Downloads,History,Settings,NotFound}.tsx
│  │  ├─ features/reader/{Reader,useReaderState,GalleryView,ContinuousView,Controls,ChapterDrawer,SettingsSheet,useProgressSync}.tsx
│  │  ├─ components/{ComicCard,ComicGrid,ProgressBar,Dialog,Toast,EmptyState,ImageWithFallback,AppShell}.tsx
│  │  ├─ stores/{auth,prefs}.ts
│  │  └─ styles/
│  ├─ public/{icons,offline.html}
│  └─ vite.config.ts
└─ data/                        # 开发期数据（gitignore）
```

---

## 7. API 草案（摘要）

完整端点、请求/响应、错误码见 [API.md](API.md)。约定：

- 全部业务接口在 `/api` 下；除 `POST /api/auth/login` 与 `GET /healthz` 外均需会话。
- 资源标识：源内部 `comicId` 一律走 query/body（不嵌入路径，避免 `/` 破坏路由）；本地漫画用整数 ID。
- 列表分页 `?page=&pageSize=`；源结果沿用其 `maxPage`/`next` 语义。
- 错误统一 `{ "error": { "code": "...", "message": "..." } }`。

| 分组 | 端点（节选） |
|---|---|
| 认证 | `POST /api/auth/login`、`POST /api/auth/logout`、`GET /api/auth/session` |
| 源 | `GET /api/sources`、`POST /api/sources/import`、`POST /api/sources/import-from-dir`、`DELETE /api/sources/:key`、`PATCH /api/sources/:key`、`GET /api/sources/:key`、`POST /api/sources/:key/reload` |
| 源能力 | `GET /api/sources/:key/explore`、`GET /api/sources/:key/explore/:index`、`GET /api/sources/:key/search`、`GET /api/sources/:key/comic`、`GET /api/sources/:key/comic/pages`、`POST /api/sources/:key/account/login`、`POST /api/sources/:key/account/cookies`、`POST /api/sources/:key/account/logout` |
| 媒体 | `GET /api/media/page`、`GET /api/media/image`、`GET /api/media/local/:id/cover`、`GET /api/media/local/:id/page` |
| 本地 | `GET /api/local/comics`、`GET /api/local/comics/:id`、`POST /api/local/scan`、`GET /api/local/scan/:jobId` |
| 书架 | `GET/POST /api/library`、`PATCH/DELETE /api/library/:id`、`POST /api/library/reorder`、`GET/POST/PATCH/DELETE /api/categories` |
| 进度 | `GET/PUT /api/progress`、`GET/DELETE /api/history` |
| 下载 | `GET/POST /api/downloads`、`GET /api/downloads/:id`、`POST /api/downloads/:id/{pause,resume,retry,cancel}`、`DELETE /api/downloads/:id` |
| 设置/系统 | `GET/PATCH /api/settings`、`GET /api/system/info`、`POST /api/system/cache/clear` |
| 事件 | `GET /api/events`（SSE）、`POST /api/source-ui/:id` |

---

## 8. 数据库设计（摘要）

完整 DDL、索引与迁移策略见 [DATABASE.md](DATABASE.md)。共 12 张表：

`sessions`、`settings`、`library_roots`、`categories`、`library_items`、`local_comics`、`local_chapters`、`reading_progress`、`download_tasks`、`download_chapters`、`sources`、`app_meta`。

- SQLite WAL，`busy_timeout=5000`，`foreign_keys=ON`；单写者（本进程）。
- 迁移：`apps/server/src/db/migrations/00X_*.sql` + `PRAGMA user_version`，事务内执行。
- 运行时库独立：`DATA_DIR/venera-runtime/assets/database.db`（源数据/Cookie），不与业务表混用。
- 备份：`sqlite3 web.db ".backup ..."` 或停服复制；文档给出步骤。

---

## 9. 前端页面与路由

`basename = /reader/`。路由表：

| 路由 | 页面 | 关键内容 |
|---|---|---|
| `/login` | 登录 | 密码、错误/限流提示、登录后回跳 `next` |
| `/` | 首页 | 继续阅读（最近进度）、最近加入书架、最近更新（本地） |
| `/library` | 书架 | 网格/列表、分类侧栏、标签筛选、排序、批量管理 |
| `/local` | 本地漫画 | 扫描状态、根目录切换、网格、正在扫描提示 |
| `/sources` | 源 | 源列表、启停、导入（粘贴/上传/从目录）、能力徽标、登录状态 |
| `/sources/:key` | 源详情 | Explore 分区浏览、搜索入口、账户状态、源设置（只读） |
| `/search` | 搜索 | 源选择、关键词、选项（源定义）、结果分页 |
| `/comic?source=&id=` | 详情 | 封面、简介/标签、章节列表（已读/已下载标记）、加入书架、下载 |
| `/reader?source=&id=&chapter=&page=` | 阅读器 | 6 种模式、双页/调光/跨章、进度、章节抽屉、快捷键 |
| `/downloads` | 下载 | 队列、进度、速度、暂停/继续/重试/取消、错误详情 |
| `/history` | 历史 | 时间线、进度、继续阅读、删除/清空 |
| `/settings/*` | 设置 | 阅读/外观/目录/缓存/账户/关于 |
| `*` | 404 | 返回首页 |

阅读器要点：

- **模式**：`galleryLeftToRight`、`galleryRightToLeft`、`galleryTopToBottom`、`continuousTopToBottom`、`continuousLeftToRight`、`continuousRightToLeft`（与 Venera 的 6 个 key 一致，便于导入偏好）。
- 翻页模式用 CSS scroll-snap + 预加载 N 张；连续模式用虚拟列表 + IntersectionObserver。
- 双页拆分：`off | auto（宽高比 > 阈值）| always`，阈值可配；仅在单页模式生效（Q6 确认）。
- 调光：0–100% 黑色遮罩（`pointer-events:none`），独立于主题；夜间模式 = 主题 dark + 阅读器背景色。
- 跨章连读：连续模式滚动到底自动追加下一章前 N 页；翻页模式沿用 Venera 的“章节边界页”行为（Q6 确认）。
- 手势/键盘：点击左右区域翻页（可反手）、空格/方向键/PageUp/Down、双指缩放、双击缩放、Esc 退出、`f` 全屏。
- 进度：翻页后 1.5 s 防抖上报；切换章节/退出时立即上报；打开时按服务端进度恢复。

---

## 10. 部署（摘要）

完整配置见 [DEPLOY.md](DEPLOY.md)。

- Nginx：`location /reader/ { proxy_pass http://reader:3000/; }`，SSE 单独关闭缓冲；`client_max_body_size 64m`；TLS 终止在 Nginx。
- Docker：多阶段构建（`node:22-bookworm-slim` + `p7zip-full`），非 root 运行，`/data` 持久化，healthcheck 打 `/healthz`。
- 环境变量（节选）：`AUTH_PASSWORD_HASH`、`PUBLIC_BASE_PATH`、`COOKIE_SECURE`、`DATA_DIR`、`LIBRARY_ROOTS`（JSON）、`DOWNLOAD_ROOT_ID`、`VENERA_APPDATA_DIR`、`IMAGE_CACHE_MB`、`DOWNLOAD_CONCURRENCY`、`SOURCE_TIMEOUT_MS`、`TRUST_PROXY`。
- 权限：容器 UID 需对下载目录可写；`umask 002`；文档给出 PUID/PGID 方案。
- 备份：`/data`（含 `web.db`、`sources/`、运行时库）+ 下载目录（用户自有）。

---

## 11. 实施阶段

| 阶段 | 内容 | 产出 | 验收 | 预估 |
|---|---|---|---|---|
| **P0 技术验证** | 在 Node 22 上安装 `venera-runtime`（含 sharp/better-sqlite3）；加载 2–3 个真实源；验证 UI 覆盖、搜索、详情、`loadEp`、`onImageLoad`+`modifyImage`；验证 7z/zip 读取与 sharp 缩略图 | spike 脚本 + 结论报告 | 真实源能搜到并取到图；UI 弹窗能往返 | 0.5–1 人日 |
| **P1 骨架** | workspace、配置、迁移、认证、SPA 基座、子路径、PWA 外壳、Dockerfile、healthz | 可登录的空壳 | `/reader/` 登录、刷新、深链接、SW、401 | 1.5–2 |
| **P2 本地库** | 扫描器/索引、归档、媒体服务、缩略图、本地列表/详情/阅读 | 本地漫画可读 | 真实目录 + cbz/7z；路径穿越测试通过 | 3–4 |
| **P3 源与在线阅读** | 源导入/注册/迁移、Explore/Search、详情/章节、图片代理、UI 桥、账户登录 | 在线可读 | 真实源搜索→详情→阅读；图片带鉴权/Referer | 4–6 |
| **P4 书架/进度/下载** | 书架/分类/标签、进度历史、下载队列与落盘 | 完整闭环 | 下载结构被 Venera 识别；重启恢复；多设备进度 | 4–5 |
| **P5 打磨与交付** | 设置页、空态/错误态、性能、安全复查、文档、自测清单、部署演练 | 可交付版本 | 全套验收清单 | 2–3 |

> 合计 15–21 人日。若 P0 判定 `venera-runtime` 不可用而转方案 B（自研运行时），追加 2–3 周。

---

## 12. 测试策略

- **单元**：路径安全（穿越/符号链接/编码）、文件名清洗与 Venera 一致性、章节自然排序、归档条目校验、会话/哈希/限流、进度合并。
- **集成**（Fastify `inject` + 临时目录）：登录→书架→进度 CRUD；扫描 fixture 目录（无章节/带章节/cbz/7z/损坏包）；下载任务用本地 HTTP 假源跑通落盘命名。
- **源兼容**：P0 的 spike 扩展为回归脚本，固定 3 个真实源的关键调用（网络可打桩）。
- **E2E**（Playwright）：登录、导入源、搜索、阅读器翻页/滚动/进度恢复、下载、PWA manifest/SW 注册；在 `/reader/` 子路径下跑（用 Nginx 或 `--base` 代理）。
- **手工**：iOS/Android 安装 PWA、深链接、离线外壳、多设备进度。

---

## 13. 验收自测清单（草案，交付时细化）

**部署与访问**
1. `https://域名/reader/` 可打开登录页；错误密码有提示且限流生效。
2. 登录后刷新、直接访问 `/reader/comic?source=…` 深链接均正常。
3. 未登录访问任意页面 302 到登录；未登录 API 401。
4. PWA 可安装（桌面/Android/iOS），`start_url`/`scope` 为 `/reader/`，离线打开显示外壳。
5. `sw.js` scope 正确，`/api/*` 未被 SW 缓存。

**本地漫画**
6. 扫描真实同步目录，数量、标题、封面、章节正确。
7. 无章节型与带章节型均可阅读，页序正确。
8. `.cbz/.zip/.7z/.cb7` 可读；`.rar/.pdf` 显示“不支持”且不崩溃。
9. 含 `..`/符号链接的构造路径被拒绝（返回 400/404，不泄露路径）。

**在线源**
10. 导入 2–3 个真实源，列表/版本/能力显示正确。
11. 搜索、发现页、详情、章节列表可用。
12. 阅读在线章节，图片经代理加载，带 Cookie/Referer；`onImageLoad.modifyImage` 生效。
13. 源要求登录时，账号密码登录成功；验证码类弹窗能往返（若 Q5 纳入）。

**书架/进度/下载**
14. 加入/移出书架、分类、标签、排序、筛选均正确。
15. 进度在刷新/重启/另一浏览器后一致。
16. 下载队列进度可见，暂停/继续/重试/取消有效。
17. 下载完成后目录结构符合 §5.3；手机端 Venera 可导入识别（等级 A）。
18. 服务重启后未完成任务恢复，不重复下载已完成章节。

**安全与稳定**
19. 登录失败限流；会话过期后 API 401。
20. 所有读写路径均在配置根目录内；无任意文件读取。
21. 大目录（≥200 本）扫描与首页加载在可接受时间（目标 < 3 s 首屏）。
22. 进程内存稳定（连续阅读 200 页、连续下载 3 章无泄漏）。

---

## 14. 风险与缓解

| # | 风险 | 影响 | 缓解 |
|---|---|---|---|
| R1 | `venera-runtime` 与真实源存在兼容缺口（HTML 选择器/Convert/时序） | 部分源不可用 | P0 用真实源验证；锁定版本；缺口记录并评估自研补充 |
| R2 | UI 覆盖不生效或被运行时冻结 | 登录/验证码流程不可用 | P0 先验证；备选 `setCliIo` 文本桥；再备选自写 adapter |
| R3 | 源脚本死循环/内存泄漏阻塞单进程 | 全站不可用 | 每调用超时 + 并发闸门 + 进程守护自动重启；后续迁 worker |
| R4 | GPL-3.0 传染性 | 许可冲突 | 项目整体 GPL-3.0（Q4 确认） |
| R5 | 原生模块（sharp/better-sqlite3）在目标机/ARM 构建失败 | 无法部署 | Docker 固定 Debian + Node 22；P0 在目标机验证 |
| R6 | 手机端只识别 `local.db` 中的漫画 | 期望落差 | 明确等级 A/B（§5.10）；B 需确认并承担同步风险 |
| R7 | 章节目录=章节 ID，导入手机后显示 ID | 体验落差 | 文档说明；后续可提供“重命名章节目录”工具（需重新索引） |
| R8 | 双向同步工具与写盘并发 | 文件冲突/半包 | 原子写 + `.part`；与用户确认同步方向；冲突加 `(n)` |
| R9 | 7z 解析/解压耗时与内存 | 首开慢 | 页数懒加载 + 缓存 + 解压上限；无 7z 时明确报错 |
| R10 | SSRF（图片代理） | 内网探测 | 签名 URL + 私网地址阻断（可配置放开） |
| R11 | 子路径配置不一致（构建 base ≠ 运行 base） | 白屏/资源 404 | 构建产物携带 base，启动强校验 |
| R12 | 多设备进度覆盖（旧进度覆盖新进度） | 阅读位置回退 | 服务端时间戳 LWW + 客户端提示/一键跳转 |
| R13 | 源站反爬/Cloudflare | 图片/搜索失败 | 复用源脚本的 Cookie/UA 逻辑；cloudflare webview 登录不支持需说明 |

---

## 15. 待确认问题（阻塞项）

完整清单与默认值见 [QUESTIONS.md](QUESTIONS.md)。**开工前必须明确**：

1. **Q1 数据目录与同步**：服务器上本地漫画根目录、Venera 应用数据目录的实际路径；同步工具与方向；是否允许写 `local.db`。
2. **Q2 服务器环境**：OS/架构、Node 或 Docker、Nginx、域名/TLS、端口、磁盘与内存。
3. **Q3 源清单**：需要支持哪些源（文件/名称）、是否需要登录/验证码/webview；请提供 2–3 个可测试源。
4. **Q4 许可**：是否接受 GPL-3.0（决定能否使用 `venera-runtime`）。
5. **Q5 原版功能取舍**：发现/分类/排行、评论、图片收藏、追更、归档下载等是否纳入。
6. **Q6 阅读器三项交互**：双页拆分阈值/行为、夜间模式与调光范围、跨章连读方式。
7. **Q7 离线范围**：仅应用外壳，还是缓存已读图片/已下载章节。
8. **Q8 书架模型**：单分类（类 Venera 文件夹）+ 标签，还是多分类。
9. **Q9 登录态迁移**：是否从 `comic_source/*.data` 与 `cookie.db` 导入现有登录。
10. **Q10 规模**：漫画数量、平均页数、总容量、本地根目录数量。
