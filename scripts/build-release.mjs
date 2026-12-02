/**
 * 构建「开箱即用」发布包（Windows x64，无需 npm install / npm run build）。
 *
 *   node scripts/build-release.mjs [--with-node-modules <已有 node_modules 路径>]
 *
 * 产物：
 *   release/venera-web-<version>-win-x64/          目录
 *   release/venera-web-<version>-win-x64.zip       压缩包（可直接分发）
 *
 * 说明：node_modules 只装运行时依赖（--omit=dev），其中 better-sqlite3 / sharp
 * 为原生模块，ABI 绑定构建时的 Node 大版本（见 README-RELEASE.txt）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8'));
const version = pkg.version;
const name = `venera-web-${version}-win-x64`;
const releaseDir = path.join(repo, 'release');
const stage = path.join(releaseDir, name);
const zipFile = path.join(releaseDir, `${name}.zip`);

const RUNTIME_DEPS = {
  '@fastify/cookie': '^11.0.2',
  '@fastify/multipart': '^9.0.3',
  '@fastify/static': '^8.1.1',
  'better-sqlite3': '^12.11.1',
  fastify: '^5.2.1',
  sharp: '^0.35.5',
  undici: '^7.30.3',
  'venera-runtime': '0.1.2',
  yauzl: '^3.2.0',
};

function sh(cmd, args, opts = {}) {
  console.log(`\n$ ${cmd} ${args.join(' ')}`);
  return execFileSync(cmd, args, { stdio: 'inherit', cwd: repo, shell: process.platform === 'win32', ...opts });
}

function rmrf(target) {
  fs.rmSync(target, { recursive: true, force: true });
}

function copyDir(from, to, filter) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const src = path.join(from, entry.name);
    const dst = path.join(to, entry.name);
    if (filter && !filter(src, entry)) continue;
    if (entry.isDirectory()) copyDir(src, dst, filter);
    else if (entry.isFile()) fs.copyFileSync(src, dst);
  }
}

function dirSize(dir) {
  let total = 0;
  const stack = [dir];
  while (stack.length) {
    const cur = stack.pop();
    for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else total += fs.statSync(full).size;
    }
  }
  return total;
}

/* ------------------------------ 1. 构建 ------------------------------ */

sh('npm', ['run', 'build', '--workspace', 'apps/web']);
sh('npm', ['run', 'build', '--workspace', 'apps/server']);

/* ------------------------------ 2. 目录 ------------------------------ */

rmrf(stage);
fs.mkdirSync(stage, { recursive: true });

copyDir(path.join(repo, 'apps', 'server', 'dist'), path.join(stage, 'app', 'server'));
fs.writeFileSync(
  path.join(stage, 'app', 'server', 'package.json'),
  `${JSON.stringify({ name: '@venera-web/server', version, private: true, main: 'index.js' }, null, 2)}\n`,
  'utf8',
);
copyDir(path.join(repo, 'apps', 'web', 'dist'), path.join(stage, 'app', 'web', 'dist'));

// 根 package.json：供服务端识别应用根目录（data 默认位置）
fs.writeFileSync(
  path.join(stage, 'package.json'),
  `${JSON.stringify(
    {
      name: 'venera-web',
      version,
      private: true,
      description: 'Venera Web 发布包（预构建，无需 npm install / build）',
      license: 'AGPL-3.0-or-later',
      main: 'app/server/index.js',
    },
    null,
    2,
  )}\n`,
  'utf8',
);

/* --------------------------- 3. node_modules --------------------------- */

const nmTarget = path.join(stage, 'app', 'node_modules');
const presetIdx = process.argv.indexOf('--with-node-modules');
const preset = presetIdx > 0 ? process.argv[presetIdx + 1] : null;
if (preset && fs.existsSync(path.join(preset, 'better-sqlite3'))) {
  console.log(`\n复制运行时依赖：${preset}`);
  copyDir(preset, nmTarget, (src) => !src.endsWith(`${path.sep}.bin`));
} else {
  const installDir = path.join(releaseDir, '.install');
  rmrf(installDir);
  fs.mkdirSync(installDir, { recursive: true });
  fs.writeFileSync(
    path.join(installDir, 'package.json'),
    `${JSON.stringify({ name: 'venera-web-runtime-deps', private: true, dependencies: RUNTIME_DEPS }, null, 2)}\n`,
    'utf8',
  );
  console.log('\n安装运行时依赖（npm install --omit=dev，约 2–5 分钟）…');
  execFileSync('npm', ['install', '--omit=dev', '--no-audit', '--no-fund'], {
    cwd: installDir,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  copyDir(path.join(installDir, 'node_modules'), nmTarget, (src) => !src.endsWith(`${path.sep}.bin`));
  rmrf(installDir);
}

/* ------------------------- 3.5 内置 Node 运行时 ------------------------- */

/**
 * 把与当前构建环境同版本的官方 Node（win-x64）打进 runtime/ 目录：
 * - 版本必须与本机 node 完全一致，否则 better-sqlite3 / sharp 的 ABI 会不匹配
 * - 从 nodejs.org 下载 zip，并用官方 SHASUMS256.txt 校验
 * - 可用 --node-exe <路径> 直接指定已有 node.exe（离线场景）
 */
async function ensureNodeRuntime(stage) {
  const ver = process.version; // v26.13.0
  const runtimeDir = path.join(stage, 'runtime');
  fs.mkdirSync(runtimeDir, { recursive: true });

  const exeIdx = process.argv.indexOf('--node-exe');
  const localExe = exeIdx > 0 ? process.argv[exeIdx + 1] : null;
  const targetExe = path.join(runtimeDir, 'node.exe');

  if (localExe) {
    if (!fs.existsSync(localExe)) throw new Error(`--node-exe 不存在：${localExe}`);
    fs.copyFileSync(localExe, targetExe);
    console.log(`\n内置 Node 运行时：复制 ${localExe}`);
  } else {
    const cache = path.join(repo, 'tmp', 'node-runtime', ver);
    const cachedExe = path.join(cache, 'node.exe');
    if (!fs.existsSync(cachedExe)) {
      fs.mkdirSync(cache, { recursive: true });
      const file = `node-${ver}-win-x64.zip`;
      const base = `https://nodejs.org/dist/${ver}`;
      console.log(`\n下载官方 Node ${ver}（win-x64）…`);
      const sums = await (await fetch(`${base}/SHASUMS256.txt`)).text();
      const line = sums.split('\n').find((l) => l.trim().endsWith(file));
      if (!line) throw new Error(`SHASUMS256.txt 中未找到 ${file}`);
      const expected = line.split(/\s+/)[0].trim();
      const res = await fetch(`${base}/${file}`);
      if (!res.ok) throw new Error(`下载失败：HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      const crypto = await import('node:crypto');
      const actual = crypto.createHash('sha256').update(buf).digest('hex');
      if (actual !== expected) throw new Error(`Node 压缩包校验失败：${actual} != ${expected}`);
      const archive = path.join(cache, file);
      fs.writeFileSync(archive, buf);
      console.log('校验通过，解压 node.exe …');
      execFileSync('tar', ['-xf', archive, '-C', cache], { stdio: 'inherit' });
      const inner = path.join(cache, `node-${ver}-win-x64`);
      fs.copyFileSync(path.join(inner, 'node.exe'), cachedExe);
      fs.copyFileSync(path.join(inner, 'LICENSE'), path.join(cache, 'LICENSE-NODE.txt'));
      fs.rmSync(inner, { recursive: true, force: true });
      fs.rmSync(archive, { force: true });
    }
    fs.copyFileSync(cachedExe, targetExe);
    fs.copyFileSync(path.join(cache, 'LICENSE-NODE.txt'), path.join(runtimeDir, 'LICENSE-NODE.txt'));
    console.log(`\n内置 Node 运行时：${ver} (${(fs.statSync(targetExe).size / 1024 / 1024).toFixed(1)} MB)`);
  }

  fs.writeFileSync(
    path.join(runtimeDir, 'README.txt'),
    [
      `Venera Web 内置 Node.js 运行时`,
      ``,
      `版本：${ver}（Windows x64，官方构建，MIT 许可，见 LICENSE-NODE.txt）`,
      `启动脚本会优先使用本目录的 node.exe，因此目标机无需安装 Node.js。`,
      ``,
      `如需换成其它版本（例如目标机要求 LTS），把同大版本的 node.exe 放到本目录即可；`,
      `版本跨大版本时还需在 app 目录执行： npm rebuild better-sqlite3 sharp`,
      ``,
    ].join('\r\n'),
    'utf8',
  );
}

await ensureNodeRuntime(stage);

/* ------------------------------ 4. 脚本 ------------------------------ */

const startCmd = `@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
set "NODE_PATH=%~dp0app\\node_modules"

if not exist ".env" (
  echo [WARN] .env not found - running with defaults.
  echo        First run writes a random password to data\\initial-password.txt
  echo        Recommended: copy .env.example to .env and set AUTH_PASSWORD_HASH + LIBRARY_ROOTS
  echo.
)

set "NODE_EXE=runtime\\node.exe"
if not exist "%NODE_EXE%" set "NODE_EXE=node"

"%NODE_EXE%" -v >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js runtime not found: runtime\\node.exe is missing and PATH has no node.
  echo         Re-extract the full release package, or install Node.js 22+: https://nodejs.org/
  pause
  exit /b 1
)

echo Starting Venera Web ...
"%NODE_EXE%" --use-system-ca -e "" >nul 2>nul
if errorlevel 1 (
  "%NODE_EXE%" "app\\server\\index.js"
) else (
  "%NODE_EXE%" --use-system-ca "app\\server\\index.js"
)
echo.
echo Server exited (code %errorlevel%)
pause
`;
fs.writeFileSync(path.join(stage, 'start.cmd'), startCmd.replace(/\n/g, '\r\n'), 'utf8');

const startPs1 = `# 启动 Venera Web（PowerShell）
# 用法：右键「使用 PowerShell 运行」，或在终端执行 .\\start.ps1
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$env:NODE_PATH = Join-Path $PSScriptRoot 'app\\node_modules'

if (-not (Test-Path .env)) {
  Write-Warning '未找到 .env，将使用默认配置（首次启动生成随机密码到 data\\initial-password.txt）'
}

$nodeExe = Join-Path $PSScriptRoot 'runtime\\node.exe'
if (-not (Test-Path $nodeExe)) {
  $cmd = Get-Command node -ErrorAction SilentlyContinue
  if (-not $cmd) { throw '未找到 Node.js 运行时（runtime\\node.exe 缺失，且 PATH 中没有 node）' }
  $nodeExe = $cmd.Source
}

$nodeArgs = @()
try {
  & $nodeExe --use-system-ca -e "" 2>$null | Out-Null
  if ($LASTEXITCODE -eq 0) { $nodeArgs += '--use-system-ca' }
} catch { }

Write-Host "启动 Venera Web ...（$nodeExe）" -ForegroundColor Cyan
& $nodeExe @nodeArgs 'app/server/index.js'
`;
fs.writeFileSync(path.join(stage, 'start.ps1'), '\uFEFF' + startPs1.replace(/\n/g, '\r\n'), 'utf8');

const servicePs1 = `# 注册为 Windows 计划任务（开机自启，崩溃自动重启）
# 以管理员身份运行： powershell -ExecutionPolicy Bypass -File .\\register-service.ps1
param([string]$TaskName = 'VeneraWeb')

$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$bundled = Join-Path $root 'runtime\\node.exe'
$node = if (Test-Path $bundled) { $bundled } else { (Get-Command node).Source }
$arg = '--use-system-ca "' + (Join-Path $root 'app\server\index.js') + '"'

$action   = New-ScheduledTaskAction -Execute $node -Argument $arg -WorkingDirectory $root
$trigger  = New-ScheduledTaskTrigger -AtStartup
$settings = New-ScheduledTaskSettingsSet -RestartCount 5 -RestartInterval (New-TimeSpan -Minutes 1) -StartWhenAvailable

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -RunLevel Highest -Force | Out-Null
Start-ScheduledTask -TaskName $TaskName
Write-Host "已注册计划任务 $TaskName 并启动。日志见 data 目录，健康检查 http://127.0.0.1:3000/healthz" -ForegroundColor Green
`;
fs.writeFileSync(path.join(stage, 'register-service.ps1'), '\uFEFF' + servicePs1.replace(/\n/g, '\r\n'), 'utf8');

const stopPs1 = `# 停止已注册的计划任务
param([string]$TaskName = 'VeneraWeb')
Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
Write-Host "已停止 $TaskName"
`;
fs.writeFileSync(path.join(stage, 'stop-service.ps1'), '\uFEFF' + stopPs1.replace(/\n/g, '\r\n'), 'utf8');

/* ------------------------------ 5. 配置 ------------------------------ */

const envExample = `# ===== Venera Web 发布包配置 =====
# 复制本文件为 .env 后修改；.env 与 start.cmd 放在同一目录。
# 相对路径以「启动时的工作目录」为准（start.cmd 会先 cd 到本目录）。

# --- 登录密码（三选一，至少填一个） ---
# 推荐：在任意有 Node 的机器上生成哈希
#   node -e "const c=require('crypto');const s=c.randomBytes(16);const h=c.scryptSync('你的密码',s,32,{N:16384,r:8,p:1});console.log('scrypt$16384$8$1$'+s.toString('base64')+'$'+h.toString('base64'))"
AUTH_PASSWORD_HASH=
# 或者明文（仅内网调试，启动时会哈希）
# AUTH_PASSWORD=
# 或者从文件读取哈希
# AUTH_PASSWORD_HASH_FILE=

# --- 站点 ---
PUBLIC_BASE_PATH=/reader/
PORT=3000
HOST=0.0.0.0
# 纯 http 访问设 false；走 https 反代用 auto
COOKIE_SECURE=false
COOKIE_PATH=/
TRUST_PROXY=true

# --- 数据 ---
DATA_DIR=data

# --- 本地漫画根目录（JSON 数组；writable=true 的根可作为下载目标） ---
# 例：LIBRARY_ROOTS=[{"id":"venera","label":"Venera 下载","path":"Z:\\\\manga\\\\venera_download","writable":true}]
LIBRARY_ROOTS=[]
DOWNLOAD_ROOT_ID=venera

# --- 从 Venera 手机端数据导入源（只读，可选） ---
# VENERA_APPDATA_DIR=
# IMPORT_DIRS=

# --- 运行时 ---
SOURCE_TIMEOUT_MS=30000
DOWNLOAD_CONCURRENCY=4
IMAGE_CACHE_MB=2048
SCAN_ON_START=1
LOG_LEVEL=info

# --- 网络（可选） ---
# HTTPS_PROXY=http://127.0.0.1:7890
# TLS_INSECURE=0
ALLOW_PRIVATE_FETCH=0
`;
fs.writeFileSync(path.join(stage, '.env.example'), envExample.replace(/\n/g, '\r\n'), 'utf8');

// 附一份 .env（默认端口/路径，密码留空 → 首启生成随机密码）
const envDefault = envExample
  .split('\n')
  .filter((line) => !line.startsWith('#'))
  .map((line) => line)
  .join('\n');
fs.writeFileSync(path.join(stage, '.env'), `${envDefault}\n`, 'utf8');

/* --------------------- 5.5 密码哈希工具 / 文档 --------------------- */

const hashCmd = [
  '@echo off',
  'chcp 65001 >nul',
  'setlocal',
  'cd /d "%~dp0"',
  'set "NODE_EXE=runtime\\node.exe"',
  'if not exist "%NODE_EXE%" set "NODE_EXE=node"',
  'if "%~1"=="" (',
  '  echo 用法： hash-password.cmd "你的密码"',
  '  echo 输出可直接填入 .env 的 AUTH_PASSWORD_HASH=',
  '  pause',
  '  exit /b 1',
  ')',
  '"%NODE_EXE%" "app\\server\\tools\\hash-password.js" %*',
  'pause',
  '',
].join('\r\n');
fs.writeFileSync(path.join(stage, 'hash-password.cmd'), hashCmd, 'utf8');

const docsDir = path.join(repo, 'docs');
if (fs.existsSync(docsDir)) {
  const outDocs = path.join(stage, 'docs');
  fs.mkdirSync(outDocs, { recursive: true });
  for (const entry of fs.readdirSync(docsDir, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith('.md')) {
      fs.copyFileSync(path.join(docsDir, entry.name), path.join(outDocs, entry.name));
    }
  }
}

/* ------------------------------ 6. 说明 ------------------------------ */

const readme = `Venera Web ${version} · Windows x64 发布包（预构建，无需 npm install / npm run build）
================================================================================

一、快速开始
------------
1. 解压到任意目录（例如 D:\\venera-web）
   —— 包内已带 Node.js 运行时（runtime\\node.exe），**无需安装 Node.js**，也无需 npm
2. 双击 hash-password.cmd "你的密码" → 把输出的 scrypt$... 填进 .env 的 AUTH_PASSWORD_HASH
   （不填也能启动：首次启动会生成随机密码写到 data\\initial-password.txt）
3. 编辑 .env，至少设置 LIBRARY_ROOTS（本地漫画根目录）
4. 双击 start.cmd（或在 PowerShell 里执行 .\\start.ps1）
5. 浏览器打开： http://127.0.0.1:3000/reader/
   - 子路径由 .env 的 PUBLIC_BASE_PATH 决定（默认 /reader/）
   - 健康检查： http://127.0.0.1:3000/healthz

二、必改配置（.env）
--------------------
- AUTH_PASSWORD_HASH  登录密码哈希（用 hash-password.cmd 生成）
- LIBRARY_ROOTS       本地漫画根目录，例如：
    LIBRARY_ROOTS=[{"id":"venera","label":"Venera 下载","path":"Z:\\\\manga\\\\venera_download","writable":true}]
- PORT / PUBLIC_BASE_PATH  端口与浏览器可见前缀
修改后重启 start.cmd 生效。

三、目录结构
------------
  runtime\\node.exe    内置 Node.js 运行时（启动脚本优先使用它）
  app\\server\\        服务端（已编译）
  app\\web\\dist\\     前端 PWA（已构建）
  app\\node_modules\\  运行时依赖（已安装，含 better-sqlite3 / sharp 原生模块）
  data\\              运行数据（首次启动自动创建）：web.db、sources\\、cache\\、secret.key、
                      venera-runtime\\（源数据与 Cookie）
  .env / .env.example 配置
  start.cmd / start.ps1        启动
  hash-password.cmd            生成 AUTH_PASSWORD_HASH
  docs\\                        部署与验收文档
  register-service.ps1         注册为计划任务（开机自启，需管理员）
  stop-service.ps1             停止计划任务

四、Node 运行时与原生模块
-------------------------
本包内置官方 Node.js ${process.version}（win-x64，MIT，见 runtime\\LICENSE-NODE.txt），
start.cmd / start.ps1 / register-service.ps1 都会优先调用 runtime\\node.exe。
- 想换版本：把目标版本的 node.exe 放进 runtime\\ 覆盖即可（同大版本 ABI 一致）。
- 跨大版本时，better-sqlite3 与 sharp 需重编： cd app && npm rebuild better-sqlite3 sharp
- 症状：启动报 NODE_MODULE_VERSION 不匹配 → 用同版本 node.exe，或执行上面的 rebuild。
- 若系统 PATH 里也有 node，本包不会用它（除非删除 runtime\\node.exe）。

五、反向代理（可选）
--------------------
服务端同时监听 /api/* 与 /reader/api/*，因此「直连」与「Nginx/IIS 剥离前缀」两种部署都可用。
Nginx 示例：
  location /reader/ { proxy_pass http://127.0.0.1:3000/; proxy_set_header Host $host;
                      proxy_set_header X-Forwarded-Proto $scheme; }
  location = /reader/api/events { proxy_pass http://127.0.0.1:3000/api/events;
                      proxy_buffering off; proxy_read_timeout 3600s; }
走 https 时把 .env 的 COOKIE_SECURE 改为 auto。

六、HTTPS 源站证书
------------------
本包的 start.cmd 会优先使用 node --use-system-ca（信任系统证书库），
适用于企业代理/杀软替换证书的环境。若仍报 UNABLE_TO_VERIFY_LEAF_SIGNATURE，
可在 .env 中设 TLS_INSECURE=1（仅内网自签环境）。

七、数据备份
------------
停止服务后复制整个 data 目录即可（web.db 为业务库，sources\\ 为源脚本，
venera-runtime\\ 为源数据与 Cookie，secret.key 用于媒体链接签名）。
运行中备份：sqlite3 data\\web.db ".backup 'backup.db'"

八、许可
--------
AGPL-3.0-or-later（见 LICENSE）。通过 venera-runtime（GPL-3.0）执行用户自行导入的源脚本，
本包不附带任何源脚本。

项目主页： https://github.com/bangbang23333/venera-web
`;
fs.writeFileSync(path.join(stage, 'README-RELEASE.txt'), '\uFEFF' + readme.replace(/\n/g, '\r\n'), 'utf8');

fs.copyFileSync(path.join(repo, 'LICENSE'), path.join(stage, 'LICENSE'));
fs.mkdirSync(path.join(stage, 'data'), { recursive: true });
fs.writeFileSync(
  path.join(stage, 'data', 'README.txt'),
  'Venera Web 运行数据目录：web.db（业务库）、sources（源脚本）、cache（图片缓存）、venera-runtime（源数据/Cookie）、secret.key\r\n',
  'utf8',
);

/* ------------------------------ 7. 打包 ------------------------------ */

if (fs.existsSync(zipFile)) fs.unlinkSync(zipFile);
console.log('\n打包 zip（bsdtar）…');
execFileSync('tar', ['-a', '-c', '-f', zipFile, '-C', releaseDir, name], { stdio: 'inherit' });

const size = dirSize(stage);
console.log('\n================ 发布包完成 ================');
console.log(`目录：${stage}`);
console.log(`压缩：${zipFile}`);
console.log(`体积：${(size / 1024 / 1024).toFixed(1)} MB（解压后）/ ${(fs.statSync(zipFile).size / 1024 / 1024).toFixed(1)} MB（zip）`);
