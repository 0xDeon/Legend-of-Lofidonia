import * as THREE from 'three/webgpu';
import { cameraViewMatrix, dot, float, max, mix, mx_noise_vec3, positionViewDirection, positionWorld, pow, reflector, texture, time, vec2, vec3, vec4 } from 'three/tsl';
import { mirrorPass } from './mirror';
import type { createRipples } from './ripples';

type F = THREE.Node<'float'>;

/**
 * Open water, dark and glassy with the sky in it: a flat rectangle at height `y`, centred on (x, z).
 * Rings spread where anyone wades (from the shared ripple field) and the wind stirs a fine chop.
 * Low tier: the sky (and moon) from the environment map only. With `mirror`: a true reflection of the
 * scene above (layer 0 only, see mirrorPass), bent by the ripples, drawn only while the camera is
 * within `near` metres of the rectangle; each mirror is a second render of the scene, so keep few.
 */
export function createWater(o: {
  x: number;
  z: number;
  width: number;
  depth: number;
  y: number;
  ripples: ReturnType<typeof createRipples>;
  /** 0..1 at world xz: where the surface shows (default 0.92 everywhere). */
  opacity?: (xz: THREE.Node<'vec2'>) => F;
  /** Shadow-casting lights whose maps the mirror reuses; omit for no mirror. */
  mirror?: () => THREE.DirectionalLight[];
  near?: number;
}) {
  const r = o.ripples;
  const rUV = positionWorld.xz.sub(r.centre).div(r.extent * 2).add(0.5);
  const e = 1 / 256;
  const cellM = (r.extent * 2) / 256;
  const rh = (d: [number, number]) => texture(r.texture, rUV.add(vec2(...d))).r;
  const ring = vec2(rh([e, 0]).sub(rh([-e, 0])), rh([0, e]).sub(rh([0, -e]))).div(2 * cellM);
  const wind1 = mx_noise_vec3(vec3(positionWorld.xz.mul(0.6).add(time.mul(vec2(0.25, 0.1))), time.mul(0.3))).xy;
  const wind2 = mx_noise_vec3(vec3(positionWorld.xz.mul(2.1).sub(time.mul(vec2(0.15, 0.3))), time.mul(0.5))).xy;
  const slope = ring.add(wind1.mul(0.03)).add(wind2.mul(0.015));
  const normal = cameraViewMatrix.mul(vec4(vec3(slope.x.negate(), 1, slope.y.negate()).normalize(), 0)).xyz.normalize();
  const opacity = o.opacity ? o.opacity(positionWorld.xz) : float(0.92);
  const material = () => {
    const m = new THREE.MeshStandardNodeMaterial({ transparent: true, depthWrite: false, metalness: 0, roughness: 0.04 });
    m.colorNode = vec3(0.025, 0.04, 0.035);
    m.normalNode = normal;
    m.opacityNode = opacity;
    return m;
  };
  const low = material();
  let high: THREE.MeshStandardNodeMaterial | null = null;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(o.width, o.depth, 1, 1).rotateX(-Math.PI / 2), low);
  mesh.position.set(o.x, o.y, o.z);
  mesh.name = 'water';
  if (o.mirror) {
    const mirror = reflector({ resolutionScale: 0.5, bounces: false });
    // the mirror plane rides on the water so it is at its height and its world matrix is kept up to date
    mirror.target.rotateX(-Math.PI / 2);
    mesh.add(mirror.target);
    mirrorPass(mirror, o.mirror);
    mirror.uvNode = mirror.uvNode!.add(slope.mul(0.04));
    high = material();
    const facing = max(dot(normal, positionViewDirection), 0);
    high.envNode = vec3(0);
    high.emissiveNode = mirror.rgb.mul(mix(0.25, 1, pow(float(1).sub(facing), 5)));
  }
  const near = o.near ?? 120;
  return {
    mesh,
    /** Swap to the mirror only while the camera is near the water. */
    update(camera: THREE.Camera) {
      const p = camera.position;
      const d = Math.hypot(Math.max(0, Math.abs(p.x - o.x) - o.width / 2), Math.max(0, Math.abs(p.z - o.z) - o.depth / 2));
      mesh.material = high && d < near ? high : low;
    },
  };
}
