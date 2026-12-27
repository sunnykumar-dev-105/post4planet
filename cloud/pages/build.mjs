// Builds the Cloudflare Pages Direct Upload folder: the static project website at /
// and the web app at /app/. Usage (from the repo root):
//   node cloud/pages/build.mjs            -> cloud/pages/out/
// Run `npm run build` in cloud/app first. The Supabase URL (public, not a secret)
// is read from cloud/app/.env.local or the environment so the app's CSP can allow it.
import fs from 'node:fs';
import path from 'node:path';

const here = import.meta.dirname;
const repo = path.resolve(here, '../..');
const site = path.join(repo, 'site');
const dist = path.join(repo, 'cloud/app/dist');
const out = path.join(here, 'out');

if (!fs.existsSync(path.join(dist, 'index.html'))) { console.error('cloud/app/dist is missing: run `npm run build` in cloud/app first.'); process.exit(1); }

function envUrl() {
  if (process.env.VITE_SUPABASE_URL) return process.env.VITE_SUPABASE_URL;
  for (const f of ['.env.production.local', '.env.local', '.env.production', '.env']) {
    const p = path.join(repo, 'cloud/app', f);
    if (!fs.existsSync(p)) continue;
    const m = fs.readFileSync(p, 'utf8').match(/^VITE_SUPABASE_URL\s*=\s*(\S+)/m);
    if (m) return m[1].replace(/^['"]|['"]$/g, '');
  }
  return '';
}
const supa = envUrl();
if (supa && !/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(supa)) { console.error(`Unexpected Supabase URL: ${supa}`); process.exit(1); }

fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(site, out, { recursive: true });
fs.rmSync(path.join(out, 'app'), { recursive: true, force: true }); // replaces the "not hosted yet" status page
fs.cpSync(dist, path.join(out, 'app'), { recursive: true });

const remote = supa ? ` ${supa} ${supa.replace('https://', 'wss://')}` : '';
const appCsp = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' blob: data:${supa ? ` ${supa}` : ''}`,
  `connect-src 'self'${remote}`,
  "manifest-src 'self'",
  "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'", "object-src 'none'",
].join('; ');

const siteHeaders = fs.readFileSync(path.join(site, '_headers'), 'utf8').replace(/\r/g, '').trimEnd();
const headers = `${siteHeaders}

# Web app. "! Header" detaches the website's stricter values, which allow no scripts.
/app/*
  ! Content-Security-Policy
  ! Permissions-Policy
  Content-Security-Policy: ${appCsp}
  Permissions-Policy: camera=(self), microphone=(), geolocation=()

/app/assets/*
  Cache-Control: public, max-age=31536000, immutable

/app/ocr/*
  Cache-Control: public, max-age=604800

/app/sw.js
  Cache-Control: no-cache
`;
fs.writeFileSync(path.join(out, '_headers'), headers);
// Client-side routes. Pages applies _redirects even when a file exists, so a /app/* splat
// would also capture /app/assets/*; list the app's routes explicitly instead.
const appSource = fs.readFileSync(path.join(repo, 'cloud/app/src/App.tsx'), 'utf8');
// Parametric routes (/office/:id) become a splat under their own prefix, which holds no assets.
const routes = [...appSource.matchAll(/<Route path="(\/[a-z-]+(?:\/:[a-z]+)?)"/gi)].map((m) => m[1].replace(/\/:[a-z]+$/i, '/*'));
if (routes.length < 10) { console.error('Could not read the app routes from App.tsx.'); process.exit(1); }
fs.writeFileSync(path.join(out, '_redirects'), routes.map((r) => `/app${r} /app/index.html 200`).join('\n') + '\n');

let files = 0, bytes = 0, largest = 0;
(function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else { const s = fs.statSync(p).size; files++; bytes += s; largest = Math.max(largest, s); } } })(out);
if (largest > 25 * 1024 * 1024) { console.error('A file exceeds the 25 MiB Pages limit.'); process.exit(1); }
console.log(`Pages folder: ${path.relative(repo, out)} — ${files} files, ${(bytes / 1048576).toFixed(1)} MiB (largest ${(largest / 1048576).toFixed(1)} MiB). Supabase in CSP: ${supa || 'none (demo only)'}`);
