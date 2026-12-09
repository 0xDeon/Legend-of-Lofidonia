// Uploads dist/ to Cloudflare Pages (direct upload, no wrangler).
// Usage: CF_API_TOKEN=... [CF_ACCOUNT_ID=...] node tools/deploy_pages.mjs [--project lophidonia] [--branch main]
import { readFileSync, readdirSync, statSync, rmSync, existsSync, renameSync } from 'node:fs';
import { join, extname, relative, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const DIST = 'dist';
const PROJECT = arg('project', 'lophidonia');
const BRANCH = arg('branch', 'main');
const TOKEN = process.env.CF_API_TOKEN;
const LIMIT = 25 * 1024 * 1024;
const UNUSED = ['realism/island_tree_01', 'realism/sand_rocks_small_01', 'realism/flower_heliophila'];
if (!TOKEN) throw new Error('CF_API_TOKEN not set');

const api = async (path, init = {}, auth = TOKEN) => {
  const r = await fetch(`https://api.cloudflare.com/client/v4${path}`, { ...init, headers: { Authorization: `Bearer ${auth}`, ...(init.headers ?? {}) } });
  const j = await r.json();
  if (!j.success) throw new Error(`${path}: ${JSON.stringify(j.errors)}`);
  return j.result;
};

for (const u of UNUSED) rmSync(join(DIST, u), { recursive: true, force: true });

const walk = (d) => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });

for (const f of walk(DIST)) {
  if (statSync(f).size <= LIMIT) continue;
  if (extname(f) !== '.hdr') throw new Error(`${f} is over 25 MiB`);
  const tmp = `${f}.tmp.hdr`;
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', f, '-vf', 'scale=3584:-1:flags=lanczos', '-c:v', 'hdr', tmp]);
  renameSync(tmp, f);
  console.log('scaled', f, (statSync(f).size / 1048576).toFixed(1), 'MB');
}

const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gltf': 'model/gltf+json', '.glb': 'model/gltf-binary', '.bin': 'application/octet-stream', '.hdr': 'application/octet-stream', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.wasm': 'application/wasm', '.ico': 'image/x-icon', '.txt': 'text/plain', '.woff2': 'font/woff2' };
const SPECIAL = new Set(['_headers', '_redirects']);

const files = walk(DIST).map((p) => {
  const rel = '/' + relative(DIST, p).split(sep).join('/');
  const data = readFileSync(p);
  const ext = extname(p);
  const hash = createHash('sha256').update(data.toString('base64') + ext.slice(1)).digest('hex').slice(0, 32);
  return { p, rel, data, ext, hash };
});
const assets = files.filter((f) => !SPECIAL.has(f.rel.slice(1)));

const accountId = process.env.CF_ACCOUNT_ID ?? (await api('/accounts'))[0].id;
const base = `/accounts/${accountId}/pages/projects`;
const projects = await api(base);
if (!projects.some((p) => p.name === PROJECT)) {
  await api(base, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: PROJECT, production_branch: BRANCH }) });
  console.log('created project', PROJECT);
}

let jwt = (await api(`${base}/${PROJECT}/upload-token`)).jwt;
const missing = new Set(await api('/pages/assets/check-missing', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hashes: [...new Set(assets.map((a) => a.hash))] }) }, jwt));
const todo = [...new Map(assets.filter((a) => missing.has(a.hash)).map((a) => [a.hash, a])).values()];
console.log(`${assets.length} files, ${todo.length} to upload`);

const BUCKET = 30 * 1024 * 1024;
const buckets = [];
for (const a of todo) {
  const b = buckets.find((x) => x.size + a.data.length <= BUCKET && x.items.length < 1000);
  if (b) { b.items.push(a); b.size += a.data.length; } else buckets.push({ items: [a], size: a.data.length });
}
let done = 0;
for (const b of buckets) {
  const body = JSON.stringify(b.items.map((a) => ({ key: a.hash, value: a.data.toString('base64'), metadata: { contentType: TYPES[a.ext] ?? 'application/octet-stream' }, base64: true })));
  for (let attempt = 0; ; attempt++) {
    try { await api('/pages/assets/upload', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body }, jwt); break; }
    catch (e) { if (attempt >= 2) throw e; jwt = (await api(`${base}/${PROJECT}/upload-token`)).jwt; }
  }
  done += b.items.length;
  console.log(`uploaded ${done}/${todo.length}`);
}
await api('/pages/assets/upsert-hashes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hashes: assets.map((a) => a.hash) }) }, jwt);

const form = new FormData();
form.append('manifest', JSON.stringify(Object.fromEntries(assets.map((a) => [a.rel, a.hash]))));
form.append('branch', BRANCH);
for (const f of files.filter((f) => SPECIAL.has(f.rel.slice(1)))) form.append(f.rel.slice(1), new Blob([f.data]), f.rel.slice(1));
const dep = await api(`${base}/${PROJECT}/deployments`, { method: 'POST', body: form });
console.log('deployed', dep.url);
if (existsSync(join(DIST, 'index.html'))) console.log('project url', `https://${(await api(`${base}/${PROJECT}`)).subdomain}`);
