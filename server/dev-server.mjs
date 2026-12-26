// Tiny static dev server for the local prototype (no dependency).
// Run: npm start  ->  http://127.0.0.1:4173/app/
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = process.argv[2] === undefined ? 4173 : Number(process.argv[2]);
const devtools = process.env.NODE_ENV !== 'production' && process.env.RAMI_DEVTOOLS !== '0';
const devFiles = new Set(['bootstrap.js', 'panel.js', 'panel.css', 'editor.js']);
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

const server = http
  .createServer((req, res) => {
    let p;
    try { p = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); }
    catch { res.writeHead(400).end('Bad request'); return; }
    const isDevFile = p.startsWith('/__dev/');
    if ((isDevFile && (!devtools || !devFiles.has(p.slice(7)))) ||
        (!isDevFile && !/^\/(?:$|index\.html$|site(?:-modern)?\.(?:css|js)$|(?:app|assets|engine)\/)/.test(p))) {
      res.writeHead(404).end('Not found');
      return;
    }
    if (isDevFile) p = '/devtools/' + p.slice(7);
    if (p === '/') p = '/index.html';
    if (p.endsWith('/')) p += 'index.html';
    const file = path.resolve(root, p.replace(/^\/+/, ''));
    const relative = path.relative(root, file);
    if (relative.startsWith('..') || path.isAbsolute(relative) ||
        (!isDevFile && !/^(?:index\.html|site(?:-modern)?\.(?:css|js)|(?:app|assets|engine)[\\/])/i.test(relative))) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    fs.readFile(file, (err, data) => {
      if (err) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      res.writeHead(200, {
        'Content-Type': types[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'Cache-Control': 'no-store',
      });
      if (devtools && (p === '/index.html' || p === '/app/index.html')) {
        const html = data.toString('utf8').replace('<head>', '<head>\n<script src="/__dev/bootstrap.js"></script>');
        res.end(html);
      } else res.end(data);
    });
  })
  .listen(port, '127.0.0.1', () => console.log(`Tunisian Rami: http://127.0.0.1:${server.address().port}/  (game: /app/)`));
