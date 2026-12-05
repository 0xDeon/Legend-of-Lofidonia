import * as THREE from 'three/webgpu';
import { cameraPosition, Discard, dot, float, Fn, fract, hash, instanceIndex, length, max, min, modelViewMatrix, normalize, pow, sin, smoothstep, time, uniform, uv, varying, vec3, vec4 } from 'three/tsl';

const mkV3 = () => uniform(new THREE.Vector3());
const mkC3 = () => uniform(new THREE.Color());
const mkV2 = () => uniform(new THREE.Vector2());
type V3 = ReturnType<typeof mkV3>;
type C3 = ReturnType<typeof mkC3>;
type V2 = ReturnType<typeof mkV2>;

/**
 * Pollen hanging in the sunlight: a cloud of motes that wraps round the camera, carried on the wind.
 * Each one is faint until it sits between you and the sun, where it catches the light and glints, so
 * looking toward the sun shows the air full of it. All on the GPU, no per-frame work.
 */
export function createPollen(o: { count: number; box: number; sunDir: V3; sunColor: C3; windDir: V2 }) {
  const fade = uniform(1);
  const scale = uniform(400);
  const i = instanceIndex.toFloat();
  const s = hash(i.add(0.5));
  const seed = vec3(hash(i.add(11.3)), hash(i.add(27.1)), hash(i.add(43.7)));
  const B = float(o.box);
  const H = B.mul(0.35);
  const drift = vec3(
    o.windDir.x.mul(time.mul(0.25)).add(sin(time.mul(0.3).add(s.mul(40.0))).mul(0.4)),
    sin(time.mul(0.45).add(s.mul(70.0))).mul(0.25).add(time.mul(0.03)),
    o.windDir.y.mul(time.mul(0.25)).add(sin(time.mul(0.27).add(s.mul(55.0))).mul(0.4)),
  );
  const box = vec3(B, H, B);
  const local = fract(seed.add(drift.div(box)).sub(cameraPosition.div(box))).sub(0.5).mul(box);
  const p = cameraPosition.add(local).sub(vec3(0, H.mul(0.25), 0));

  const mat = new THREE.PointsNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: false, fog: false });
  mat.positionNode = p;
  const depth = modelViewMatrix.mul(vec4(p, 1)).z.negate();
  mat.sizeNode = min(float(0.03).add(s.mul(0.025)).mul(scale).div(depth.max(0.1)), 7);
  // forward scattering: a mote glints when it lies toward the sun
  const toward = pow(max(dot(normalize(local), o.sunDir), 0.0), 10.0);
  const edge = smoothstep(B.mul(0.5), B.mul(0.3), length(local.xz)).mul(smoothstep(0.8, 2.5, depth));
  const glow = varying(toward.mul(3.5).add(0.12).mul(edge).mul(fade));
  mat.colorNode = Fn(() => {
    const d = length(uv().sub(0.5));
    const a = smoothstep(0.5, 0.0, d).mul(smoothstep(0.5, 0.0, d)).mul(glow);
    Discard(a.lessThan(0.002));
    return vec4(vec3(1.0, 0.92, 0.7).mul(o.sunColor).mul(a), a);
  })();
  const sprite = new THREE.Sprite(mat);
  sprite.count = o.count;
  sprite.frustumCulled = false;
  sprite.renderOrder = 6;
  return {
    sprite,
    fade,
    resize(height: number) {
      scale.value = height * 0.5;
    },
  };
}
