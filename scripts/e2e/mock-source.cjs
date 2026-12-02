// 本地演示源服务器：为 E2E 提供“在线源”流量（JSON API + 图片）
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.MOCK_PORT || 4321);
const BASE = `http://127.0.0.1:${PORT}`;
const IMG = fs.readFileSync(path.resolve(__dirname, 'e2e-out', 'mock-page.jpg'));

const comics = Array.from({ length: 8 }, (_, i) => ({
  id: `c${i + 1}`,
  title: `演示在线漫画 ${i + 1}`,
  cover: `${BASE}/img/cover${i + 1}.jpg`,
  tags: ['演示', `标签${i + 1}`],
}));

const server = http.createServer((req, res) => {
  const url = new URL(req.url || '/', BASE);
  if (url.pathname === '/api/search' || url.pathname === '/api/explore') {
    const q = url.searchParams.get('q') || '';
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        parts: [{ title: '热门更新', comics }],
        comics: q ? comics.map((c) => ({ ...c, title: `${c.title}（${q}）` })) : comics,
        maxPage: 2,
      }),
    );
    return;
  }
  if (url.pathname === '/api/comic') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        title: '演示在线漫画 1',
        cover: `${BASE}/img/cover1.jpg`,
        description: '这是一个用于端到端验证的演示漫画，包含两章，每章三页。',
        chapters: { 'ch1': '第1话 相遇', 'ch2': '第2话 再见' },
      }),
    );
    return;
  }
  if (url.pathname === '/api/ep') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        images: [0, 1, 2].map((i) => `${BASE}/img/page${i}.jpg?e=${url.searchParams.get('eid') || ''}`),
      }),
    );
    return;
  }
  if (url.pathname.startsWith('/img/')) {
    res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': String(IMG.length) });
    res.end(IMG);
    return;
  }
  res.writeHead(404);
  res.end('not found');
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`mock source server on ${BASE}`);
});

process.on('SIGINT', () => server.close(() => process.exit(0)));
