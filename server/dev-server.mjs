// Tiny static dev server for the local prototype (no dependency).
// Run: npm start  ->  http://127.0.0.1:4173/app/
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { saveDesign, validDesign } from './save-design.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = process.argv[2] === undefined ? 4173 : Number(process.argv[2]);
const devtools = process.env.NODE_ENV !== 'production' && process.env.RAMI_DEVTOOLS !== '0';
const devFiles = new Set(['bootstrap.js', 'panel.js', 'panel.css', 'editor.js']);
const designClients = new Set();
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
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
    if (p === '/__dev/design-events') {
      const host = req.headers.host || '';
      if (!devtools || req.method !== 'GET' || !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host) ||
          (req.headers.origin && req.headers.origin !== 'http://' + host)) {
        res.writeHead(403).end('Forbidden'); return;
      }
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      res.write(': connected\n\n');
      designClients.add(res);
      req.on('close', () => designClients.delete(res));
      return;
    }
    if (p === '/__dev/save-design') {
      const host = req.headers.host || '';
      if (!devtools || req.method !== 'POST' || !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host) ||
          req.headers.origin !== 'http://' + host || !req.headers['content-type']?.startsWith('application/json')) {
        res.writeHead(403).end('Forbidden'); return;
      }
      let body = '', tooLarge = false;
      req.setEncoding('utf8');
      req.on('data', chunk => {
        if (tooLarge) return;
        body += chunk;
        if (body.length > 160000) { tooLarge = true; res.writeHead(413).end('Too large'); }
      });
      req.on('end', async () => {
        if (tooLarge) return;
        try {
          const payload = JSON.parse(body);
          const design = validDesign(payload);
          if (!design) throw new Error('Invalid design');
          await saveDesign(root, design);
          const event = `data: ${JSON.stringify({ layout: design.layout, config: design.config, clientId: payload.clientId })}\n\n`;
          for (const client of designClients) client.write(event);
          res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"saved":true}');
        } catch { res.writeHead(400).end('Could not save design'); }
      });
      return;
    }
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
