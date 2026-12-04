import * as THREE from 'three/webgpu';
import { abs, atan, attribute, cameraPosition, cos, cross, float, floor, fract, length, min, mix, normalize, positionGeometry, select, sin, smoothstep, step, varying, vec2, vec3 } from 'three/tsl';
import { rng } from './noise';
import { flowerScale, skin, wrapped, type Shared } from './grass';
import { quality } from '../engine/quality';
import { BLOSSOM } from './blossomField';
import { blossomAt, gNoise, plotMask, type F, type V2, type V3 } from './nodes';
import { wind } from './wind';
import { WATER_LEVEL } from './worldgen';

// sized from the quality settings when the field is built (reference: 90k flowers over a 44 m patch)
let COUNT = 90_000;
let PATCH = 44; // metres of flowers carried around the player
const PETALS = 6;
const STAMENS = 6;
// a rounded petal: base, widest a third of the way out, narrowing to the tip
const PETAL: [number, number][] = [[0, 0], [-1, 0.4], [1, 0.4], [-0.55, 0.8], [0.55, 0.8], [0, 1]];
const PETAL_TRIS = [0, 1, 2, 1, 3, 2, 2, 3, 4, 3, 5, 4];

/**
 * Fields of flowers in the Blossom Fields: red spider lilies (petals swept back, long stamens arching
 * out), white flowers and pink cosmos (open cups round a yellow eye). Every flower is real geometry:
 * a stem, six shaped petals and six stamens, swaying with the grass, parting round the player and
 * glowing where the sun shines through. Like the grass, one patch of flowers travels with the player.
 */
export function createBlossom(sh: Shared) {
  const qs = quality();
  PATCH = Math.round(qs.flowerRange);
  COUNT = Math.round(90_000 * qs.flowerDensity * (PATCH / 44) ** 2);
  const vertsPer = 4 + PETALS * PETAL.length + STAMENS * 4;
  const pos = new Float32Array(COUNT * vertsPer * 3);
  const part = new Float32Array(COUNT * vertsPer);
  const seed = new Float32Array(COUNT * vertsPer * 4);
  const idx = new Uint32Array(COUNT * (6 + PETALS * PETAL_TRIS.length + STAMENS * 6));
  const r = rng(5151);
  let ii = 0;
  for (let f = 0; f < COUNT; f++) {
    const s = [r(), r(), r(), r()];
    const o = f * vertsPer;
    let v = o;
    const put = (x: number, y: number, k: number, p: number) => {
      pos.set([x, y, k], v * 3);
      part[v] = p;
      seed.set(s, v * 4);
      v++;
    };
    const quad = (a: number) => {
      idx.set([a, a + 1, a + 2, a + 1, a + 3, a + 2], ii);
      ii += 6;
    };
    quad(v);
    put(-1, 0, 0, 0), put(1, 0, 0, 0), put(-1, 1, 0, 0), put(1, 1, 0, 0);
    for (let k = 0; k < PETALS; k++) {
      const a = v;
      for (const [x, y] of PETAL) put(x, y, k, 1);
      for (const t of PETAL_TRIS) idx[ii++] = a + t;
    }
    for (let k = 0; k < STAMENS; k++) {
      quad(v);
      put(-1, 0, k, 2), put(1, 0, k, 2), put(-1, 1, k, 2), put(1, 1, k, 2);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('part', new THREE.BufferAttribute(part, 1));
  geo.setAttribute('seed', new THREE.BufferAttribute(seed, 4));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));

  const S = attribute<'vec4'>('seed', 'vec4');
  const P = attribute<'float'>('part', 'float');
  const x = positionGeometry.x;
  const t = positionGeometry.y;
  const k = floor(positionGeometry.z.add(0.5));
  const centre = wrapped(S.xy, PATCH, sh.center);
  const dist = length(centre.sub(sh.center));
  const r1 = fract(S.w.mul(13.7).add(S.x.mul(2.3)));
  const r2 = fract(S.z.mul(7.3).add(S.w.mul(3.1)));
  const bl = blossomAt(centre, S.xyz.sub(0.5).mul(0.12));
  const ground = sh.heightAt(centre);
  const alive = step(S.w, bl.w).mul(step(WATER_LEVEL + 0.4, ground)).mul(smoothstep(PATCH * 0.5, PATCH * 0.42, dist)).mul(step(0.5, sh.cleared(centre))).mul(step(plotMask(centre), 0.05));
  const lily = bl.x;
  const white = bl.y;
  const pink = bl.z;
  const isLily = lily.greaterThan(0.5);
  const root = vec3(centre.x, ground.sub(0.02), centre.y);
  // far flowers grow a little so a field still reads as a sheet of colour
  const far = smoothstep(10.0, PATCH * 0.5, dist);
  const stemH = lily.mul(mix(0.42, 0.66, r1)).add(white.mul(mix(0.34, 0.54, r1))).add(pink.mul(mix(0.55, 0.85, r1))).mul(alive);
  const L = lily.mul(0.085).add(white.mul(0.055)).add(pink.mul(0.07)).mul(r2.mul(0.3).add(0.85)).mul(far.mul(0.7).add(1)).mul(alive).mul(flowerScale);
  // wind: the same rolling gusts as the grass, and the player parts them
  const drift = wind.dir.mul(wind.time);
  const wave = gNoise(root.xz.sub(drift.mul(5.0)).mul(0.045)).mul(0.65).add(gNoise(root.xz.sub(drift.mul(8.0)).mul(0.16)).mul(0.35));
  const gust = smoothstep(0.32, 0.86, wave);
  const windK = sh.windy.mul(0.9).add(0.35);
  let sway: V2 = wind.dir.mul(gust.mul(0.3).add(0.06).add(sin(wind.time.mul(2.3).add(S.y.mul(6.28))).mul(0.04))).mul(windK).mul(wind.strength);
  sway = sway.add(vec2(S.y.sub(0.5), S.x.sub(0.5)).mul(0.25));
  const away = root.xz.sub(sh.center);
  sway = sway.add(normalize(away.add(vec2(1e-4))).mul(smoothstep(0.25, 1.2, length(away)).oneMinus().mul(1.2)));
  const sl = min(length(sway), 1.1);
  sway = normalize(sway.add(vec2(1e-5))).mul(sl);
  const top = root.add(vec3(sway.x.mul(stemH), stemH.mul(float(1).sub(sl.mul(sl).mul(0.3))), sway.y.mul(stemH)));
  // the head faces up, nodding with the wind; cosmos turn further to the side
  const up = normalize(vec3(S.x.sub(0.5), 0, S.y.sub(0.5)).mul(pink.mul(0.6).add(0.6)).add(vec3(sway.x, 0, sway.y).mul(0.6)).add(vec3(0, 1, 0)));
  const b1 = normalize(cross(up, vec3(0, 0, 1)));
  const b2 = cross(up, b1);
  const toCam = cameraPosition.sub(root);
  const camA = atan(toCam.x, toCam.z);
  const camSide = vec3(cos(camA), 0, sin(camA).negate());
  const spoke = (a: F) => ({ hor: b1.mul(cos(a)).add(b2.mul(sin(a))), acr: b1.mul(sin(a)).negate().add(b2.mul(cos(a))) });

  // stem, gently curved, facing the camera
  const stemPos = root
    .add(vec3(sway.x.mul(t).mul(t).mul(stemH), t.mul(stemH).mul(float(1).sub(sl.mul(sl).mul(0.3).mul(t))), sway.y.mul(t).mul(t).mul(stemH)))
    .add(camSide.mul(x.mul(0.0035).mul(far.add(1)).mul(alive)));
  const stemN = normalize(vec3(sin(camA), 0.6, cos(camA)));
  const stemC = mix(vec3(0.07, 0.13, 0.04), vec3(0.16, 0.28, 0.07), t).mul(select(isLily, float(0.85), float(1)));

  // petal: lilies spring up then curl right back; white cup upward; cosmos open flat
  const pa = k.div(PETALS).mul(6.2832).add(S.x.mul(6.2832));
  const ps = spoke(pa);
  const e0 = lily.mul(0.95).add(white.mul(0.45)).add(pink.mul(0.12));
  const curl = lily.mul(3.0).sub(white.mul(0.5)).add(pink.mul(0.25));
  const e = e0.sub(curl.mul(t).mul(0.5));
  const pDir = ps.hor.mul(cos(e)).add(up.mul(sin(e)));
  const pw = lily.mul(0.15).add(white.mul(0.42)).add(pink.mul(0.5));
  const petalPos = top.add(pDir.mul(L).mul(t)).add(ps.acr.mul(x.mul(pw).mul(L)));
  const petalN = normalize(cross(ps.acr, pDir));
  const lilyC = mix(vec3(0.38, 0.01, 0.015), mix(vec3(0.6, 0.012, 0.02), vec3(0.72, 0.03, 0.03), r2), smoothstep(0.0, 0.5, t));
  const whiteC = mix(vec3(0.5, 0.58, 0.32), vec3(0.86, 0.86, 0.82).mul(r2.mul(0.08).add(0.92)), smoothstep(0.0, 0.4, t));
  const pinkBase = mix(mix(vec3(0.78, 0.2, 0.42), vec3(0.95, 0.55, 0.7), r2), vec3(0.88, 0.8, 0.84), step(0.9, r1));
  const pinkC = mix(pinkBase.mul(vec3(0.7, 0.45, 0.6)), pinkBase, smoothstep(0.0, 0.35, t));
  // each petal catches the light a little differently; a paler midrib, darker edges
  const petalC = lilyC.mul(lily).add(whiteC.mul(white)).add(pinkC.mul(pink))
    .mul(fract(k.mul(0.618).add(S.y.mul(3.7))).mul(0.14).add(0.86))
    .mul(float(1).sub(x.mul(x).mul(0.22)))
    .mul(float(1).sub(abs(x)).mul(0.08).add(1));

  // stamens: on lilies long red threads arching out past the petals, tipped with pollen;
  // on the others a flat yellow eye
  const sa = k.div(STAMENS).mul(6.2832).add(S.x.mul(6.2832)).add(0.5);
  const ss = spoke(sa);
  const notLily = lily.oneMinus();
  const se = lily.mul(float(1.3).sub(t.mul(1.2))).add(notLily.mul(0.1));
  const sDir = ss.hor.mul(cos(se)).add(up.mul(sin(se)));
  const Ls = L.mul(lily.mul(2.1).add(notLily.mul(0.26)));
  const sw = lily.mul(0.0018).mul(far.mul(2.0).add(1)).add(notLily.mul(Ls).mul(0.5));
  const stamenPos = top.add(up.mul(0.003)).add(sDir.mul(Ls).mul(t)).add(ss.acr.mul(x.mul(sw)).mul(select(isLily, float(1), t.mul(-0.6).add(1))));
  const stamenC = select(isLily, mix(vec3(0.6, 0.02, 0.02), vec3(0.35, 0.2, 0.05), step(0.88, t)), vec3(0.85, 0.58, 0.05));

  const isStem = P.lessThan(0.5);
  const isPetal = P.lessThan(1.5);
  const pick = (a: V3, b: V3, c: V3): V3 => select(isStem, a, select(isPetal, b, c));
  const tl = sh.landLight(centre);
  const col = pick(stemC, petalC, stamenC).mul(mix(0.45, 1.0, tl.x).mul(mix(0.65, 1.0, tl.y)));

  const mat = new THREE.MeshLambertNodeMaterial({ side: THREE.DoubleSide });
  mat.positionNode = pick(stemPos, petalPos, stamenPos);
  skin(mat, sh, varying(col), select(isStem, float(0.25), float(1)).mul(tl.x), pick(stemN, petalN, up));
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  return {
    mesh,
    /** Only drawn near the fields. */
    update(focus: THREE.Vector3) {
      mesh.visible = Math.hypot(focus.x - BLOSSOM.x, focus.z - BLOSSOM.z) < BLOSSOM.r + PATCH;
    },
  };
}
