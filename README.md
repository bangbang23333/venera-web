# Venera Web

自托管漫画阅读器（Web + PWA）。目标是把手机端 [Venera](https://github.com/venera-app/venera)（Flutter）的日常使用搬到浏览器：

- 复用 **Venera JS 漫画源**（导入/搜索/发现/详情/在线阅读）
- **本地漫画库**：直接扫描 Venera 下载目录（目录型 / `.cbz` / `.zip` / `.7z` / `.cb7`）
- **下载**：把在线章节按 Venera 的目录与命名规则落盘，手机端可直接「从本地目录导入」
- 书架、分类、标签、阅读进度、历史、设置、PWA 离线外壳
- 单用户登录、SQLite 存储、单进程部署（Windows Server 单机、无 Docker）

> 本仓库以 **AGPL-3.0-or-later** 发布（依赖的 `venera-runtime` 为 GPL-3.0，Venera 本身亦为 GPL-3.0）。

## 界面

| 源详情（发现页 + 账户 + 源设置） | 在线漫画详情 |
|---|---|
| ![源详情](docs/screenshots/01-source.png) | ![漫画详情](docs/screenshots/02-comic.png) |

| 阅读器（翻页模式，含章节抽屉/设置/页码） | 下载队列 |
|---|---|
| ![阅读器](docs/screenshots/03-reader.png) | ![下载](docs/screenshots/06-downloads.png) |

| 本地漫画库（1316 本真实数据） | 设置 |
|---|---|
| ![本地库](docs/screenshots/04-local-library.png) | ![设置](docs/screenshots/05-settings.png) |

---

## 功能

| 能力 | 说明 |
|---|---|
| 源管理 | 粘贴 / 上传 `.js` 导入；从 Venera 应用目录批量导入；在线源目录（venera-configs）一键安装；启用/停用/删除/重载 |
| 在线浏览 | 发现页（分区、分页）、搜索（含源自定义选项）、漫画详情、章节列表、在线阅读（走服务端图片代理，带源 Cookie/UA/Referer） |
| 源账户 | 账号密码登录、Cookie 登录（v1 不做 WebView 登录） |
| 源 UI 桥 | 源的 `UI.showInputDialog/showSelectDialog/showDialog/showMessage/launchUrl` 通过 SSE 转发到浏览器弹窗，支持验证码/输入框往返（5 分钟超时） |
| 本地库 | 扫描根目录、增量指纹、封面/页服务、归档内条目按需解压、自然序章节、路径穿越防护 |
| 阅读器 | 6 种模式（左右翻页 / 上下翻页、左右反向、竖向连续、横向连续×2）、双页拆分、夜间模式、跨章连读、预加载、键盘与点击手势、进度同步 |
| 书架 | 单分类 + 标签（对齐 Venera 收藏文件夹）、手动排序、网格/列表 |
| 进度/历史 | 每本一行 upsert，已读章节并集，多端 LWW，历史时间线 |
| 下载 | 队列持久化、暂停/继续/重试/取消/置顶、章节级断点、Venera 目录结构落盘、完成后自动入本地索引并关联源 |
| 系统 | `/healthz`、系统信息、缓存清理、源日志、SSE 事件（下载进度 / 扫描进度 / 源 UI / 书架变更） |
| PWA | 可安装、子路径可用（默认 `/reader/`）、离线外壳、`/api/*` 不进 SW 缓存 |
| 安全 | scrypt 密码 + Cookie Session（仅存 token 哈希）、登录限流、CSRF Origin 校验、媒体 URL HMAC 签名、SSRF 私网拦截、路径白名单 |

不做：调光、多用户、WebDAV/云同步、`.rar/.cbt/.pdf` 阅读、评论、追更、CBZ 导出。

---

## 技术栈

- **后端**：Node.js ≥ 22 · TypeScript · Fastify 5 · better-sqlite3 · [`venera-runtime`](https://www.npmjs.com/package/venera-runtime) 0.1.2（与 Venera 1.6.3 对齐）· sharp（缩略图）· yauzl（zip 流式读取）
- **前端**：React 19 · Vite 6 · TypeScript · React Router 7 · TanStack Query 5 · vite-plugin-pwa（Workbox）· 手写 CSS（无 UI 框架）
- **部署**：单个 Node 进程（API + 静态资源 + PWA），可选 Nginx/IIS 反代；无 Docker 也可运行

```
apps/server/src
├─ index.ts / app.ts / config.ts        启动、装配、环境变量
├─ auth.ts                              密码哈希、会话、登录限流
├─ db.ts / settings.ts                  SQLite 迁移与设置
├─ sources/                             venera-runtime 集成（注册表、规范化、UI 桥、导入）
├─ local/                              扫描器、归档读写
├─ media/                              图片代理、缩略图、签名、章节页缓存
├─ download/                           下载队列与 Venera 布局写入
└─ routes/                             auth / system / sources / media / local / library / downloads / events

apps/web/src
├─ pages/                              Login, Home, Library, Local(+Detail), Sources(+Detail), Search,
│                                      ComicDetail, Reader, Downloads, History, Settings, NotFound
├─ features/reader/                    6 模式视图、双页拆分、进度同步、设置面板、章节抽屉
├─ components/ styles/ api/ lib/
```

---

## 快速开始

### 方式一：下载预编译包（零依赖，解压即用，推荐）

从 [GitHub Releases](https://github.com/bangbang23333/venera-web/releases) 下载 `venera-web-<版本>-win-x64.zip`：

1. 解压到任意目录 —— **不需要安装 Node.js**，**不需要** `npm install`，**不需要** `npm run build`
2. 双击 `hash-password.cmd "你的密码"` → 把输出的 `scrypt$...` 填进 `.env` 的 `AUTH_PASSWORD_HASH`
3. 编辑 `.env` 填 `LIBRARY_ROOTS`（本地漫画根目录，JSON 数组）
4. 双击 `start.cmd`，打开 `http://127.0.0.1:3000/reader/`

包内已包含：**官方 Node.js 运行时**（`runtime\node.exe`，启动脚本优先使用）、编译后的服务端、构建好的前端 PWA、运行时依赖（含 better-sqlite3 / sharp 原生模块）。
`register-service.ps1` 可注册为开机自启的计划任务；换 Node 版本只需替换 `runtime\node.exe`。

> 原生模块 ABI 与 Node 大版本绑定；跨大版本时在 `app/` 目录执行 `npm rebuild better-sqlite3 sharp`。
> 自己打包：`node scripts/build-release.mjs`（自动下载并校验官方 Node，产物 `release/venera-web-<版本>-win-x64.zip`）。

### 方式二：源码部署（Windows Server，单机无 Docker）

```powershell
git clone <this repo> D:\Customer_File\venera-web
cd D:\Customer_File\venera-web
npm install
npm run build

# 生成登录密码哈希
npm run hash-password -- "你的密码"

# 配置
Copy-Item .env.example .env
notepad .env     # 至少填 AUTH_PASSWORD_HASH / LIBRARY_ROOTS

# 启动
node --use-system-ca apps/server/dist/index.js
```

打开 `http://127.0.0.1:3000/reader/`。

完整的服务化（NSSM / 计划任务）、反代、备份、排障见 **[docs/WINDOWS.md](docs/WINDOWS.md)**。

### Linux / macOS

```bash
npm install && npm run build
AUTH_PASSWORD_HASH='scrypt$...' LIBRARY_ROOTS='[{"id":"venera","label":"Venera","path":"/srv/manga/venera_download","writable":true}]' \
  node apps/server/dist/index.js
```

---

## 环境变量

| 变量 | 默认 | 说明 |
|---|---|---|
| `AUTH_PASSWORD_HASH` | — | scrypt 哈希（`npm run hash-password -- "pw"` 生成） |
| `AUTH_PASSWORD_HASH_FILE` | — | 从文件读取哈希（优先于上者） |
| `AUTH_PASSWORD` | — | 明文密码（仅调试；会被哈希后使用） |
| `PUBLIC_BASE_PATH` | `/reader/` | 浏览器可见前缀，必须与 `VITE_BASE_PATH` 一致 |
| `PORT` / `HOST` | `3000` / `0.0.0.0` | 监听地址 |
| `COOKIE_SECURE` | `auto` | `auto` 按 `X-Forwarded-Proto`；纯 http 用 `false` |
| `COOKIE_PATH` | `/` | 会话 Cookie 的 Path（直连与反代都可用） |
| `SESSION_TTL_DAYS` | `30` | 会话有效期（滑动续期） |
| `TRUST_PROXY` | `true` | 是否信任 `X-Forwarded-*` |
| `DATA_DIR` | `<repo>/data` | 业务库、源脚本、缓存、运行时库、`secret.key` |
| `LIBRARY_ROOTS` | 自动探测 | 本地漫画根目录 JSON 数组；`writable=true` 的根可作为下载目标 |
| `DOWNLOAD_ROOT_ID` | `venera` | 默认下载写入的根 id |
| `SCAN_ON_START` | `1` | 启动 3 秒后后台扫描本地库 |
| `VENERA_APPDATA_DIR` | — | Venera 应用数据目录（只读，用于导入源/登录态） |
| `IMPORT_DIRS` | — | 「从目录导入源」的白名单（`;` 分隔，Windows） |
| `SOURCE_TIMEOUT_MS` | `30000` | 单次源调用超时 |
| `DOWNLOAD_CONCURRENCY` | `4` | 单任务内图片并发（1–8） |
| `IMAGE_CACHE_MB` | `2048` | 图片缓存上限（缩略图占一半） |
| `ALLOW_PRIVATE_FETCH` | `0` | 允许图片代理访问私网（局域网自建源才开） |
| `HTTPS_PROXY` / `HTTP_PROXY` | — | 出站代理（venera-runtime 的 fetch 一并生效） |
| `TLS_INSECURE` | `0` | 关闭 TLS 校验（自签/企业代理环境） |
| `VENERA_CONFIGS_INDEX` | jsdelivr | 在线源目录地址（被墙可换镜像） |
| `SEVEN_ZIP_PATH` | — | `7z.exe` 路径（读 `.7z/.cb7` 时需要） |
| `LOG_LEVEL` | `info` | `info` / `warning` / `error` |

---

## 与 Venera 的兼容性

**目录结构**（与 Venera 逐字对齐）：

```
<LIBRARY_ROOT>/
└─ 漫画标题（非法字符→空格、trim、80 字符截断、重名加 (1)）/
   ├─ cover.jpg            # 魔数探测扩展名
   ├─ .venera-web.json     # 本服务写入的来源标记（隐藏文件，Venera 忽略）
   ├─ 第1话ID/             # 章节目录名 = 章节 ID，非法字符→_
   │  ├─ 0.jpg
   │  └─ 1.jpg
   └─ 第2话ID/
```

| 兼容等级 | 行为 |
|---|---|
| A（已保证） | 手机端 Venera「从本地目录导入」可识别本服务下载的漫画 |
| B（不做） | 写入 Venera `local.db` 让手机端自动出现（避免双向同步损坏） |
| C（不做） | 与手机端互通阅读进度/收藏 |

导入后章节名显示为章节 ID（Venera 导入逻辑决定），这是已知体验差异。

---

## 开发

```bash
npm run dev:server     # tsx watch，默认 3000，读 data/
npm run dev:web        # Vite dev server（代理 /api 到 3000）
npm run typecheck      # 前后端类型检查
npm test               # 服务端单元 + 集成测试（vitest）
npm run build          # 构建前端 + 服务端
```

前端 dev 使用 `VITE_BASE_PATH`（默认 `/reader/`）；Vite 已把 `/reader/api` 与 `/api` 代理到后端。

测试覆盖：命名/路径安全/页序、认证与限流、设置合并、媒体签名、归档结构推断、扫描（目录/章节/cbz）、
源完整链路（导入→搜索→发现→详情→章节→图片代理，用本地假源 + mock HTTP 服务）、
下载落盘结构与索引关联、CSRF/401/404 行为。

---

## 许可

AGPL-3.0-or-later，见 [LICENSE](LICENSE)。

本项目通过 `venera-runtime`（GPL-3.0-only）执行 Venera 源脚本；源脚本属于用户自行导入的第三方内容，
其行为与合法性由使用者自行负责。本仓库不附带任何源脚本。
