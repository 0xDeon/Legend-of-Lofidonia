import * as THREE from 'three/webgpu';
import {
  Discard, Fn, dot, exp, float, instancedBufferAttribute, length, max, mix, normalize, positionGeometry, pow, screenDPR, sin, smoothstep, sqrt, uniform, uv, varying, vec3, vec4,
} from 'three/tsl';
import { gNoise, type F, type V2 } from './nodes';

const MOON_DIST = 900;
const STAR_DIST = 1000;

function cFbm(p: V2): F {
  let s: F = float(0);
  let a = 0.5;
  for (let i = 0; i < 5; i++) {
    s = s.add(gNoise(p).mul(a));
    p = p.mul(2.07).add(3.1);
    a *= 0.5;
  }
  return s;
}

/**
 * Night sky drawn around the camera: a full moon with maria and a soft halo, sitting where the
 * moonlight comes from, and a field of stars that twinkle and fade in at dusk.
 */
export function createNightSky() {
  const group = new THREE.Group();

  const uNight = uniform(0);
  const moonMat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false });
  {
    const p = uv().sub(0.5).mul(2.0);
    const r = length(p);
    // disc occupies the inner quarter of the quad; the rest is halo
    const disc = smoothstep(0.26, 0.25, r);
    const q = p.div(0.25);
    const maria = gNoise(q.mul(2.2).add(3.0)).mul(0.6).add(gNoise(q.mul(5.0)).mul(0.4));
    const craters = smoothstep(0.72, 0.8, gNoise(q.mul(9.0).add(11.0)));
    const limb = sqrt(max(0.0, float(1).sub(dot(q, q))));
    const surface = vec3(0.93, 0.94, 0.9)
      .mul(limb.mul(0.28).add(0.72))
      .mul(mix(1.0, 0.72, smoothstep(0.5, 0.75, maria)))
      .mul(float(1).sub(craters.mul(0.15)));
    const halo = exp(r.mul(-5.5)).mul(0.55).add(exp(r.mul(-18.0)).mul(0.5));
    const col = surface.mul(disc).mul(1.6).add(vec3(0.6, 0.7, 1.0).mul(halo).mul(float(1).sub(disc)));
    moonMat.colorNode = vec4(col.mul(uNight), max(disc, halo).mul(uNight));
  }
  const moon = new THREE.Mesh(new THREE.PlaneGeometry(240, 240), moonMat);
  moon.renderOrder = -1;
  moon.frustumCulled = false;
  group.add(moon);

  const N = 2200;
  const pos = new Float32Array(N * 3);
  const seed = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    // upper hemisphere, denser toward a band like the milky way
    const u = Math.random();
    const y = Math.pow(u, 0.8) * 0.98 + 0.02;
    const a = Math.random() * Math.PI * 2;
    const r = Math.sqrt(1 - y * y);
    pos.set([Math.cos(a) * r * STAR_DIST, y * STAR_DIST, Math.sin(a) * r * STAR_DIST], i * 3);
    seed[i] = Math.random();
  }
  const starTime = uniform(0);
  const starMat = new THREE.PointsNodeMaterial({ transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending, sizeAttenuation: false });
  {
    const sd = instancedBufferAttribute<'float'>(seed, 'float');
    const vB = varying(pow(sd, 6.0).mul(1.6).add(0.35).mul(sin(starTime.mul(sd.mul(3.0).add(1.5)).add(sd.mul(60.0))).mul(0.25).add(0.75)));
    starMat.positionNode = instancedBufferAttribute<'vec3'>(pos, 'vec3');
    starMat.sizeNode = pow(sd, 8.0).mul(2.5).add(1.2).div(screenDPR);
    starMat.colorNode = Fn(() => {
      const a = smoothstep(0.5, 0.0, length(uv().sub(0.5))).mul(vB).mul(uNight);
      Discard(a.lessThan(0.01));
      return vec4(vec3(0.85, 0.9, 1.0).mul(a), a);
    })();
  }
  // one instanced quad per star: WebGPU points are always 1px
  const stars = new THREE.Sprite(starMat);
  stars.count = N;
  stars.frustumCulled = false;
  stars.renderOrder = -2;
  group.add(stars);

  // rain clouds: a grey deck rolling over the whole sky, lit from inside by lightning
  const cu = { uCover: uniform(0), uTime: uniform(0), uLight: uniform(new THREE.Color(1, 1, 1)), uFlash: uniform(0), uWind: uniform(new THREE.Vector2(1, 0.3)), uFog: uniform(new THREE.Color()) };
  const cloudMat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false, side: THREE.BackSide });
  {
    const vDir = varying(normalize(positionGeometry));
    // project onto a flat cloud ceiling so clouds shrink toward the horizon
    const up = max(vDir.y, 0.02);
    const p = vDir.xz.div(up).mul(1.6).add(cu.uWind.mul(cu.uTime).mul(0.012));
    const n = cFbm(p);
    const billow = cFbm(p.mul(2.3).sub(cu.uWind.mul(cu.uTime).mul(0.01)));
    const thick = smoothstep(0.38, 0.72, n.mul(0.75).add(billow.mul(0.25)));
    // heavy dark bellies with paler, brighter gaps between them
    const base = mix(vec3(0.78, 0.8, 0.84), vec3(0.4, 0.42, 0.47), thick)
      .mul(cu.uLight)
      .mul(gNoise(p.mul(7.0)).mul(0.2).add(0.9))
      .add(vec3(0.75, 0.8, 1.0).mul(cu.uFlash).mul(thick.mul(0.9).add(0.5)));
    // far away the deck melts into the rain haze, so there is no hard edge against the hills
    const col = mix(cu.uFog, base, smoothstep(0.02, 0.5, vDir.y));
    const a = cu.uCover.mul(mix(0.85, 1.0, thick)).mul(smoothstep(-0.08, 0.04, vDir.y));
    cloudMat.colorNode = vec4(col, a);
  }
  const clouds = new THREE.Mesh(new THREE.SphereGeometry(950, 32, 16), cloudMat);
  clouds.renderOrder = -1;
  clouds.frustumCulled = false;
  clouds.visible = false;

  return {
    clouds,
    group,
    /** Rain cover 0..1, the light reaching the cloud tops, lightning flash 0..1. */
    updateClouds(t: number, camera: THREE.Camera, cover: number, light: THREE.Color, flash: number, wind: THREE.Vector2, fog: THREE.Color) {
      clouds.visible = cover > 0.01;
      if (!clouds.visible) return;
      clouds.position.copy(camera.position);
      const u = cu;
      u.uCover.value = cover;
      u.uTime.value = t;
      u.uLight.value.copy(light);
      u.uFlash.value = flash;
      u.uWind.value.copy(wind);
      u.uFog.value.copy(fog);
    },
    /** moonDir: unit vector toward the moon. night 0..1. overcast hides the sky. */
    update(t: number, camera: THREE.Camera, moonDir: THREE.Vector3, night: number, overcast: number) {
      const show = THREE.MathUtils.smoothstep(night, 0.35, 0.85) * (1 - overcast);
      group.visible = show > 0.01;
      if (!group.visible) return;
      group.position.copy(camera.position);
      moon.position.copy(moonDir).multiplyScalar(MOON_DIST);
      moon.lookAt(camera.position);
      uNight.value = show;
      starTime.value = t;
    },
  };
}
