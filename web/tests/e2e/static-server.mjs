// Serves dist/ under a sub-path, the way a GitHub Pages project site does.
// A request carrying the cookie "bump=<n>" gets a byte-different sw.js, which
// is how the update test makes the browser see "a new version".
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';

const [port = '4175', prefix = '/field/kit/'] = process.argv.slice(2);
const root = resolve('dist');
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (!url.pathname.startsWith(prefix)) {
    res.writeHead(404).end('outside the app path');
    return;
  }
  let rel = normalize(url.pathname.slice(prefix.length)) || 'index.html';
  if (rel === '.' || rel.endsWith('/')) rel = join(rel, 'index.html');
  const file = join(root, rel);
  if (!file.startsWith(root)) {
    res.writeHead(403).end();
    return;
  }
  try {
    let body = await readFile(file);
    const bump = /(?:^|;\s*)bump=(\w+)/.exec(req.headers.cookie ?? '')?.[1];
    if (rel === 'sw.js' && bump) body = Buffer.concat([body, Buffer.from(`\n// build ${bump}\n`)]);
    res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(body);
  } catch {
    res.writeHead(404).end('not found');
  }
}).listen(Number(port), () => console.log(`serving dist at http://localhost:${port}${prefix}`));
