# Venera Web · Windows Server 部署（无 Docker）

单机部署：一个 Node 进程同时提供 API + PWA 静态文件；Nginx/IIS 可选（用于 TLS 与 `/reader/` 前缀）。
本文以本机实测环境为准：Windows Server + Node 22/26 + Z: 盘同步目录。

> **只想最小步骤跑起来？** 用 [Releases](https://github.com/bangbang23333/venera-web/releases) 里的
> `venera-web-<版本>-win-x64.zip`：解压 → `hash-password.cmd "密码"` 填进 `.env` → 双击 `start.cmd`。
> 包内已带 **Node.js 运行时**（`runtime\node.exe`）与全部编译产物/依赖，**既不用装 Node，也不用 npm**。
> 下面的 §2–§3 仅适用于源码部署。

---

## 1. 前置

| 项 | 说明 |
|---|---|
| Node.js | **≥ 22**（`node -v`）。本机验证为 v26.13.0 |
| 构建工具 | 无需 MSVC：`better-sqlite3` 与 `sharp` 均有预编译包 |
| 端口 | 默认 `3000`，可用 `PORT` 修改 |
| 7z（可选） | 读 `.7z/.cb7` 需要 7-Zip（`SEVEN_ZIP_PATH` 指定 `7z.exe`）；`.zip/.cbz` 无需外部程序 |

> 若 Node 访问 HTTPS 报 `UNABLE_TO_VERIFY_LEAF_SIGNATURE`（杀软/企业代理替换证书），
> 用 `node --use-system-ca` 启动，或设置 `TLS_INSECURE=1`（仅内网自签环境）。

---

## 2. 安装与构建

```powershell
cd D:\Customer_File\venera-web
npm install
npm run build          # 先构建前端（写入 base-path.txt），再编译服务端
```

构建产物：

- `apps/web/dist/`（PWA，含 `base-path.txt` 与 `sw.js`）
- `apps/server/dist/`（服务端 JS）

> 子路径在**构建期**固定：`$env:VITE_BASE_PATH='/reader/'` 后再 `npm run build`。
> 服务端启动会校验 `dist/base-path.txt` 与 `PUBLIC_BASE_PATH` 是否一致，不一致直接拒绝启动。

---

## 3. 首次配置

```powershell
# 1) 生成密码哈希
npm run hash-password -- "你的密码"
# 输出：scrypt$16384$8$1$<salt>$<hash>

# 2) 复制配置
Copy-Item .env.example .env
notepad .env
```

`.env` 关键项：

```dotenv
AUTH_PASSWORD_HASH=scrypt$16384$8$1$...$...
PUBLIC_BASE_PATH=/reader/
DATA_DIR=D:\venera-web\data
LIBRARY_ROOTS=[{"id":"venera","label":"Venera 下载","path":"Z:\\www\\share\\personal_file\\sync\\manga\\venera_download","writable":true}]
VENERA_APPDATA_DIR=Z:\www\share\personal_file\sync\manga\com.github.wgh136.venera\files
IMPORT_DIRS=Z:\www\share\personal_file\sync\manga\com.github.wgh136.venera\files\comic_source
```

> 未配置任何密码时，服务会在 `DATA_DIR\initial-password.txt` 生成随机密码并在日志中提示。

---

## 4. 启动

```powershell
# 前台运行（调试用）
node --use-system-ca apps/server/dist/index.js

# 或读取 .env（PowerShell 7）
Get-Content .env | ForEach-Object {
  if ($_ -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$') {
    [Environment]::SetEnvironmentVariable($matches[1], $matches[2], 'Process')
  }
}
node --use-system-ca apps/server/dist/index.js
```

访问：

- 应用：`http://127.0.0.1:3000/reader/`
- 健康检查：`http://127.0.0.1:3000/healthz`

---

## 5. 注册为 Windows 服务（推荐）

### 5.1 NSSM（最简单）

```powershell
# 下载 nssm 后
nssm install VeneraWeb "C:\Program Files\nodejs\node.exe" "--use-system-ca D:\Customer_File\venera-web\apps\server\dist\index.js"
nssm set VeneraWeb AppDirectory "D:\Customer_File\venera-web"
nssm set VeneraWeb AppEnvironmentExtra DATA_DIR=D:\venera-web\data PUBLIC_BASE_PATH=/reader/
nssm set VeneraWeb Start SERVICE_AUTO_START
nssm set VeneraWeb AppStdout D:\venera-web\logs\out.log
nssm set VeneraWeb AppStderr D:\venera-web\logs\err.log
nssm start VeneraWeb
```

### 5.2 计划任务（无第三方工具）

```powershell
$action  = New-ScheduledTaskAction -Execute "C:\Program Files\nodejs\node.exe" `
           -Argument "--use-system-ca D:\Customer_File\venera-web\apps\server\dist\index.js" `
           -WorkingDirectory "D:\Customer_File\venera-web"
$trigger = New-ScheduledTaskTrigger -AtStartup
$settings = New-ScheduledTaskSettingsSet -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
Register-ScheduledTask -TaskName "VeneraWeb" -Action $action -Trigger $trigger -Settings $settings -RunLevel Highest
Start-ScheduledTask -TaskName "VeneraWeb"
```

### 5.3 端口占用与防火墙

```powershell
netstat -ano | findstr :3000
New-NetFirewallRule -DisplayName "VeneraWeb 3000" -Direction Inbound -LocalPort 3000 -Protocol TCP -Action Allow
```

---

## 6. 反向代理（可选）

### 6.1 Nginx for Windows

```nginx
server {
    listen 443 ssl;
    server_name comics.example.com;
    ssl_certificate     C:/nginx/certs/fullchain.pem;
    ssl_certificate_key C:/nginx/certs/privkey.pem;
    client_max_body_size 64m;

    # SSE 单独关闭缓冲
    location = /reader/api/events {
        proxy_pass http://127.0.0.1:3000/api/events;
        proxy_http_version 1.1;
        proxy_set_header Connection '';
        proxy_buffering off;
        proxy_read_timeout 3600s;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    location /reader/ {
        proxy_pass http://127.0.0.1:3000/;   # 末尾斜杠必须保留
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

> 服务端同时挂载了 `/api/*` 与 `/reader/api/*`，因此**不加反代也能用**；Cookie 默认 `Path=/`，两种方式都兼容。

### 6.2 IIS + ARR

1. 安装 URL Rewrite + ARR，开启 `Proxy → Enable proxy`。
2. 站点绑定证书，添加入站规则：
   - 匹配 `^reader/(.*)` → 重写到 `http://127.0.0.1:3000/{R:1}`
   - 服务器变量 `HTTP_X_FORWARDED_PROTO=https`
3. ARR 缓存关闭，`proxy timeout` ≥ 300s（SSE）。

---

## 7. 数据与备份

| 路径 | 内容 |
|---|---|
| `DATA_DIR\web.db` | 业务库（书架、进度、索引、任务、源元数据） |
| `DATA_DIR\sources\*.js` | 已导入的源脚本（含 `.bak`） |
| `DATA_DIR\venera-runtime\assets\database.db` | 源数据、源设置、Cookie |
| `DATA_DIR\cache\` | 缩略图/远程图缓存（可删） |
| `DATA_DIR\secret.key` | 媒体 URL 签名密钥（丢失只影响旧封面链接） |
| `Z:\...\venera_download` | 漫画文件（本服务只增不改，Venera 手机端可直接“从本地目录导入”） |

在线备份（服务运行中安全，WAL 模式）：

```powershell
sqlite3 D:\venera-web\data\web.db ".backup 'D:\backup\web-$(Get-Date -Format yyyyMMdd).db'"
```

冷备：停止服务后复制整个 `DATA_DIR`。

---

## 8. 与手机端 Venera 的兼容

- 下载目录结构与命名与 Venera 完全一致：`<清洗标题>/<章节ID>/<序号>.<ext>` + `cover.<ext>`，序号从 0 开始。
- Web 端下载完成的漫画会立即出现在「本地」页（服务自己扫描索引）。
- 手机端需要手动「从本地目录导入」才会出现在它的本地列表（本服务不写 `local.db`，避免双向同步损坏）。
- 每个漫画目录有隐藏标记文件 `.venera-web.json`（记录来源），用于重名去重与增量下载；不影响 Venera 识别。

---

## 9. 故障排查

| 现象 | 排查 |
|---|---|
| 启动报 `Cannot find module 'venera-runtime'` | 0.1.0 的已知缺陷（依赖按 cwd 解析）。升级到 **0.1.1+**；临时绕过：在 `start.cmd` 的 `cd /d "%~dp0"` 后加 `set "NODE_PATH=%~dp0app\node_modules"` |
| 启动报 `前端构建 base ... 不一致` | 用一致的 `VITE_BASE_PATH` 重新 `npm run build` |
| 页面 404 / 白屏 | 确认 `apps/web/dist/index.html` 存在；`GET /healthz` 是否 200 |
| 登录后仍 401 | 检查 `COOKIE_SECURE`（纯 http 需 `false`/`auto`）、Cookie Path、时钟 |
| 源搜索 `SOURCE_ERROR: fetch failed` | 服务器无法访问该站点（网络/代理）。设 `HTTPS_PROXY`，或确认站点可达 |
| `UNABLE_TO_VERIFY_LEAF_SIGNATURE` | 用 `node --use-system-ca` 或 `TLS_INSECURE=1` |
| 图片 401 签名失效 | `secret.key` 被删除/轮换，刷新页面重新签发 |
| `.7z` 打不开 | 安装 7-Zip 并设置 `SEVEN_ZIP_PATH` |
| SSE 进度不动 | 反代需关闭缓冲（见 §6.1） |
| 扫描很慢 | `Z:` 是网络盘；首次全量扫描 1300+ 本约 1 分钟，之后增量秒级 |

---

## 10. 升级

```powershell
Stop-ScheduledTask -TaskName "VeneraWeb"    # 或 nssm stop VeneraWeb
git pull
npm install
npm run build
Start-ScheduledTask -TaskName "VeneraWeb"
```

数据库迁移在启动时自动执行（`PRAGMA user_version`），失败会回滚并拒绝启动。
