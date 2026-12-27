// Local stand-in for Cloudflare Pages, for end-to-end tests of the built folder:
// static files, _headers (including "! Header" detach), exact-path 200 rewrites
// from _redirects, and 404.html for unknown paths. Not a production server.
//   node cloud/pages/serve.mjs [port]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(import.meta.dirname, 'out');
const port = Number(process.argv[2] ?? 8788);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.gz': 'application/gzip', '.wasm': 'application/wasm', '.txt': 'text/plain' };

function parseHeaders() {
  const rules = []; let cur = null;
  for (const raw of fs.readFileSync(path.join(root, '_headers'), 'utf8').split('\n')) {
    const line = raw.replace(/\r$/, '');
    if (!line.trim() || line.trim().startsWith('#')) continue;
    if (!/^\s/.test(line)) { cur = { pattern: line.trim(), set: [], detach: [] }; rules.push(cur); continue; }
    const t = line.trim();
    if (t.startsWith('!')) cur.detach.push(t.slice(1).trim().toLowerCase());
    else { const i = t.indexOf(':'); cur.set.push([t.slice(0, i).trim(), t.slice(i + 1).trim()]); }
  }
  return rules;
}
const rules = parseHeaders();
const rewrites = new Map(fs.readFileSync(path.join(root, '_redirects'), 'utf8').split('\n').filter(Boolean).map((l) => l.split(/\s+/)).map(([from, to]) => [from, to]));
const matches = (pattern, p) => new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`).test(p);

function headersFor(p) {
  const h = new Map();
  for (const r of rules) if (matches(r.pattern, p)) {
    for (const d of r.detach) h.delete(d);
    for (const [k, v] of r.set) { const key = k.toLowerCase(); h.set(key, h.has(key) ? `${h.get(key)}, ${v}` : v); }
  }
  return h;
}

function resolve(p) {
  const f = path.join(root, decodeURIComponent(p));
  if (!f.startsWith(root)) return null;
  if (fs.existsSync(f) && fs.statSync(f).isFile()) return f;
  if (fs.existsSync(path.join(f, 'index.html'))) return path.join(f, 'index.html');
  if (fs.existsSync(`${f}.html`)) return `${f}.html`;
  return null;
}

http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  if (p === '/app') { res.writeHead(308, { location: '/app/' }); return res.end(); }
  // As on Pages, a matching rewrite wins even over an existing file.
  const splat = [...rewrites.keys()].find((k) => k.endsWith('/*') && p.startsWith(k.slice(0, -1)) && p.length > k.length - 1);
  const target = rewrites.get(p) ?? (splat ? rewrites.get(splat) : undefined);
  let file = target ? resolve(target) : resolve(p), status = 200;
  if (!file) { file = path.join(root, '404.html'); status = 404; }
  const h = headersFor(p);
  h.set('content-type', TYPES[path.extname(file)] ?? 'application/octet-stream');
  res.writeHead(status, Object.fromEntries(h));
  fs.createReadStream(file).pipe(res);
}).listen(port, () => console.log(`Serving ${root} on http://localhost:${port}`));
