// Shrinks the animations in glb files by dropping keyframes the motion does not need: repeats on
// STEP tracks, and on LINEAR tracks keys that sit on the straight line (or, for rotations, the
// normalised blend) between their neighbours. Every reduced track is checked against the original at
// every original key time, and the file is left alone if any value moves more than the tolerance.
// Meshes, skins, nodes and their names are kept; only animation data is rewritten.
// Usage: node tools/shrink_anims.mjs [--tol 0.0001] file.glb ...
import fs from 'node:fs';

const args = process.argv.slice(2);
let TOL = 1e-4;
const ti = args.indexOf('--tol');
if (ti >= 0) {
  TOL = Number(args[ti + 1]);
  args.splice(ti, 2);
}

const SIZE = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

function readGlb(file) {
  const buf = fs.readFileSync(file);
  if (buf.readUInt32LE(0) !== 0x46546c67) throw new Error('not a glb');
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
  return { json, bin };
}

function floats(json, bin, i) {
  const a = json.accessors[i];
  if (a.componentType !== 5126 || a.sparse) return null;
  const bv = json.bufferViews[a.bufferView];
  const n = SIZE[a.type];
  const stride = bv.byteStride ? bv.byteStride / 4 : n;
  const start = (bv.byteOffset ?? 0) + (a.byteOffset ?? 0);
  const src = new Float32Array(bin.buffer.slice(bin.byteOffset + start, bin.byteOffset + start + (a.count - 1) * stride * 4 + n * 4));
  const out = new Float32Array(a.count * n);
  for (let k = 0; k < a.count; k++) for (let c = 0; c < n; c++) out[k * n + c] = src[k * stride + c];
  return out;
}

/** The value of a track at time t (linear blend, normalised for rotations; held for STEP). */
function sample(times, vals, n, t, step, quat, out) {
  let hi = 0;
  while (hi < times.length && times[hi] < t - 1e-7) hi++;
  if (hi >= times.length) hi = times.length - 1;
  if (Math.abs(times[hi] - t) <= 1e-7 || hi === 0) {
    for (let c = 0; c < n; c++) out[c] = vals[hi * n + c];
    return out;
  }
  const lo = hi - 1;
  if (step) {
    for (let c = 0; c < n; c++) out[c] = vals[lo * n + c];
    return out;
  }
  const u = (t - times[lo]) / (times[hi] - times[lo]);
  let dot = 0;
  if (quat) for (let c = 0; c < 4; c++) dot += vals[lo * 4 + c] * vals[hi * 4 + c];
  const sign = quat && dot < 0 ? -1 : 1;
  let len = 0;
  for (let c = 0; c < n; c++) {
    out[c] = vals[lo * n + c] * (1 - u) + sign * vals[hi * n + c] * u;
    len += out[c] * out[c];
  }
  if (quat) {
    len = Math.sqrt(len) || 1;
    for (let c = 0; c < 4; c++) out[c] /= len;
  }
  return out;
}

const close = (a, b, n, quat) => {
  // q and -q are the same rotation
  let same = 0;
  let flip = 0;
  for (let c = 0; c < n; c++) {
    same = Math.max(same, Math.abs(a[c] - b[c]));
    flip = Math.max(flip, Math.abs(a[c] + b[c]));
  }
  return (quat ? Math.min(same, flip) : same) <= TOL;
};

/** Indices of the keys to keep. */
function reduce(times, vals, n, step, quat) {
  const count = times.length;
  if (count <= 2) return [...Array(count).keys()];
  const keep = [0];
  const a = new Float32Array(n);
  const b = new Float32Array(n);
  for (let i = 1; i < count - 1; i++) {
    const prev = keep[keep.length - 1];
    for (let c = 0; c < n; c++) b[c] = vals[i * n + c];
    if (step) {
      for (let c = 0; c < n; c++) a[c] = vals[prev * n + c];
      if (close(a, b, n, quat)) continue;
      keep.push(i);
      continue;
    }
    // would the line from the last kept key to the next key pass through this one, and through
    // every key dropped since the last kept one?
    const next = i + 1;
    const t2 = [times[prev], times[next]];
    const v2 = new Float32Array(2 * n);
    for (let c = 0; c < n; c++) {
      v2[c] = vals[prev * n + c];
      v2[n + c] = vals[next * n + c];
    }
    let fine = true;
    for (let j = prev + 1; j <= i && fine; j++) {
      for (let c = 0; c < n; c++) b[c] = vals[j * n + c];
      fine = close(sample(t2, v2, n, times[j], false, quat, a), b, n, quat);
    }
    if (!fine) keep.push(i);
  }
  keep.push(count - 1);
  // a track that never moves needs just one key
  if (keep.length === 2) {
    for (let c = 0; c < n; c++) {
      a[c] = vals[c];
      b[c] = vals[(count - 1) * n + c];
    }
    if (close(a, b, n, quat)) return [0];
  }
  return keep;
}

function shrink(file) {
  const { json, bin } = readGlb(file);
  const animAcc = new Set();
  for (const an of json.animations ?? []) for (const s of an.samplers) (animAcc.add(s.input), animAcc.add(s.output));
  if (!animAcc.size) return null;
  // non-animation accessors and every bufferView they (or anything else) use are kept as they are
  const keepAcc = json.accessors.map((_, i) => i).filter((i) => !animAcc.has(i));
  const accMap = new Map(keepAcc.map((old, k) => [old, k]));
  const usedViews = new Set(keepAcc.map((i) => json.accessors[i].bufferView).filter((v) => v !== undefined));
  for (const img of json.images ?? []) if (img.bufferView !== undefined) usedViews.add(img.bufferView);
  for (const m of json.meshes ?? []) for (const p of m.primitives) if (p.extensions?.KHR_draco_mesh_compression) usedViews.add(p.extensions.KHR_draco_mesh_compression.bufferView);
  const views = [...usedViews].sort((x, y) => x - y);
  const viewMap = new Map(views.map((old, k) => [old, k]));
  const parts = [];
  let at = 0;
  const newViews = [];
  const push = (bytes, extra = {}) => {
    const pad = (4 - (at % 4)) % 4;
    if (pad) parts.push(Buffer.alloc(pad));
    at += pad;
    newViews.push({ buffer: 0, byteOffset: at, byteLength: bytes.length, ...extra });
    parts.push(bytes);
    at += bytes.length;
    return newViews.length - 1;
  };
  for (const old of views) {
    const bv = json.bufferViews[old];
    const { buffer, byteOffset, byteLength, ...rest } = bv;
    push(bin.subarray(byteOffset ?? 0, (byteOffset ?? 0) + byteLength), rest);
  }
  const accessors = keepAcc.map((i) => ({ ...json.accessors[i], bufferView: json.accessors[i].bufferView === undefined ? undefined : viewMap.get(json.accessors[i].bufferView) }));
  const addAcc = (data, type, isTime) => {
    const view = push(Buffer.from(data.buffer, data.byteOffset, data.byteLength));
    const acc = { bufferView: view, componentType: 5126, count: data.length / SIZE[type], type };
    if (isTime) {
      acc.min = [data[0]];
      acc.max = [data[data.length - 1]];
    }
    accessors.push(acc);
    return accessors.length - 1;
  };
  const timeCache = new Map();
  let before = 0;
  let after = 0;
  for (const an of json.animations ?? [])
    for (const s of an.samplers) {
      const times = floats(json, bin, s.input);
      const vals = floats(json, bin, s.output);
      const type = json.accessors[s.output].type;
      const n = SIZE[type];
      const path = an.channels.find((c) => an.samplers[c.sampler] === s)?.target.path;
      const interp = s.interpolation ?? 'LINEAR';
      if (!times || !vals || interp === 'CUBICSPLINE' || path === 'weights') throw new Error(`unsupported track (${interp}, ${path})`);
      const step = interp === 'STEP';
      const quat = path === 'rotation';
      const keep = reduce(times, vals, n, step, quat);
      const t2 = new Float32Array(keep.map((k) => times[k]));
      const v2 = new Float32Array(keep.length * n);
      keep.forEach((k, j) => {
        for (let c = 0; c < n; c++) v2[j * n + c] = vals[k * n + c];
      });
      // check the reduced track against every original key
      const got = new Float32Array(n);
      const want = new Float32Array(n);
      for (let k = 0; k < times.length; k++) {
        for (let c = 0; c < n; c++) want[c] = vals[k * n + c];
        sample(t2, v2, n, times[k], step, quat, got);
        if (!close(got, want, n, quat) && !(keep.length === 1 && close(v2, want, n, quat))) throw new Error(`track check failed at key ${k}`);
      }
      before += times.length;
      after += keep.length;
      const key = t2.join(',');
      let input = timeCache.get(key);
      if (input === undefined) timeCache.set(key, (input = addAcc(t2, 'SCALAR', true)));
      s.input = input;
      s.output = addAcc(v2, type, false);
    }
  // point everything that named an accessor at its new index
  for (const m of json.meshes ?? [])
    for (const p of m.primitives) {
      for (const k of Object.keys(p.attributes)) p.attributes[k] = accMap.get(p.attributes[k]);
      if (p.indices !== undefined) p.indices = accMap.get(p.indices);
      for (const t of p.targets ?? []) for (const k of Object.keys(t)) t[k] = accMap.get(t[k]);
      const dr = p.extensions?.KHR_draco_mesh_compression;
      if (dr) dr.bufferView = viewMap.get(dr.bufferView);
    }
  for (const sk of json.skins ?? []) if (sk.inverseBindMatrices !== undefined) sk.inverseBindMatrices = accMap.get(sk.inverseBindMatrices);
  for (const img of json.images ?? []) if (img.bufferView !== undefined) img.bufferView = viewMap.get(img.bufferView);
  json.accessors = accessors;
  json.bufferViews = newViews;
  const newBin = Buffer.concat([...parts, Buffer.alloc((4 - (at % 4)) % 4)]);
  json.buffers = [{ byteLength: newBin.length }];
  let js = Buffer.from(JSON.stringify(json), 'utf8');
  js = Buffer.concat([js, Buffer.alloc((4 - (js.length % 4)) % 4, 0x20)]);
  const chunk = (type, data) => {
    const h = Buffer.alloc(8);
    h.writeUInt32LE(data.length, 0);
    h.writeUInt32LE(type, 4);
    return Buffer.concat([h, data]);
  };
  const head = Buffer.alloc(12);
  head.writeUInt32LE(0x46546c67, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(12 + 8 + js.length + 8 + newBin.length, 8);
  return { out: Buffer.concat([head, chunk(0x4e4f534a, js), chunk(0x004e4942, newBin)]), before, after };
}

for (const file of args) {
  const size = fs.statSync(file).size;
  try {
    const r = shrink(file);
    if (!r) {
      console.log(`${file}: no animations`);
      continue;
    }
    fs.writeFileSync(file, r.out);
    console.log(`${file}: keys ${r.before} -> ${r.after}, ${(size / 1048576).toFixed(2)}M -> ${(r.out.length / 1048576).toFixed(2)}M`);
  } catch (e) {
    console.log(`${file}: left alone (${e.message})`);
  }
}
