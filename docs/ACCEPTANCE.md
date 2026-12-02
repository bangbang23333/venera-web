# 验收记录

- 日期：2026-12-03
- 环境：Windows Server + Node v26.13.0（x64），无 Docker；本地库指向 `Z:\www\share\personal_file\sync\manga\venera_download`（Venera 同步目录，1316 本）
- 浏览器：Microsoft Edge（headless，Playwright）

本文件记录**实际执行过**的验证与结果，表格中的数字都来自当次运行输出。

---

## 1. 自动化测试（`npm test`）

| 文件 | 用例数 | 结果 |
|---|---|---|
| `test/unit.test.ts` | 13 | 全部通过 |
| `test/integration.test.ts` | 24 | 全部通过 |

覆盖点：

- **命名兼容**：`sanitizeFileName`（非法字符→空格、trim、80 截断、尾部点）、`getChapterDirectoryName`（`/ \ : * ? " < > |` → `_`）、`findValidDirectoryName`（重名 `(1)`）、页序数字序（`1,2,3,10` 而非字典序）
- **路径安全**：`../` 逃逸拒绝；越界索引 404；未知章节 key 404（不做静默回退）
- **图片类型**：jpeg/png/gif/webp 魔数探测
- **认证**：scrypt 哈希/校验、会话创建/过期/销毁、登录限流（5 次后阻塞）
- **设置**：局部 PATCH 合并、未知键丢弃、非法值兜底
- **媒体签名**：签发/验证、篡改失败、过期失败
- **归档结构**：平铺=单本、单根目录=无章节（保留完整条目名）、多目录=章节、`cover.*` 不计入页面
- **本地库**：三种形态扫描（无章节/带章节/cbz）、自然序章节 `1,2,10` 与每章页数、图片字节输出、cbz 条目读取与封面
- **书架/进度/设置**：幂等加入、分类筛选、进度 upsert 与已读章节并集、历史
- **源全链路**（`venera-runtime` + 本地 mock HTTP 服务）：导入→能力识别→重复导入 409→搜索（签名封面）→发现页→详情（已读标记）→章节页→图片代理（走 `onImageLoad`，二次命中缓存）→封面签名校验失败返回 401
- **下载**：入队→完成，落盘为 `演示漫画/ch1/0.jpg…` + `cover.jpg`，无 `.part-*` 残留，完成后进入本地索引并关联源

## 2. 真实数据（本地库）

| 项 | 结果 |
|---|---|
| 扫描 `venera_download` | 1316 项全部识别，`added=1316`，`errors=0`，耗时 ≈ 60 s（Z: 网络盘） |
| 章节行数 | 1765 |
| 增量扫描（文件未变） | `updated=0 added=0 unchanged=1316`，秒级完成 |
| 删除目录后重扫 | `removed=1`（标记 `missing=1`，不删索引、保留进度） |
| 封面/页面读取 | `/api/media/local/:id/cover` → `image/jpeg` 30530 B；`/page?chapter=1&index=0` → 280729 B |
| 页数 | 示例漫画 `1` 章 201 页，页列表 0…200 连续 |

## 3. 浏览器端（PWA，子路径 `/reader/`）

`scripts/e2e/smoke.cjs`：**16/16 通过**

- 未登录访问 `/reader/` → 302 到 `/reader/login?next=…`
- 登录成功（Cookie Session），刷新与深链接均正常
- 本地列表渲染 60 张卡片（首页分页）
- 本地详情 → 章节列表 → 阅读器：图片全部加载（`loaded=4`），页码 `1/48`，键盘 ←/→ 翻页，进度恢复提示「已跳转到上次位置：第 2 页」
- `/library`、`/sources`、`/downloads`、`/history`、`/settings`、`/search` 渲染无异常
- Service Worker 状态 `active`；`manifest.webmanifest` 的 `start_url`/`scope`/`id` 均为 `/reader/`
- 无 4xx/5xx 资源、无控制台报错

`scripts/e2e/online.cjs`：**8/8 通过**

- 搜索、源发现分区、详情与章节、在线阅读（图片经 `/api/media/page` 代理，`loaded=3`）
- 加入书架 → 书架页显示
- 详情「下载」→「下载全部」→ 下载页 `章节 2/2 页 6/6 已完成`
- 落盘验证（真实 Z: 目录）：`演示在线漫画 1/cover.jpg`、`ch1/0.jpg,1.jpg,2.jpg`、`ch2/0.jpg,1.jpg,2.jpg`、`.venera-web.json`（UTF-8，`sourceKey=demo_online`）
- 无异常请求（含 favicon、静态资源）

## 4. 部署与子路径

| 项 | 结果 |
|---|---|
| `npm run build` | 前端 `dist`（含 `base-path.txt`、`sw.js`）+ 服务端 `dist` 均成功 |
| 构建 base 与服务端 base 不一致 | 启动直接抛错（防止白屏） |
| `/reader/api/*` 与 `/api/*` 双前缀 | 均可用（直连与 Nginx 前缀剥离两种部署都兼容） |
| 静态资源 | `/reader/assets/*` 返回 `Cache-Control: public, max-age=31536000, immutable`；`index.html`/`sw.js` 为 `no-cache` |
| `/healthz` | 200 `{ok:true}`（无认证） |
| CSRF | 跨站 `Origin` 的写请求返回 403 `CSRF` |
| 未登录 API | 401 `UNAUTHORIZED`（统一错误体 `{error:{code,message}}`） |

## 5. 已知限制（非缺陷）

| 项 | 说明 |
|---|---|
| 真实在线源在本机不可用 | 本机网络对多数源站 `ECONNRESET`（GFW/指纹），已用本地 mock 源验证完整链路；源站可达时应正常工作。部署机如需代理，设 `HTTPS_PROXY` |
| 手机端自动出现 | 不写 Venera `local.db`，需手机端「从本地目录导入」（兼容等级 A） |
| 调光 | 按需求不做 |
| `.rar/.cbt/.pdf` | 标记为不支持，不入可读列表 |
| `7z/cb7` | 需要系统安装 7-Zip（`SEVEN_ZIP_PATH`）；`zip/cbz` 无需外部程序 |
| 删除下载文件/本地文件 | API 支持 `?deleteFiles=1` + `X-Confirm-Delete` 头；Web UI 只删记录，避免误删 |
