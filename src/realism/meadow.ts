import * as THREE from 'three/webgpu';
import {
  abs, attribute, cameraPosition, cameraViewMatrix, cos, cross, float, Fn, fract, length, Loop, max, mix, mx_noise_float, normalize, positionGeometry, pow, sin, select, smoothstep, step, texture, time, uniform, uniformArray, varying, vec2, vec3, vec4,
} from 'three/tsl';
import { rng } from '../world/noise';
import { translucent } from './atmosphere';

const mkV2 = () => uniform(new THREE.Vector2());
const mkV3 = () => uniform(new THREE.Vector3());
const mkC3 = () => uniform(new THREE.Color());
type V2 = ReturnType<typeof mkV2>;
type V3 = ReturnType<typeof mkV3>;
type C3 = ReturnType<typeof mkC3>;

/** Grassworks' published palette (sRGB), converted to linear for lighting. */
const lin = (hex: number) => new THREE.Color(hex).convertSRGBToLinear();
const BASE = lin(0x3f7a1a);
const TIP = lin(0x8fd61e);
const VARIATION = lin(0x3fb52a);
const DRY_TIP = lin(0x8c7a3a);
const DRY_BASE = lin(0x3a3212);

type Layer = { patch: number; count: number; segs: number; from: number; to: number; widen: number };

/**
 * Meadow after Grassworks (Muhammad Bilal Khan) as far as its docs describe it: blades live in
 * camera-centred patches that wrap as the camera moves, in three levels of detail whose borders are
 * dithered per blade so no seam shows. Each blade is a ribbon bent along a circular arc, so long
 * blades arch over and droop and cross their neighbours. Colour runs dark at the root to a bright tip,
 * varies blade to blade and patch to patch, with a paler midrib and a fine streak. Wind is domain-warped
 * noise rolling downwind; grass parts around `push`. Receives shadows, casts none (as Grassworks does).
 */
export function createMeadow(opts: {
  heightTex: THREE.Texture;
  extent: number;
  windDir: V2;
  sunDir: V3;
  sunColor: C3;
  push: V3;
  scale?: number;
  /** Places where the grass is kept short (flower fields, the cherry lawn): `k` scales blade length. */
  lawns?: { x: number; z: number; r: number; k: number }[];
  /** 0..1 chance a blade grows at world xz (default 1 everywhere). */
  density?: (xz: THREE.Node<'vec2'>) => THREE.Node<'float'>;
  /** Patches pressed flat, live: x, z and radius in each slot (radius <= 0 is empty). Near rings only. */
  clearings?: THREE.Vector3[];
}) {
  const k = opts.scale ?? 1;
  const layers: Layer[] = [
    // patches sized just past each ring's outer edge, so few blades are spent outside it
    { patch: 33, count: Math.round(265000 * k), segs: 5, from: 0, to: 14, widen: 1 },
    { patch: 64, count: Math.round(230000 * k), segs: 3, from: 14, to: 30, widen: 1.9 },
    { patch: 164, count: Math.round(190000 * k), segs: 1, from: 30, to: 80, widen: 3.6 },
  ];
  const group = new THREE.Group();
  const clear = opts.clearings?.length ? uniformArray(opts.clearings, 'vec3') : null;
  for (const [i, l] of layers.entries()) group.add(layer(l, i, opts, l.to <= 30 ? clear : null));
  return group;
}

function layer(l: Layer, li: number, o: Parameters<typeof createMeadow>[0], clear: ReturnType<typeof uniformArray> | null) {
  // template ribbon: pairs of vertices up the blade, a single tip vertex
  const pos: number[] = [];
  const idx: number[] = [];
  for (let s = 0; s < l.segs; s++) pos.push(-1, s / l.segs, 0, 1, s / l.segs, 0);
  pos.push(0, 1, 0);
  for (let s = 0; s < l.segs - 1; s++) {
    const a = s * 2;
    idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const a = (l.segs - 1) * 2;
  idx.push(a, a + 1, a + 2);
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  const seeds = new Float32Array(l.count * 4);
  const r = rng(101 + li * 31);
  for (let i = 0; i < seeds.length; i++) seeds[i] = r();
  geo.setAttribute('seed', new THREE.InstancedBufferAttribute(seeds, 4));
  geo.instanceCount = l.count;

  const S = attribute<'vec4'>('seed', 'vec4');
  const h1 = fract(S.z.mul(17.13).add(S.w.mul(3.71)));
  const h2 = fract(S.z.mul(41.7).add(S.x.mul(9.3)));
  const h3 = fract(S.w.mul(23.9).add(S.y.mul(5.1)));

  // where this blade stands: its seed wraps inside a patch centred on the camera
  const cam = cameraPosition.xz;
  const P = float(l.patch);
  const xz = cam.add(fract(S.xy.sub(cam.div(P))).sub(0.5).mul(P));
  const dist = length(xz.sub(cam));
  const huv = xz.add(o.extent).div(o.extent * 2);
  const ground = texture(o.heightTex, huv).level(float(0)).r;

  // thick and thin patches; the layer's own ring, its edges dithered blade by blade
  const dens = smoothstep(-0.5, 0.25, mx_noise_float(vec3(xz.mul(0.07), 1.0)).mul(0.65).add(mx_noise_float(vec3(xz.mul(0.33), 2.0)).mul(0.35)))
    .mul(0.7)
    .add(0.3);
  const band = 4.0;
  const inner = l.from === 0 ? float(1) : step(float(l.from - band / 2).add(h2.mul(band)), dist);
  const outer = step(dist, float(l.to - band / 2).add(h3.mul(band)));
  const thin = l.to > 60 ? smoothstep(l.to, l.to * 0.6, dist) : float(1);
  const alive = step(h1, dens.mul(thin).mul(o.density ? o.density(xz) : float(1))).mul(inner).mul(outer);

  // blade size and stance: some stand, many arch over, a few lie nearly flat
  let short = float(1) as unknown as ReturnType<typeof length>;
  for (const w of o.lawns ?? []) short = short.mul(mix(1.0, w.k, smoothstep(w.r, w.r - 6, length(xz.sub(vec2(w.x, w.z))))));
  // pressed flat where an animal lies, so a kill is never lost in the grass
  // one real shader loop, not 32 unrolled copies, to keep the grass shader's build time down
  if (clear) {
    const n = o.clearings?.length ?? 0;
    const pressed = Fn(() => {
      const k = float(1).toVar();
      Loop(n, ({ i }) => {
        const c = clear.element(i) as unknown as ReturnType<typeof vec3>;
        k.mulAssign(select(c.z.greaterThan(0), mix(0.15, 1.0, smoothstep(c.z.mul(0.5), c.z, length(xz.sub(c.xy)))), float(1)));
      });
      return k;
    })();
    short = short.mul(pressed);
  }
  const L = float(0.42).add(pow(S.z, 1.4).mul(0.75)).mul(mix(0.65, 1.15, dens)).mul(alive).mul(short);
  const W = float(0.011).add(S.w.mul(0.012)).mul(float(1).add(dist.div(l.to).mul(l.widen - 1)));
  const yaw = h2.mul(6.2832);
  const face = vec2(sin(yaw), cos(yaw));
  const lean = float(0.3).add(pow(h3, 1.3).mul(1.75));

  // wind: domain-warped noise rolling downwind, gusts layered over a steady breeze, plus flutter
  const p = xz.mul(0.035);
  const warp = vec2(mx_noise_float(vec3(p, 7.0)), mx_noise_float(vec3(p, 13.0))).mul(1.6);
  const roll = o.windDir.mul(time.mul(0.32));
  const gust = smoothstep(-0.35, 0.65, mx_noise_float(vec3(p.add(warp).sub(roll), time.mul(0.04))));
  const ripple = mx_noise_float(vec3(xz.mul(0.25).sub(o.windDir.mul(time.mul(1.4))), 5.0));
  const flutter = sin(time.mul(h1.mul(3.0).add(5.0)).add(h2.mul(40.0))).mul(0.05);
  const windAmt = float(0.22).add(gust.mul(0.75)).add(ripple.mul(0.12)).add(flutter);
  // parted round the player
  const away = xz.sub(o.push.xz);
  const near = smoothstep(1.3, 0.2, length(away));
  const bendV = face.mul(lean).add(o.windDir.mul(windAmt)).add(normalize(away.add(vec2(1e-4, 0))).mul(near.mul(1.6)));
  const B = max(length(bendV), 0.001).min(2.5);
  const dir2 = bendV.div(B);
  const dir = vec3(dir2.x, 0, dir2.y);
  const side = vec3(dir2.y.negate(), 0, dir2.x);

  // the blade follows a circular arc of total angle B
  const t = positionGeometry.y;
  const x = positionGeometry.x;
  const bt = B.mul(t);
  const horiz = L.mul(float(1).sub(cos(bt))).div(B);
  const vert = L.mul(sin(bt)).div(B);
  const taper = float(1).sub(pow(t, 1.8).mul(0.85));
  const root = vec3(xz.x, ground.sub(0.03), xz.y);
  const posW = root.add(dir.mul(horiz)).add(vec3(0, vert, 0)).add(side.mul(x.mul(W).mul(taper)));

  const mat = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide });
  mat.positionNode = posW;
  const tangent = dir.mul(sin(bt)).add(vec3(0, cos(bt), 0));
  const n = normalize(cross(side, tangent).add(side.mul(x).mul(0.35)));
  mat.normalNode = normalize(cameraViewMatrix.mul(vec4(varying(n), 0)).xyz);

  // colour: per blade (fresh green, deep green, straw), per patch, dark at the root
  const patchHue = mx_noise_float(vec3(xz.mul(0.045), 3.0)).mul(0.5).add(0.5);
  const fresh = mix(vec3(TIP.r, TIP.g, TIP.b), vec3(VARIATION.r, VARIATION.g, VARIATION.b), patchHue.mul(0.6).add(h1.mul(0.4)).mul(0.55));
  const dry = smoothstep(0.9, 0.98, h1.mul(0.65).add(patchHue.mul(0.35)));
  // a deeper green band among the fresh light green
  const deep = smoothstep(0.35, 0.6, h2).mul(0.5);
  const tipC = mix(mix(fresh, vec3(BASE.r, BASE.g, BASE.b), deep), vec3(DRY_TIP.r, DRY_TIP.g, DRY_TIP.b), dry).mul(mix(0.88, 1.1, h3));
  const baseC = mix(vec3(BASE.r, BASE.g, BASE.b).mul(0.8), vec3(DRY_BASE.r, DRY_BASE.g, DRY_BASE.b), dry);
  // a little darker at the root, never black
  const ao = mix(0.6, 1.0, smoothstep(0.0, 0.6, t));
  const col = mix(baseC, tipC, smoothstep(0.05, 0.95, t)).mul(ao);
  // a paler midrib and fine lengthwise streaks
  const xv = varying(x);
  const rib = float(1).add(pow(float(1).sub(abs(xv)), 8.0).mul(0.28));
  const streak = sin(xv.mul(11.0).add(varying(h2).mul(30.0))).mul(0.05).add(0.95);
  // gusts lay the blades over and show their paler, glossier undersides: bands of silver roll downwind
  const sheen = varying(gust.mul(smoothstep(0.2, 0.9, t)));
  mat.colorNode = mix(varying(col).mul(rib).mul(streak), vec3(0.42, 0.46, 0.3), sheen.mul(0.22));
  // sheen toward the tip, matte at the root
  mat.roughnessNode = mix(0.9, 0.62, varying(t)).sub(sheen.mul(0.22));
  mat.metalness = 0;
  // a floor of light scattered in from the sky, so blades in shade read green, not black
  mat.emissiveNode = varying(col).mul(0.22);
  // light through the blade when looking toward the sun
  translucent(mat, varying(t).mul(0.55), 3, 0.15);

  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  return mesh;
}
