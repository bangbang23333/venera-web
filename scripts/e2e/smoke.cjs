/**
 * 端到端冒烟：真实登录 → 本地库 → 阅读器 → 各页面渲染 → PWA 注册。
 *
 * 前置：
 *   1. 已构建并启动服务（默认 http://127.0.0.1:3210/reader/）
 *   2. 本地库已扫描（LIBRARY_ROOTS 指向真实漫画目录）
 *   3. 需要 Edge/Chrome：设置 E2E_BROWSER 指向可执行文件
 *
 * 用法：
 *   node scripts/e2e/smoke.cjs
 *   E2E_BASE=http://127.0.0.1:3000/reader/ E2E_PASSWORD=你的密码 node scripts/e2e/smoke.cjs
 */
const { chromium } = require('playwright-core');
const fs = require('fs');
const path = require('path');

const BASE = process.env.E2E_BASE || 'http://127.0.0.1:3210/reader/';
const PASSWORD = process.env.E2E_PASSWORD || 'test1234';
const BROWSER =
  process.env.E2E_BROWSER ||
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe' ||
  '/usr/bin/google-chrome';
const OUT = path.resolve(process.env.E2E_OUT || path.join(__dirname, '../../tmp/e2e-out'));
fs.mkdirSync(OUT, { recursive: true });

const results = [];
function log(step, ok, detail = '') {
  results.push({ step, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${step}${detail ? ' :: ' + detail : ''}`);
}

async function main() {
  const browser = await chromium.launch({ executablePath: BROWSER, headless: true, args: ['--no-sandbox'] });
  const context = await browser.newContext({ viewport: { width: 420, height: 900 }, locale: 'zh-CN' });
  const page = await context.newPage();
  const consoleErrors = [];
  const badResponses = [];
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  });
  page.on('pageerror', (e) => consoleErrors.push('pageerror: ' + e.message));
  page.on('response', (r) => {
    if (r.status() >= 400) badResponses.push(`${r.status()} ${r.url()}`);
  });

  await page.goto(BASE, { waitUntil: 'networkidle' });
  log('未登录跳转登录页', page.url().includes('/login'), page.url());

  await page.locator('input[type="password"]').first().fill(PASSWORD);
  await page.getByRole('button', { name: /登录|登錄|Login/ }).first().click();
  await page.waitForTimeout(2500);
  log('登录成功', !page.url().includes('/login'), page.url());

  await page.goto(BASE + 'local', { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);
  const cards = await page.locator('a[href*="local/"]').count();
  log('本地列表渲染', cards > 0, `卡片=${cards}`);
  await page.screenshot({ path: path.join(OUT, 'local.png') });

  if (cards > 0) {
    await page.locator('a[href*="local/"]').first().click();
    await page.waitForTimeout(1800);
    log('本地详情', /\/local\/\d+/.test(page.url()), page.url());

    const startBtn = page.getByText('开始阅读', { exact: false }).first();
    if (await startBtn.count()) {
      await startBtn.click();
      await page.waitForTimeout(3000);
      const img = await page.evaluate(() => {
        const list = Array.from(document.images);
        return { count: list.length, loaded: list.filter((i) => i.complete && i.naturalWidth > 0).length };
      });
      log('阅读器打开并加载图片', img.loaded > 0, JSON.stringify(img));
      await page.screenshot({ path: path.join(OUT, 'reader.png') });
      await page.keyboard.press('ArrowRight');
      await page.waitForTimeout(1200);
      await page.screenshot({ path: path.join(OUT, 'reader-next.png') });
    } else {
      log('阅读器打开并加载图片', false, '未找到开始阅读按钮');
    }
  }

  for (const route of ['library', 'sources', 'downloads', 'history', 'settings', 'search']) {
    await page.goto(BASE + route, { waitUntil: 'networkidle' });
    await page.waitForTimeout(800);
    const text = await page.locator('body').innerText();
    log(`页面渲染：/${route}`, text.length > 10 && !/Minified React error|is not a function/.test(text), `len=${text.length}`);
  }

  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForTimeout(2000);
  const swState = await page.evaluate(async () => {
    if (!('serviceWorker' in navigator)) return 'unsupported';
    const reg = await navigator.serviceWorker.getRegistration();
    return reg ? (reg.active ? 'active' : 'installing') : 'none';
  });
  log('Service Worker 注册', swState !== 'none' && swState !== 'unsupported', swState);
  log('无 4xx/5xx 资源', badResponses.length === 0, badResponses.slice(0, 5).join(' | '));

  fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results, null, 2), 'utf8');
  fs.writeFileSync(path.join(OUT, 'console-errors.txt'), consoleErrors.join('\n'), 'utf8');
  await browser.close();

  const failed = results.filter((r) => !r.ok);
  console.log(`\n=== ${results.length - failed.length}/${results.length} 通过 ===`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => {
  console.error('E2E 异常', e);
  process.exit(2);
});
