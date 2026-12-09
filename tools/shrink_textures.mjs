// Shrinks the textures inside glTF models: each image is cut down to at most --max pixels on its
// longest side and re-encoded as WebP (EXT_texture_webp). Nothing else in the file changes: meshes,
// skins, node and material names, animations and Draco/meshopt data are copied byte for byte.
// Needs ffmpeg on the PATH (built with libwebp). Rewrites files in place.
// Usage: node tools/shrink_textures.mjs [--max 2048] [--quality 85] file.glb|file.gltf ...
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(name);
  if (i < 0) return def;
  const v = Number(args[i + 1]);
  args.splice(i, 2);
  return v;
};
const MAX = opt('--max', 2048);
const QUALITY = opt('--quality', 85);

function toWebp(bytes, normal) {
  return execFileSync(
    'ffmpeg',
    ['-hide_banner', '-loglevel', 'error', '-i', 'pipe:0', '-vf', `scale='min(iw,${MAX})':'min(ih,${MAX})':force_original_aspect_ratio=decrease`, '-c:v', 'libwebp', '-quality', String(normal ? Math.max(QUALITY, 90) : QUALITY), '-f', 'webp', 'pipe:1'],
    { input: bytes, maxBuffer: 1 << 28 },
  );
}

/** Which images are used as normal maps (kept at a higher quality: lossy normals shimmer). */
function normalImages(json) {
  const out = new Set();
  for (const m of json.materials ?? []) {
    const t = m.normalTexture && json.textures?.[m.normalTexture.index];
    if (t && t.source !== undefined) out.add(t.source);
  }
  return out;
}

function useWebp(json, converted) {
  for (const t of json.textures ?? []) {
    if (t.source === undefined || !converted.has(t.source)) continue;
    t.extensions = { ...(t.extensions ?? {}), EXT_texture_webp: { source: t.source } };
    delete t.source;
  }
  for (const key of ['extensionsUsed', 'extensionsRequired']) json[key] = [...new Set([...(json[key] ?? []), 'EXT_texture_webp'])];
}

function shrinkGlb(file) {
  const buf = fs.readFileSync(file);
  if (buf.readUInt32LE(0) !== 0x46546c67) throw new Error(`${file}: not a glb`);
  let off = 12;
  let json = null;
  let bin = Buffer.alloc(0);
  while (off < buf.length) {
    const len = buf.readUInt32LE(off);
    const type = buf.readUInt32LE(off + 4);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 0x4e4f534a) json = JSON.parse(data.toString('utf8'));
    else if (type === 0x004e4942) bin = data;
    off += 8 + len;
  }
  const normals = normalImages(json);
  const replaced = new Map();
  const converted = new Set();
  (json.images ?? []).forEach((img, i) => {
    if (img.bufferView === undefined || img.mimeType === 'image/webp') return;
    const bv = json.bufferViews[img.bufferView];
    const bytes = bin.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength);
    const webp = toWebp(bytes, normals.has(i));
    if (webp.length >= bytes.length) return;
    replaced.set(img.bufferView, webp);
    img.mimeType = 'image/webp';
    converted.add(i);
  });
  if (!converted.size) return null;
  useWebp(json, converted);
  // lay the binary chunk out again: every view in order, images swapped, each start 8-byte aligned
  const parts = [];
  let at = 0;
  json.bufferViews.forEach((bv, i) => {
    const bytes = replaced.get(i) ?? bin.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength);
    const pad = (8 - (at % 8)) % 8;
    if (pad) parts.push(Buffer.alloc(pad));
    at += pad;
    bv.byteOffset = at;
    bv.byteLength = bytes.length;
    parts.push(bytes);
    at += bytes.length;
  });
  const newBin = Buffer.concat([...parts, Buffer.alloc((4 - (at % 4)) % 4)]);
  json.buffers[0].byteLength = newBin.length;
  let js = Buffer.from(JSON.stringify(json), 'utf8');
  js = Buffer.concat([js, Buffer.alloc((4 - (js.length % 4)) % 4, 0x20)]);
  const head = Buffer.alloc(12);
  head.writeUInt32LE(0x46546c67, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(12 + 8 + js.length + 8 + newBin.length, 8);
  const chunk = (type, data) => {
    const h = Buffer.alloc(8);
    h.writeUInt32LE(data.length, 0);
    h.writeUInt32LE(type, 4);
    return Buffer.concat([h, data]);
  };
  fs.writeFileSync(file, Buffer.concat([head, chunk(0x4e4f534a, js), chunk(0x004e4942, newBin)]));
  return converted.size;
}

function shrinkGltf(file) {
  const dir = path.dirname(file);
  const json = JSON.parse(fs.readFileSync(file, 'utf8'));
  const normals = normalImages(json);
  const converted = new Set();
  const gone = [];
  (json.images ?? []).forEach((img, i) => {
    if (!img.uri || img.uri.startsWith('data:') || img.uri.endsWith('.webp')) return;
    const src = path.join(dir, decodeURIComponent(img.uri));
    const bytes = fs.readFileSync(src);
    const webp = toWebp(bytes, normals.has(i));
    if (webp.length >= bytes.length) return;
    const uri = img.uri.replace(/\.[^.\/]+$/, '') + '.webp';
    fs.writeFileSync(path.join(dir, decodeURIComponent(uri)), webp);
    gone.push(src);
    img.uri = uri;
    img.mimeType = 'image/webp';
    converted.add(i);
  });
  if (!converted.size) return null;
  useWebp(json, converted);
  fs.writeFileSync(file, JSON.stringify(json));
  for (const f of gone) fs.rmSync(f);
  return converted.size;
}

for (const file of args) {
  const before = fs.statSync(file).size;
  let n;
  try {
    n = file.endsWith('.glb') ? shrinkGlb(file) : shrinkGltf(file);
  } catch (e) {
    console.log(`${file}: skipped (${e.message})`);
    continue;
  }
  console.log(n === null ? `${file}: nothing to shrink` : `${file}: ${n} images, ${(before / 1048576).toFixed(2)}M -> ${(fs.statSync(file).size / 1048576).toFixed(2)}M`);
}
