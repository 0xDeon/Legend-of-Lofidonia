import * as THREE from 'three/webgpu';
import { float, length, mix, mx_noise_float, smoothstep, uniform, uv, vec3 } from 'three/tsl';

const MOON_DIST = 900;
/** The moon's disc: 1.6 degrees across, larger than the real 0.5 so it reads on a screen as the eye sees it. */
const MOON_R = MOON_DIST * Math.tan(THREE.MathUtils.degToRad(0.8));
const STAR_DIST = 800;

/**
 * Turns the photographed night sky from grey-black to the deep navy of a clear night: each texel is
 * cooled and a faint blue glow, brightest at the horizon, is laid under it. The same texture lights
 * the scene and colours the haze, so the land and the distance take on the blue too. `bg` is the
 * scene's background intensity, folded out so the glow reads the same whatever it is.
 */
export function navyNight(hdr: THREE.Texture, bg: number) {
  const { data, width, height } = hdr.image as { data: Float32Array; width: number; height: number };
  const horizon = [0.004, 0.011, 0.034];
  const zenith = [0.0015, 0.004, 0.016];
  const cool = [0.22, 0.32, 0.55];
  for (let y = 0; y < height; y++) {
    const elev = Math.abs(0.5 - (y + 0.5) / height) * 2;
    const k = Math.pow(elev, 0.6);
    for (let x = 0; x < width; x++) {
      const j = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) data[j + c] = data[j + c] * cool[c] + (horizon[c] + (zenith[c] - horizon[c]) * k) / bg;
    }
  }
  hdr.needsUpdate = true;
}

/**
 * The night sky's moving parts: the moon, a disc with a soft halo round it, and now and then a
 * shooting star across the upper sky. `moonDir` is where the moon stands (the night sky's brightest
 * point); everything is drawn far off and follows the camera, so it never comes nearer.
 */
export function createNightSky(scene: THREE.Scene, moonDir: THREE.Vector3) {
  const group = new THREE.Group();
  group.name = 'nightSky';
  scene.add(group);

  const p = uv().sub(0.5).mul(2);
  const r = length(p);
  const discMat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide });
  const maria = mx_noise_float(vec3(p.mul(2.2), 1.7)).mul(0.6).add(mx_noise_float(vec3(p.mul(6.5), 4.2)).mul(0.25));
  const limb = float(1).sub(r.mul(r)).max(0).pow(0.3);
  discMat.colorNode = vec3(1.0, 0.97, 0.9).mul(mix(0.68, 1.0, smoothstep(0.1, -0.4, maria))).mul(limb.mul(0.4).add(0.6)).mul(3.2);
  // how much of the night is showing (0 by day), for the day's cycle to fade it in and out
  const amount = uniform(1);
  discMat.opacityNode = smoothstep(1.0, 0.93, r).mul(amount);
  const disc = new THREE.Mesh(new THREE.PlaneGeometry(MOON_R * 2, MOON_R * 2), discMat);

  const haloMat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
  const fall = float(1).sub(r).max(0);
  haloMat.colorNode = vec3(0.55, 0.68, 1.0);
  haloMat.opacityNode = fall.pow(3).mul(0.22).add(fall.pow(12).mul(0.6)).mul(amount);
  const halo = new THREE.Mesh(new THREE.PlaneGeometry(MOON_R * 16, MOON_R * 16), haloMat);
  halo.renderOrder = 1;
  disc.renderOrder = 2;

  const fade = uniform(0);
  const starGeo = new THREE.BufferGeometry();
  const pos = new THREE.BufferAttribute(new Float32Array(12), 3);
  pos.setUsage(THREE.DynamicDrawUsage);
  starGeo.setAttribute('position', pos);
  starGeo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 1, 0, 1, 1]), 2));
  starGeo.setIndex([0, 2, 1, 2, 3, 1]);
  const starMat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
  const along = uv().x;
  const across = float(1).sub(uv().y.sub(0.5).abs().mul(2));
  starMat.colorNode = vec3(0.85, 0.92, 1.0).mul(6);
  starMat.opacityNode = along.pow(2.5).mul(across.pow(1.5)).mul(fade).mul(amount);
  const star = new THREE.Mesh(starGeo, starMat);
  star.visible = false;

  for (const m of [disc, halo, star]) {
    m.frustumCulled = false;
    group.add(m);
  }

  let wait = 20 + Math.random() * 40;
  let t = -1;
  let dur = 0;
  const from = new THREE.Vector3();
  const vel = new THREE.Vector3();
  /** `az` (rad, from +x toward +z) and `elDeg` pick where in the sky; random if left out. */
  const launch = (az = Math.random() * Math.PI * 2, elDeg = 35 + Math.random() * 35) => {
    const el = THREE.MathUtils.degToRad(elDeg);
    from.set(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az));
    // across the sky and a little down, about 20 degrees a second
    const side = new THREE.Vector3(-Math.sin(az), 0, Math.cos(az)).multiplyScalar(Math.random() < 0.5 ? -1 : 1);
    vel.copy(side).addScaledVector(new THREE.Vector3(0, -1, 0), 0.4 + Math.random() * 0.3).normalize().multiplyScalar(0.35);
    dur = 0.6 + Math.random() * 0.4;
    t = 0;
    star.visible = true;
  };
  if (import.meta.env.DEV) Object.assign(window, { __star: (az?: number, el?: number) => (launch(az, el), star) });

  const head = new THREE.Vector3();
  const tail = new THREE.Vector3();
  const toCam = new THREE.Vector3();
  const width = new THREE.Vector3();
  return {
    amount,
    update(dt: number, cam: THREE.Camera) {
      disc.position.copy(cam.position).addScaledVector(moonDir, MOON_DIST);
      halo.position.copy(cam.position).addScaledVector(moonDir, MOON_DIST + 1);
      disc.quaternion.copy(cam.quaternion);
      halo.quaternion.copy(cam.quaternion);

      if (t < 0) {
        wait -= dt;
        if (wait <= 0) (wait = 20 + Math.random() * 40), launch();
        return;
      }
      t += dt;
      const k = t / dur;
      if (k >= 1) {
        t = -1;
        star.visible = false;
        return;
      }
      fade.value = Math.sin(Math.PI * k);
      head.copy(from).addScaledVector(vel, t).normalize().multiplyScalar(STAR_DIST).add(cam.position);
      tail.copy(from).addScaledVector(vel, Math.max(0, t - 0.3)).normalize().multiplyScalar(STAR_DIST).add(cam.position);
      toCam.subVectors(head, cam.position);
      width.subVectors(head, tail).cross(toCam).normalize().multiplyScalar(2.5);
      const a = pos.array as Float32Array;
      const put = (i: number, v: THREE.Vector3, s: number) => {
        a[i * 3] = v.x + width.x * s;
        a[i * 3 + 1] = v.y + width.y * s;
        a[i * 3 + 2] = v.z + width.z * s;
      };
      put(0, tail, -1);
      put(1, tail, 1);
      put(2, head, -1);
      put(3, head, 1);
      pos.needsUpdate = true;
    },
    dispose() {
      scene.remove(group);
      for (const m of [disc, halo, star]) {
        m.geometry.dispose();
        (m.material as THREE.Material).dispose();
      }
      if (import.meta.env.DEV) delete (window as unknown as { __star?: unknown }).__star;
    },
  };
}
