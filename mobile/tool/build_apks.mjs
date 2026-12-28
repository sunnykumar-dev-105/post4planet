// Builds the Android release APKs, one per CPU architecture, with the public Supabase
// project preset taken from cloud/app/.env.local (or the environment).
//
//   node tool/build_apks.mjs            (from mobile/)
//
// Only the project URL and the *publishable* key are compiled in; both are public by design.
// A secret or service-role key is refused. The key itself is never printed.
// Signing: android/key.properties or ANDROID_KEYSTORE_* variables (see RELEASING.md).
// Without them the Gradle build stops, unless ALLOW_DEBUG_SIGNING=1 is set for a local test
// build; such APKs are signed with the debug key and must not be published.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const mobile = path.resolve(import.meta.dirname, '..');
const envFile = path.resolve(mobile, '../cloud/app/.env.local');

function readEnv() {
  const out = {};
  if (fs.existsSync(envFile)) {
    for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
      if (m) out[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    }
  }
  return out;
}

const env = readEnv();
const url = process.env.SUPABASE_URL || env.VITE_SUPABASE_URL || '';
const key = process.env.SUPABASE_PUBLISHABLE_KEY || env.VITE_SUPABASE_PUBLISHABLE_KEY || '';
const defines = [];
if (url || key) {
  if (!/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(url)) throw new Error(`Unexpected Supabase URL: ${url || '(missing)'}`);
  // Strict pattern: only a publishable key, and only characters that are safe on a command line.
  if (!/^sb_publishable_[A-Za-z0-9_-]+$/.test(key)) throw new Error('Only a publishable key (sb_publishable_…) may be compiled into the app.');
  defines.push(`--dart-define=SUPABASE_URL=${url}`, `--dart-define=SUPABASE_PUBLISHABLE_KEY=${key}`);
  console.log(`Workspace preset: ${url} (publishable key from ${process.env.SUPABASE_PUBLISHABLE_KEY ? 'environment' : 'cloud/app/.env.local'})`);
} else {
  console.log('No workspace preset: people enter the project address and publishable key on first start.');
}

const flutter = process.platform === 'win32' ? 'flutter.bat' : 'flutter';
execFileSync(flutter, ['build', 'apk', '--release', '--split-per-abi', ...defines], { cwd: mobile, stdio: ['ignore', 'inherit', 'inherit'], shell: process.platform === 'win32' });

const dir = path.join(mobile, 'build/app/outputs/flutter-apk');
const apks = fs.readdirSync(dir).filter((f) => /-release\.apk$/.test(f) && f.startsWith('app-')).sort();
const sums = [];
for (const f of apks) {
  const bytes = fs.readFileSync(path.join(dir, f));
  const sha = createHash('sha256').update(bytes).digest('hex');
  sums.push(`${sha}  ${f}`);
  console.log(`${f.padEnd(34)} ${(bytes.length / 1048576).toFixed(1).padStart(6)} MiB  ${bytes.length} bytes  sha256 ${sha}`);
}
fs.writeFileSync(path.join(dir, 'SHA256SUMS.txt'), sums.join('\n') + '\n');
console.log(`Checksums: ${path.relative(mobile, path.join(dir, 'SHA256SUMS.txt'))}`);
