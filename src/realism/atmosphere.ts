import * as THREE from 'three/webgpu';
import {
  abs, attribute, cameraPosition, color, diffuseColor, dot, exp, normalView, positionViewDirection, float, fog, fract, length, max, mix, mx_noise_float, normalize, normalWorld, pmremTexture, positionWorld,
  pow, select, sin, smoothstep, step, texture, time, uniform, uv, vec2, vec3,
} from 'three/tsl';
import { rng } from '../world/noise';

const mkV3 = () => uniform(new THREE.Vector3());
const mkV2 = () => uniform(new THREE.Vector2());
const mkC3 = () => uniform(new THREE.Color());

/**
 * Faked light shafts, as in the forest scene: narrow additive beams leaning along the sun through
 * small gaps in the canopy, nearly parallel, a few to a gap; all one instanced mesh. Each beam fades
 * at its edges (seen side-on), toward its ends, and as the camera walks into it.
 */
export function createShafts(opts: { spots: { x: number; z: number; y: number }[]; sunDir: THREE.Vector3; tint?: THREE.Color; strength?: number | THREE.Node<'float'> }) {
  const LEN = 34;
  const geo = new THREE.CylinderGeometry(0.2, 0.3, LEN, 10, 1, true).translate(0, LEN / 2, 0);
  const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false });
  const view = normalize(cameraPosition.sub(positionWorld));
  const edge = pow(abs(dot(normalWorld, view)), 1.4);
  const along = uv().y;
  const ends = smoothstep(0.0, 0.12, along).mul(smoothstep(1.0, 0.45, along));
  const near = smoothstep(4.0, 18.0, length(positionWorld.sub(cameraPosition)));
  const shimmer = sin(time.mul(0.4).add(positionWorld.x.mul(0.3))).mul(0.15).add(0.85);
  mat.colorNode = color(opts.tint ?? new THREE.Color(1.0, 0.86, 0.62)).mul(edge.mul(ends).mul(near).mul(shimmer).mul(opts.strength ?? 0.075));
  const mesh = new THREE.InstancedMesh(geo, mat, opts.spots.length);
  const up = new THREE.Vector3(0, 1, 0);
  const q = new THREE.Quaternion();
  const m4 = new THREE.Matrix4();
  const r = rng(61);
  const widths = opts.spots.map(() => 0.5 + r() * 1.3);
  /** Lean the beams along a new sun direction. */
  const aim = (sunDir: THREE.Vector3) => {
    q.setFromUnitVectors(up, sunDir.clone().normalize());
    opts.spots.forEach((s, i) => {
      m4.compose(new THREE.Vector3(s.x, s.y, s.z), q, new THREE.Vector3(widths[i], 1, widths[i]));
      mesh.setMatrixAt(i, m4);
    });
    mesh.instanceMatrix.needsUpdate = true;
  };
  aim(opts.sunDir);
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  return Object.assign(mesh, { aim });
}

/** Spores and dust drifting in the air around the camera, catching the light. */
export function createDust(opts: { count: number; box: number; sunDir: ReturnType<typeof mkV3> }) {
  const pos = new Float32Array(opts.count * 3);
  const seed = new Float32Array(opts.count);
  const r = rng(73);
  for (let i = 0; i < opts.count; i++) {
    pos.set([r(), r(), r()], i * 3);
    seed[i] = r();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
  const mat = new THREE.PointsNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true });
  const p = attribute<'vec3'>('position', 'vec3');
  const s = attribute<'float'>('seed', 'float');
  const B = float(opts.box);
  // each mote drifts slowly; the cloud wraps around the camera so it never runs out
  const drift = vec3(sin(time.mul(0.2).add(s.mul(40.0))).mul(0.04), time.mul(0.012).mul(s.add(0.3)), time.mul(0.03));
  const local = fract(p.add(drift).sub(cameraPosition.div(B))).sub(0.5).mul(B);
  mat.positionNode = cameraPosition.add(local);
  const d = length(local);
  const twinkle = sin(time.mul(s.mul(2.0).add(0.6)).add(s.mul(60.0))).mul(0.5).add(0.5);
  mat.colorNode = mix(color(0.9, 0.85, 0.7), color(1.0, 0.75, 0.45), s).mul(twinkle.mul(0.7).add(0.3)).mul(smoothstep(B.mul(0.5), B.mul(0.2), d)).mul(1.4);
  mat.sizeNode = float(0.035).add(s.mul(0.03));
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  void opts.sunDir;
  return pts;
}

type DirectArgs = Parameters<THREE.PhysicalLightingModel['direct']>;
type DirectInput = { lightDirection: ReturnType<typeof vec3>; lightColor: ReturnType<typeof vec3>; reflectedLight: { directDiffuse: ReturnType<typeof vec3> } };

/**
 * Light passing through thin leaves, blades and petals. It is part of the direct lighting, so it is
 * shadowed like the rest: a blade glows when the sun behind it reaches it, and not in a tree's shadow.
 * A sharp lobe when looking toward the light, plus a soft glow on the side facing away from it.
 */
class TranslucentLightingModel extends THREE.PhysicalLightingModel {
  constructor(private strength: object, private power: number, private wrap: number) {
    super();
  }
  direct(input: DirectArgs[0], builder: DirectArgs[1]) {
    super.direct(input, builder);
    const { lightDirection, lightColor, reflectedLight } = input as unknown as DirectInput;
    const toward = pow(max(dot(positionViewDirection.negate(), lightDirection), 0.0), this.power);
    const back = max(dot(normalView.negate(), lightDirection), 0.0).mul(this.wrap);
    reflectedLight.directDiffuse.addAssign(diffuseColor.rgb.mul(lightColor).mul(toward.add(back)).mul(this.strength as ReturnType<typeof float>));
  }
}

/** Gives a material shadowed translucency (see TranslucentLightingModel). */
export function translucent(m: THREE.MeshStandardNodeMaterial, strength: object | number, power = 3, wrap = 0.12) {
  const s = typeof strength === 'number' ? float(strength) : strength;
  (m as unknown as { setupLightingModel: () => THREE.PhysicalLightingModel }).setupLightingModel = () => new TranslucentLightingModel(s, power, wrap);
  return m;
}

/**
 * Haze for golden hour: height fog that thickens toward the ground, a thin aerial haze so distant
 * trees fade, and low mist banks drifting between the trees (thick in some places, clear in others).
 * Its colour is the sky's own colour along the horizon in that direction (blurred), warmed and
 * brightened toward the sun and cooled away from it, so the land melts into the sky behind it.
 */
/** A number, or a float node (e.g. a uniform) to change at runtime without rebuilding materials. */
type Num = number | THREE.Node<'float'>;
const num = (v: Num) => (typeof v === 'number' ? float(v) : v);

/** 1 while the camera is under the river or lake: the haze turns to murky water. `light` dims it by night. */
export const submerged = { on: uniform(0), light: uniform(1) };
const WATER_Y_FOG = float(0);

export function hazeFog(o: {
  sky: THREE.Texture;
  sunDir: ReturnType<typeof mkV3>;
  sunColor: ReturnType<typeof mkC3>;
  heightTex: THREE.Texture;
  extent: number;
  /** Aerial haze per metre (whole scene). */
  aerial: Num;
  /** Ground fog density at height 0 and how fast it thins with height (per metre). */
  ground: Num;
  falloff: Num;
  /** Mist bank density and its height above the ground (m). */
  mist: Num;
  mistHeight: Num;
  /** Scales the sky colour (match scene.backgroundIntensity). */
  brightness: Num;
}) {
  const d = positionWorld.sub(cameraPosition);
  const dist = length(d);
  const dir = d.div(dist.max(1e-3));
  // height fog integrated along the view ray (exact for an exponential atmosphere)
  const b = num(o.falloff);
  const k = dir.y.mul(dist).mul(b);
  const kk = k.abs().max(1e-3).mul(k.sign().add(k.equal(0).toFloat()));
  const along = select(k.abs().greaterThan(1e-3), float(1).sub(exp(kk.negate())).div(kk), float(1));
  const heightDepth = num(o.ground).mul(exp(cameraPosition.y.mul(b).negate())).mul(dist).mul(along);
  // mist banks: clumps of low mist round the trunks, beyond a few metres, drifting slowly
  const groundY = texture(o.heightTex, positionWorld.xz.add(o.extent).div(o.extent * 2)).level(float(0)).r;
  const above = positionWorld.y.sub(groundY).max(0.0);
  const drift = vec2(time.mul(0.25), time.mul(0.11));
  const bank = smoothstep(-0.1, 0.55, mx_noise_float(vec3(positionWorld.xz.add(drift).mul(0.018), 2.0)).add(mx_noise_float(vec3(positionWorld.xz.sub(drift).mul(0.06), 5.0)).mul(0.3)));
  const mistDepth = num(o.mist).mul(bank).mul(exp(above.div(num(o.mistHeight)).negate())).mul(smoothstep(8.0, 45.0, dist)).mul(dist.min(120.0));
  const depth = num(o.aerial).mul(dist).add(heightDepth).add(mistDepth);
  const factor = float(1).sub(exp(depth.negate()));
  // the colour of the sky just above the horizon in this direction
  const skyNode = pmremTexture(o.sky, vec3(dir.x, dir.y.max(0.03).add(0.04), dir.z), float(0.55));
  const horizon = skyNode.rgb;
  const toSun = dot(dir.xz.normalize(), o.sunDir.xz.normalize()).mul(0.5).add(0.5);
  const sunward = pow(toSun, 6.0);
  const glow = pow(max(dot(dir, o.sunDir), 0.0), 24.0);
  const warm = vec3(1.08, 0.94, 0.78);
  const cool = vec3(0.82, 0.92, 1.12);
  // the sun's disc smeared into the blurred sky would turn the haze white: cap its brightness
  const raw = horizon.mul(mix(cool, warm, sunward)).mul(num(o.brightness));
  const lum = dot(raw, vec3(0.2126, 0.7152, 0.0722));
  const col = raw.div(lum.div(mix(0.35, 0.75, sunward)).max(1.0)).add(o.sunColor.mul(glow.mul(0.25)));
  // swap skies at runtime without a rebuild: hazeFog(...).sky.value = otherHdr
  const murk = float(1).sub(exp(dist.mul(0.032).pow(2).negate()));
  const deep = vec3(0.043, 0.227, 0.235).mul(submerged.light.max(0.12));
  // from above the surface, the water swallows what lies under it within a few metres: only the
  // shallows show, so the wreck and the deep bed are found by diving
  const below = WATER_Y_FOG.sub(positionWorld.y);
  const wet = below.div(cameraPosition.y.sub(positionWorld.y).max(1e-3)).clamp(0, 1).mul(step(0.02, below)).mul(float(1).sub(submerged.on));
  const swallow = float(1).sub(exp(dist.mul(wet).mul(0.55).negate())).mul(wet.greaterThan(0).toFloat());
  const dark = vec3(0.012, 0.03, 0.03).mul(submerged.light.max(0.15));
  const c = mix(mix(col, deep, submerged.on), dark, swallow);
  return Object.assign(fog(c, max(mix(factor, murk, submerged.on), swallow)), { sky: skyNode });
}

/** Shared state of the sunlit patches: the canopy's height, how much shade it casts, and whether it is on. */
export const dapple = { y: uniform(0), cut: uniform(0), on: uniform(0), wind: uniform(new THREE.Vector2(1, 0)) };

/** The canopy's pattern at a point on its plane: below `cut` is leaf (shade), above is a gap (sun). */
function canopy(xz: (typeof positionWorld)['xz']) {
  const drift = dapple.wind.mul(time.mul(0.35));
  const big = mx_noise_float(vec3(xz.mul(0.07).sub(drift.mul(0.07)), time.mul(0.02)));
  const leafy = mx_noise_float(vec3(xz.mul(0.45).sub(drift.mul(0.45)), time.mul(0.15)));
  return big.mul(0.75).add(leafy.mul(0.25));
}

/**
 * How much sun reaches a world point through the canopy (1 = full sun). The direct light already
 * gets this from the shadow map; materials use it for what the shadow map cannot reach, such as
 * light glowing through blades, petals and leaves.
 */
export function sunLit(p: typeof positionWorld, sunDir: ReturnType<typeof mkV3>) {
  // follow the sun ray up from the point to the canopy's plane
  const up = dapple.y.sub(p.y).max(0.0).div(sunDir.y.max(0.05));
  const at = p.xz.add(sunDir.xz.mul(up));
  const lit = smoothstep(dapple.cut.sub(0.05), dapple.cut.add(0.05), canopy(at));
  return mix(float(1), lit, dapple.on);
}

/**
 * Sunlit patches: an invisible canopy that only casts shadows. It hangs a few metres up along the sun
 * ray above the point you look at, and its holes (drifting noise, large gaps with leafy edges) let
 * the real sun through, so grass, flowers, trunks and blossom all fall in and out of moving pools of
 * light, with soft-edged shade between them. `coverage` is the fraction of ground in shade.
 */
export function createDapple(opts: { windDir: ReturnType<typeof mkV2>; coverage?: number; size?: number }) {
  const S = opts.size ?? 110;
  const geo = new THREE.PlaneGeometry(S, S).rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicNodeMaterial({ colorWrite: false, depthWrite: false, side: THREE.DoubleSide });
  dapple.wind.value.copy(opts.windDir.value);
  dapple.cut.value = ((opts.coverage ?? 0.5) - 0.5) * 0.9;
  dapple.on.value = 1;
  mat.maskShadowNode = canopy(positionWorld.xz).lessThan(dapple.cut);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  mesh.onBeforeRender = () => {
    dapple.y.value = mesh.position.y;
  };
  return mesh;
}
