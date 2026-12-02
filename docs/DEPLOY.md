# Venera Web · 部署配置（v0.1）

目标形态：**一个 Node 进程 + Nginx 子路径反代**；Docker 可选。

> **当前实际部署形态是 Windows Server 单机、无 Docker**，请以 [WINDOWS.md](WINDOWS.md) 为准。
> 本文件保留为 Nginx/Docker/systemd 的通用参考。默认外部路径 `/reader/`；服务端同时挂载 `/api/*` 与 `/reader/api/*`，直连也可用。

---

## 1. 环境变量

| 变量 | 必填 | 默认 | 说明 |
|---|---|---|---|
| `AUTH_PASSWORD_HASH` | 是 | — | scrypt 哈希，格式 `scrypt$N$r$p$salt_b64$hash_b64`；用 `npm run hash-password` 生成 |
| `AUTH_PASSWORD_HASH_FILE` | 否 | — | 从文件读取哈希（Docker secret 场景），优先于上者 |
| `PUBLIC_BASE_PATH` | 否 | `/reader/` | 浏览器可见前缀，**必须与前端构建 base 一致**；用于 Cookie Path 与登录跳转 |
| `COOKIE_SECURE` | 否 | `auto` | `auto` 按 `X-Forwarded-Proto`；`true` 强制；`false` 关闭（仅本地 http 调试） |
| `SESSION_TTL_DAYS` | 否 | `30` | 会话有效期（滑动续期） |
| `DATA_DIR` | 否 | `/data` | 业务库、源脚本、缓存、运行时库、`secret.key` |
| `LIBRARY_ROOTS` | 否 | `[]` | 首次启动时写入 `library_roots` 的 JSON 数组，见下 |
| `VENERA_APPDATA_DIR` | 否 | — | Venera 应用数据目录（只读），用于导入源/账号/Cookie（Q9） |
| `IMPORT_DIRS` | 否 | — | 允许“从目录导入源”的白名单（`:` 分隔） |
| `IMAGE_CACHE_MB` | 否 | `2048` | 缩略图/远程图缓存上限 |
| `DOWNLOAD_CONCURRENCY` | 否 | `4` | 单任务内图片并发（1–8） |
| `SOURCE_TIMEOUT_MS` | 否 | `30000` | 单次源调用超时 |
| `ALLOW_PRIVATE_FETCH` | 否 | `0` | 允许图片代理访问私网（局域网源才开） |
| `TRUST_PROXY` | 否 | `true` | 是否信任 `X-Forwarded-*`（Nginx 直连时 true） |
| `LOG_LEVEL` | 否 | `info` | pino 级别 |
| `TZ` | 否 | `Asia/Shanghai` | 容器时区 |
| `PORT` / `HOST` | 否 | `3000` / `0.0.0.0` | 监听地址 |

`LIBRARY_ROOTS` 示例（仅首次启动写入；之后以设置页/DB 为准）：

```json
[{"id":"venera","label":"Venera 下载","path":"/library","writable":true}]
```

生成密码哈希：

```bash
npm run hash-password -- "your-password"
# scrypt$16384$8$1$<salt>$<hash>
```

> 哈希只在启动时读取；修改后需重启。密码错输限流在内存中，重启清零。

---

## 2. Nginx（HTTPS + 子路径）

```nginx
# /etc/nginx/conf.d/venera-web.conf

server {
    listen 443 ssl http2;
    server_name comics.example.com;

    ssl_certificate     /etc/letsencrypt/live/comics.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/comics.example.com/privkey.pem;

    client_max_body_size 64m;

    # 安全头
    add_header X-Content-Type-Options nosniff always;
    add_header X-Frame-Options DENY always;
    add_header Referrer-Policy no-referrer always;
    add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;
    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;

    # 访问 /reader 自动补斜杠
    location = /reader {
        return 301 /reader/;
    }

    # SSE：必须关闭缓冲，且不能走 /reader/ 的通用 location
    location = /reader/api/events {
        proxy_pass http://127.0.0.1:3000/api/events;
        proxy_http_version 1.1;
        proxy_set_header Connection '';
        proxy_buffering off;
        proxy_cache off;
        proxy_read_timeout 3600s;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    # 其余全部：剥离 /reader/ 前缀
    location /reader/ {
        proxy_pass http://127.0.0.1:3000/;   # 末尾斜杠必须保留
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-Prefix /reader;
        proxy_read_timeout 120s;
        proxy_send_timeout 120s;
    }
}

server {
    listen 80;
    server_name comics.example.com;
    return 301 https://$host$request_uri;
}
```

要点：

- `proxy_pass` **必须带尾斜杠**，否则 `/reader/api/x` 会变成 `/reader/api/x` 而不是 `/api/x`。
- Cookie 的 `Path` 由后端按 `PUBLIC_BASE_PATH` 设置（`/reader`）；不要用 `proxy_cookie_path` 重复改写。若后端只能设 `Path=/`，则改为 `proxy_cookie_path / /reader;`（二选一）。
- SSE 单独 location，避免 `proxy_buffering on` 导致事件延迟。
- 静态资源（`/assets/*`）由 Node 提供并带 `immutable` 缓存头，Nginx 无需额外 cache。
- 若前面还有 CDN，请关闭对 `/reader/api/*` 的缓存。

---

## 3. Docker Compose

`docker/docker-compose.yml`（下列文件放在 `docker/`，命令也在 `docker/` 目录执行）：

```yaml
services:
  reader:
    build:
      context: ..
      dockerfile: docker/Dockerfile
      args:
        VITE_BASE_PATH: "/reader/"
    image: venera-web:latest
    restart: unless-stopped
    user: "1000:1000"          # 需与宿主机下载目录属主一致
    env_file: .env
    ports:
      - "127.0.0.1:3000:3000"  # 仅本机，Nginx 在外层
    volumes:
      - ./data:/data
      - /srv/venera/local:/library:rw        # Venera 下载目录（同步目录）
      - /srv/venera/appdata:/venera-appdata:ro
    healthcheck:
      test: ["CMD", "node", "-e", "fetch('http://127.0.0.1:3000/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
      interval: 30s
      timeout: 5s
      retries: 3
      start_period: 20s
```

`.env` 示例：

```dotenv
AUTH_PASSWORD_HASH=scrypt$16384$8$1$....$....
PUBLIC_BASE_PATH=/reader/
COOKIE_SECURE=auto
DATA_DIR=/data
LIBRARY_ROOTS=[{"id":"venera","label":"Venera 下载","path":"/library","writable":true}]
VENERA_APPDATA_DIR=/venera-appdata
IMPORT_DIRS=/venera-appdata/comic_source
IMAGE_CACHE_MB=2048
TZ=Asia/Shanghai
```

`docker/Dockerfile`（多阶段）：

```dockerfile
# ---- 构建（共享包 + 后端 + 前端）----
FROM node:22-bookworm-slim AS build
WORKDIR /app
ARG VITE_BASE_PATH=/reader/
ENV VITE_BASE_PATH=${VITE_BASE_PATH}
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
 && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN npm ci
COPY . .
RUN npm run build -w @venera-web/shared \
 && npm run build -w @venera-web/server \
 && npm run build -w @venera-web/web

# ---- 生产依赖 ----
FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN npm ci --omit=dev

# ---- 运行 ----
FROM node:22-bookworm-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends p7zip-full ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/packages/shared/dist ./packages/shared/dist
COPY --from=build /app/apps/server/dist ./apps/server/dist
COPY --from=build /app/apps/web/dist ./apps/web/dist
COPY package.json ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/server/package.json ./apps/server/
RUN mkdir -p /data && chown -R node:node /data
USER node
EXPOSE 3000
CMD ["node", "apps/server/dist/index.js"]
```

> `npm ci` 在 workspace 下会把依赖提升到根 `node_modules`；若某些包被嵌套安装（如原生模块），在构建日志里确认并在 `runtime` 阶段补 `COPY`。`packages/shared` 以 workspace 符号链接存在，复制其 `package.json` 与 `dist` 后即可被 `apps/server` 解析。
>
> 若目标机是 ARM 且 `sharp`/`better-sqlite3` 无预编译，`build` 阶段已带 `python3 make g++` 可兜底编译（首次构建较慢）。构建完成后自检：
>
> ```bash
> docker run --rm venera-web node -e "require('sharp');require('better-sqlite3');console.log('native ok')"
> ```

---

## 4. 非 Docker（systemd）

```bash
sudo useradd -r -m -d /opt/venera-web -s /usr/sbin/nologin reader
sudo -u reader git clone <repo> /opt/venera-web
cd /opt/venera-web
sudo -u reader npm ci
sudo -u reader npm run build
sudo mkdir -p /var/lib/venera-web && sudo chown reader:reader /var/lib/venera-web
```

`/etc/venera-web.env`（权限 600，属主 root）：

```dotenv
NODE_ENV=production
AUTH_PASSWORD_HASH=scrypt$...
PUBLIC_BASE_PATH=/reader/
DATA_DIR=/var/lib/venera-web
LIBRARY_ROOTS=[{"id":"venera","label":"Venera 下载","path":"/srv/venera/local","writable":true}]
```

`/etc/systemd/system/venera-web.service`：

```ini
[Unit]
Description=Venera Web
After=network.target

[Service]
User=reader
Group=reader
WorkingDirectory=/opt/venera-web
EnvironmentFile=/etc/venera-web.env
ExecStart=/usr/bin/node apps/server/dist/index.js
Restart=always
RestartSec=3
UMask=0002
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ReadWritePaths=/var/lib/venera-web /srv/venera/local
ProtectHome=true

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now venera-web
sudo systemctl status venera-web
```

> 非 Docker 需要系统安装 `p7zip`（7z/cb7 支持）。没有 7z 时，`7z/cb7` 会返回 `UNSUPPORTED_ARCHIVE` 并提示，其余功能不受影响。

---

## 5. 权限与同步工具

- 容器/服务用户必须对 `writable=1` 的根目录有读写权限（下载、建目录、改名）。
- 同步工具（Syncthing/rsync/Nextcloud）与 Web 服务同时写同一目录时：
  - Web 端只写“新漫画目录 + 缺失章节文件”，已存在文件不覆盖；
  - 写入用 `.part-*` + rename，避免同步到半文件；
  - 强烈建议确认同步方向（Q1）。双向同步 SQLite 文件（`local.db`）有损坏风险，默认不写。
- 建议 `umask 002`，组权限共享；容器内 `user: "1000:1000"` 与宿主机属主一致。

---

## 6. 子路径自检清单

1. 构建时 `VITE_BASE_PATH=/reader/`，产物 `apps/web/dist/base-path.txt` 内容为 `/reader/`。
2. 运行时 `PUBLIC_BASE_PATH=/reader/`，与上者一致；不一致服务拒绝启动（日志明确提示）。
3. Nginx `location /reader/` + `proxy_pass .../`（尾斜杠）。
4. `location = /reader` 301 到 `/reader/`。
5. 浏览器地址栏输入 `/reader`、`/reader/`、`/reader/comic?source=…` 均正常。
6. 登录响应 `Set-Cookie` 的 `Path=/reader`，`Secure`（HTTPS）。
7. `/reader/manifest.webmanifest` 中 `start_url`、`scope`、`id` 均为 `/reader/`。
8. `/reader/sw.js` 注册 scope 为 `/reader/`；DevTools → Application → Service Workers 无 “scope 不匹配” 警告。
9. 刷新深链接不 404；`/reader/api/events` 在 Network 中为 `text/event-stream` 且不缓冲。
10. PWA 安装后从桌面启动，URL 仍在 `/reader/`，离线打开显示外壳。

---

## 7. 升级、备份、回滚

```bash
# 备份
sqlite3 ./data/web.db ".backup './backup/web-$(date +%F).db'"
tar czf backup-$(date +%F).tgz -C ./data web.db venera-runtime sources secret.key

# 升级
git pull
docker compose build && docker compose up -d
# 启动时自动执行 DB 迁移；失败会拒绝启动并保留旧库

# 回滚
docker compose down
git checkout <previous-tag>
docker compose build && docker compose up -d
# 若迁移不可逆，恢复备份 web.db
```

保留策略：已完成下载任务 30 天；日志按大小轮转（`logs/`，默认 10 MB × 3）。

---

## 8. 常见故障

| 现象 | 排查 |
|---|---|
| 页面 404 / 白屏，资源路径为 `/assets/...` | 构建 base 未设置或 Nginx 未剥离前缀 |
| 登录成功但立刻 401 | Cookie `Path` 与访问路径不一致；HTTPS 下 `Secure` 未设置；`TRUST_PROXY` 未开导致 `X-Forwarded-Proto` 未识别 |
| 登录页 302 循环 | 浏览器缓存了旧 SW；DevTools 注销 SW 后重试；检查 `navigateFallbackDenylist` 是否包含 `/api/` |
| PWA 无法安装 | manifest MIME 非 `application/manifest+json`；`start_url` 不在 scope 内；非 HTTPS |
| SSE 无事件 | Nginx 缓冲未关；代理超时；浏览器多标签页超过连接数（HTTP/1.1 限制 6 个） |
| `better-sqlite3` 报 `NODE_MODULE_VERSION` | 容器内外 Node 版本不一致；重建镜像，不要复用宿主 `node_modules` |
| 下载目录 permission denied | 容器 UID 与目录属主不一致；`user:` 或 `chown` |
| 7z/cb7 打不开 | 未安装 `p7zip-full`；`7z` 不在 PATH |
| 源导入报 `minAppVersion` | 源要求高于 1.6.3；升级 `venera-runtime`/等待源更新 |
| 封面裂图 | 源站防盗链/需要 Cookie；查看 `/api/system/logs` 与源错误 |

---

## 9. 安全基线

- 仅监听 `127.0.0.1:3000`（或容器内网），不直接暴露公网。
- 强制 HTTPS；HSTS；`Secure` Cookie。
- 登录限流 + 固定失败延迟；不返回“用户不存在”类细节（单用户密码模式）。
- 所有文件访问经 `PATH_OUTSIDE_ROOT` 校验；媒体接口不接受路径参数。
- 源脚本仅信任来源，导入有确认提示；`DATA_DIR/sources` 权限 600。
- 图片代理限制协议与私网地址；HMAC 签名 URL。
- 后端统一设置 CSP（`default-src 'self'; img-src 'self' data: blob:; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; worker-src 'self'; manifest-src 'self'; frame-ancestors 'none'`）；如用 Nginx 覆盖，注意不要与后端重复。
- 依赖审计：`npm audit`；镜像每月重建一次。
