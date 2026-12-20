// 零依赖本地静态服务器：解压后在本目录执行 `node serve.mjs` 即可访问。
// 需要 Node.js 18 或更高版本（node -v 查看）。
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const PORT = Number(process.env.PORT || 5173);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.mp4': 'video/mp4',
  '.zip': 'application/zip',
  '.txt': 'text/plain; charset=utf-8',
};

createServer(async (req, res) => {
  const urlPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  const safePath = normalize(urlPath).replace(/^(\.\.[/\\])+/, '');
  let filePath = join(ROOT, safePath);

  // 静态资源区：这些前缀下不存在的文件应返回 404，不做 SPA 兜底
  // 注意：用 urlPath（正斜杠）判断，不要用 safePath——Windows path.normalize 会把 / 变成 \
  const STATIC_PREFIXES = ['/assets/', '/icons/', '/download/'];
  const isStatic = STATIC_PREFIXES.some((p) => urlPath.startsWith(p));

  try {
    const data = await readFile(filePath);
    res.writeHead(200, { 'Content-Type': MIME[extname(filePath).toLowerCase()] || 'application/octet-stream' });
    res.end(data);
  } catch {
    if (isStatic) {
      // 静态资源缺失 → 404
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('404 Not Found');
      return;
    }
    // 单页应用兜底：业务路径不存在时返回 index.html
    try {
      const html = await readFile(join(ROOT, 'index.html'));
      res.writeHead(200, { 'Content-Type': MIME['.html'] });
      res.end(html);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('404 Not Found');
    }
  }
}).listen(PORT, () => {
  console.log('');
  console.log('  「同路·行动卡」已启动');
  console.log('  请在浏览器打开： http://localhost:' + PORT);
  console.log('  停止服务： 在本窗口按 Ctrl + C');
  console.log('');
});
