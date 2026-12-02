/**
 * 在线源端到端：搜索 → 源发现 → 详情 → 在线阅读 → 加入书架 → 下载完成。
 *
 * 前置：
 *   1. `node scripts/e2e/mock-source.cjs`（默认 127.0.0.1:4321，需先有一张 jpg：
 *      `node -e "require('sharp')({create:{width:800,height:1200,channels:3,background:'#4b6cb7'}}).jpeg().toFile('tmp/page.jpg')"`
 *      —— 或直接把任意 jpg 放到 tmp/mock-page.jpg）
 *   2. 服务端以 ALLOW_PRIVATE_FETCH=1 启动，并导入 scripts/e2e/demo-source.js
 *   3. 需要 Edge/Chrome：设置 E2E_BROWSER
 *
 * 用法：node scripts/e2e/online.cjs
 */
const { chromium } = require('playwright-core');
const fs = require('fs');
const path = require('path');

const BASE = process.env.E2E_BASE || 'http://127.0.0.1:3210/reader/';
const PASSWORD = process.env.E2E_PASSWORD || 'test1234';
const BROWSER = process.env.E2E_BROWSER || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const OUT = path.resolve(process.env.E2E_OUT || path.join(__dirname, '../../tmp/e2e-online-out'));
fs.mkdirSync(OUT, { recursive: true });

const results = [];
function log(step, ok, detail = '') {
  results.push({ step, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${step}${detail ? ' :: ' + detail : ''}`);
}

async function main() {
  const browser = await chromium.launch({ executablePath: BROWSER, headless: true, args: ['--no-sandbox'] });
  const page = await (await browser.newContext({ viewport: { width: 420, height: 900 }, locale: 'zh-CN' })).newPage();
  const bad = [];
  page.on('response', (r) => {
    if (r.status() >= 400) bad.push(`${r.status()} ${r.url()}`);
  });

  await page.goto(BASE + 'login', { waitUntil: 'networkidle' });
  await page.locator('input[type="password"]').first().fill(PASSWORD);
  await page.getByRole('button', { name: /登录|登錄|Login/ }).first().click();
  await page.waitForTimeout(2000);

  await page.goto(BASE + 'search?source=demo_online&q=' + encodeURIComponent('演示'), { waitUntil: 'networkidle' });
  await page.waitForTimeout(2000);
  log('搜索显示结果', (await page.locator('body').innerText()).includes('演示在线漫画'));

  await page.goto(BASE + 'sources/demo_online', { waitUntil: 'networkidle' });
  await page.waitForTimeout(2000);
  const srcText = await page.locator('body').innerText();
  log('源详情与发现分区', srcText.includes('演示在线源') && srcText.includes('热门更新'));

  await page.goto(BASE + 'comic?source=demo_online&id=c1', { waitUntil: 'networkidle' });
  await page.waitForTimeout(2500);
  const comicText = await page.locator('body').innerText();
  log('在线详情与章节', comicText.includes('演示在线漫画 1') && /第1话/.test(comicText));

  const chapterBtn = page.getByText('第1话', { exact: false }).first();
  if (await chapterBtn.count()) {
    await chapterBtn.click();
    await page.waitForTimeout(3000);
    const img = await page.evaluate(() => {
      const list = Array.from(document.images).filter((i) => (i.currentSrc || i.src).includes('/media/page'));
      return { count: list.length, loaded: list.filter((i) => i.complete && i.naturalWidth > 0).length };
    });
    log('在线图片经代理加载', img.loaded > 0, JSON.stringify(img));
  } else {
    log('在线图片经代理加载', false, '未找到章节');
  }

  const dl = page.getByRole('button', { name: /^下载$/ }).first();
  if (await dl.count()) {
    await dl.click({ timeout: 5000 }).catch(() => undefined);
    await page.waitForTimeout(1200);
    const confirm = page.getByRole('button', { name: /下载全部|全部下载|开始下载/ }).first();
    if (await confirm.count()) await confirm.click({ timeout: 3000 }).catch(() => undefined);
  }
  await page.waitForTimeout(2000);
  await page.goto(BASE + 'downloads', { waitUntil: 'networkidle' });
  await page.waitForTimeout(3000);
  const dlText = await page.locator('body').innerText();
  log('下载任务出现', dlText.includes('演示在线漫画'), dlText.slice(0, 100).replace(/\n/g, ' '));

  let done = false;
  for (let i = 0; i < 40; i += 1) {
    await page.waitForTimeout(1000);
    await page.reload({ waitUntil: 'networkidle' });
    if (/已完成|完成/.test(await page.locator('body').innerText())) {
      done = true;
      break;
    }
  }
  log('下载完成', done);
  await page.screenshot({ path: path.join(OUT, 'downloads.png') });

  log('无异常请求', bad.length === 0, bad.slice(0, 5).join(' | '));
  fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results, null, 2), 'utf8');
  await browser.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n=== ${results.length - failed.length}/${results.length} 通过 ===`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => {
  console.error('E2E 异常', e);
  process.exit(2);
});
