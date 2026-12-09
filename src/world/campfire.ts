import * as THREE from 'three/webgpu';
import {
  Discard, Fn, abs, cameraPosition, cameraProjectionMatrix, cameraViewMatrix, clamp, float, instancedDynamicBufferAttribute, length, materialColor, mix,
  modelViewMatrix, modelWorldMatrix, normalize, positionGeometry, positionWorld, pow, screenDPR, sin, smoothstep, uniform, uv, vec2, vec3, vec4,
} from 'three/tsl';
import { gNoise, type F, type V2 } from './nodes';

function fFbm(p: V2): F {
  let s: F = float(0);
  let a = 0.5;
  for (let i = 0; i < 4; i++) {
    s = s.add(gNoise(p).mul(a));
    p = p.mul(2.03).add(7.1);
    a *= 0.5;
  }
  return s;
}

/** One flame sheet: rolling noise pushed upward, pinched into a tongue, coloured white-hot to red. */
function flameMaterial(seed: number, uTime: F) {
  const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false });
  // turn about the vertical axis to face the camera
  const centre = modelWorldMatrix.mul(vec4(0, 0, 0, 1)).xyz;
  const d = cameraPosition.sub(centre);
  const toCam = normalize(vec3(d.x, 0, d.z));
  const side = vec3(toCam.z, 0, toCam.x.negate());
  const sx = length(modelWorldMatrix.mul(vec4(1, 0, 0, 0)).xyz);
  const sy = length(modelWorldMatrix.mul(vec4(0, 1, 0, 0)).xyz);
  const world = centre.add(side.mul(positionGeometry.x.mul(sx))).add(vec3(0, positionGeometry.y.mul(sy), 0));
  mat.vertexNode = cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(world, 1));
  mat.colorNode = Fn(() => {
    const uSeed = float(seed);
    const y = uv().y;
    const t = uTime.mul(1.6).add(uSeed.mul(10));
    // licking motion: sideways wobble growing with height
    const x = uv().x.add(gNoise(vec2(y.mul(3).sub(t.mul(1.3)), uSeed)).sub(0.5).mul(0.35).mul(y));
    const n = fFbm(vec2(x.mul(3), y.mul(2.2).sub(t.mul(1.8))));
    // tongue: wide at the base, pinched to a point, torn by noise at the top
    const width = mix(0.42, 0.04, pow(y, 0.8));
    const body = float(1).sub(smoothstep(width.mul(0.45), width, abs(x.sub(0.5))));
    const heat = body.mul(smoothstep(1, 0.15, y.add(float(1).sub(n).mul(0.55)))).mul(smoothstep(0, 0.08, y));
    Discard(heat.lessThan(0.01));
    const c0 = mix(vec3(0.7, 0.08, 0.0), vec3(1.0, 0.42, 0.06), smoothstep(0.1, 0.45, heat));
    const c1 = mix(c0, vec3(1.0, 0.85, 0.45), smoothstep(0.5, 0.85, heat));
    const col = mix(c1, vec3(1.0, 0.97, 0.85), smoothstep(0.85, 1.0, heat));
    return vec4(col.mul(heat).mul(2.2), heat);
  })();
  return mat;
}

type Particle = { p: THREE.Vector3; v: THREE.Vector3; life: number; max: number; size: number };

/**
 * Sized point sprites drawn as one instanced quad per particle (WebGPU points are always 1px).
 * Size in pixels is size * scale / depth, as gl_PointSize was.
 */
function particleSystem(count: number, o: { additive: boolean; smoke: boolean }) {
  const pos = new Float32Array(count * 3);
  const life = new Float32Array(count);
  const size = new Float32Array(count);
  const posBuf = new THREE.InstancedInterleavedBuffer(pos, 3);
  const lifeBuf = new THREE.InstancedInterleavedBuffer(life, 1);
  const sizeBuf = new THREE.InstancedInterleavedBuffer(size, 1);
  const uScale = uniform(600);
  const uLight = uniform(1);
  const mat = new THREE.PointsNodeMaterial({ transparent: true, depthWrite: false, blending: o.additive ? THREE.AdditiveBlending : THREE.NormalBlending, sizeAttenuation: false, fog: false });
  const p = instancedDynamicBufferAttribute<'vec3'>(posBuf, 'vec3');
  const aLife = instancedDynamicBufferAttribute<'float'>(lifeBuf, 'float');
  const aSize = instancedDynamicBufferAttribute<'float'>(sizeBuf, 'float');
  mat.positionNode = p;
  mat.sizeNode = aSize.mul(uScale).div(modelViewMatrix.mul(vec4(p, 1)).z.negate()).div(screenDPR);
  mat.colorNode = Fn(() => {
    const d = length(uv().sub(0.5));
    if (o.smoke) {
      const a = smoothstep(0.5, 0.1, d).mul(sin(clamp(aLife, 0, 1).mul(3.14159))).mul(0.22);
      Discard(a.lessThan(0.003));
      // warm where it leaves the fire, grey as it rises
      const c = mix(vec3(0.35, 0.33, 0.32), vec3(0.75, 0.45, 0.25), smoothstep(0.75, 1.0, aLife)).mul(uLight);
      return vec4(c, a);
    }
    const l = clamp(aLife, 0, 1);
    const c = mix(vec3(1.0, 0.25, 0.02), vec3(1.0, 0.85, 0.4), l);
    const a = smoothstep(0.5, 0.0, d).mul(smoothstep(0.0, 0.3, l));
    Discard(a.lessThan(0.01));
    return vec4(c.mul(a).mul(2.5), a);
  })();
  const pts = new THREE.Sprite(mat);
  pts.count = count;
  pts.frustumCulled = false;
  const ps: Particle[] = Array.from({ length: count }, () => ({ p: new THREE.Vector3(), v: new THREE.Vector3(), life: 0, max: 1, size: 0 }));
  return {
    pts,
    ps,
    uScale,
    uLight,
    sync() {
      ps.forEach((q, i) => {
        q.p.toArray(pos, i * 3);
        life[i] = q.life / q.max;
        size[i] = q.life > 0 ? q.size : 0;
      });
      posBuf.needsUpdate = true;
      lifeBuf.needsUpdate = true;
      sizeBuf.needsUpdate = true;
    },
  };
}

/**
 * A village campfire that burns day and night: a ring of stones, charred logs with glowing cracks,
 * several flame sheets licking upward, sparks spiralling off the top, smoke drifting with the wind
 * and a flickering firelight.
 */
export function createCampfire() {
  const group = new THREE.Group();

  // stones
  const stoneGeo = new THREE.IcosahedronGeometry(0.2, 1);
  const stoneMat = new THREE.MeshStandardMaterial({ color: '#5e5953', roughness: 0.9 });
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2 + Math.random() * 0.2;
    const s = new THREE.Mesh(stoneGeo, stoneMat);
    s.position.set(Math.cos(a) * 0.82, 0.08, Math.sin(a) * 0.82);
    s.scale.set(0.9 + Math.random() * 0.5, 0.6 + Math.random() * 0.4, 0.8 + Math.random() * 0.5);
    s.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
    s.castShadow = s.receiveShadow = true;
    group.add(s);
  }

  // ash bed glowing at the heart
  const glow = uniform(1);
  const ashMat = new THREE.MeshStandardNodeMaterial({ color: '#2a2420', roughness: 1 });
  {
    const vAsh = positionGeometry.xy;
    const coal = smoothstep(0.55, 0.05, length(vAsh)).mul(smoothstep(0.35, 0.75, gNoise(vAsh.mul(14))));
    ashMat.emissiveNode = vec3(1.0, 0.3, 0.05).mul(coal).mul(2.5).mul(glow);
  }
  const ash = new THREE.Mesh(new THREE.CircleGeometry(0.75, 24), ashMat);
  ash.rotation.x = -Math.PI / 2;
  ash.position.y = 0.02;
  ash.receiveShadow = true;
  group.add(ash);

  // logs, charred toward the middle with glowing cracks
  const centre = uniform(new THREE.Vector3());
  const logMat = new THREE.MeshStandardNodeMaterial({ color: '#4a3324', roughness: 1 });
  {
    const w = positionWorld;
    const burnt = smoothstep(0.75, 0.15, length(w.xz.sub(centre.xz)));
    logMat.colorNode = mix(materialColor, vec3(0.09, 0.075, 0.065), burnt.mul(0.85));
    const cracks = smoothstep(0.06, 0.0, abs(gNoise(w.xz.mul(11).add(w.y.mul(7))).sub(0.5)));
    logMat.emissiveNode = vec3(1.0, 0.28, 0.04).mul(cracks).mul(burnt).mul(3).mul(glow);
  }
  const logGeo = new THREE.CylinderGeometry(0.07, 0.085, 1.0, 8);
  for (let i = 0; i < 5; i++) {
    const log = new THREE.Mesh(logGeo, logMat);
    const a = (i / 5) * Math.PI * 2;
    // leaning in toward the middle like a collapsing teepee
    log.position.set(Math.cos(a) * 0.36, 0.1, Math.sin(a) * 0.36);
    log.lookAt(0, 0.32, 0);
    log.rotateX(Math.PI / 2);
    log.castShadow = true;
    group.add(log);
  }

  // flames
  const flameTime = uniform(0);
  const plane = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
  for (let i = 0; i < 5; i++) {
    const mesh = new THREE.Mesh(plane, flameMaterial(i * 0.37, flameTime));
    const a = (i / 5) * Math.PI * 2;
    const r = i === 0 ? 0 : 0.18;
    mesh.position.set(Math.cos(a) * r, 0.08, Math.sin(a) * r);
    mesh.scale.set(i === 0 ? 1.15 : 0.75, i === 0 ? 2.3 : 1.35 + Math.random() * 0.4, 1);
    mesh.renderOrder = 2;
    mesh.frustumCulled = false;
    group.add(mesh);
  }

  const sparks = particleSystem(90, { additive: true, smoke: false });
  const smoke = particleSystem(36, { additive: false, smoke: true });
  sparks.pts.renderOrder = 3;
  smoke.pts.renderOrder = 1;

  const light = new THREE.PointLight('#ff9040', 30, 16, 1.8);
  light.position.y = 0.9;
  group.add(light);

  const scene = new THREE.Group();
  scene.add(group, sparks.pts, smoke.pts);

  const wp = new THREE.Vector3();
  const spawnSpark = (q: Particle) => {
    q.p.set(wp.x + (Math.random() - 0.5) * 0.5, wp.y + 0.3 + Math.random() * 0.4, wp.z + (Math.random() - 0.5) * 0.5);
    q.v.set((Math.random() - 0.5) * 0.6, 1.4 + Math.random() * 2.2, (Math.random() - 0.5) * 0.6);
    q.max = q.life = 0.8 + Math.random() * 1.8;
    q.size = 0.025 + Math.random() * 0.035;
  };
  const spawnSmoke = (q: Particle) => {
    q.p.set(wp.x + (Math.random() - 0.5) * 0.3, wp.y + 1.2, wp.z + (Math.random() - 0.5) * 0.3);
    q.v.set((Math.random() - 0.5) * 0.15, 0.55 + Math.random() * 0.35, (Math.random() - 0.5) * 0.15);
    q.max = q.life = 4 + Math.random() * 3;
    q.size = 0.6;
  };
  sparks.ps.forEach((q) => (q.life = -Math.random() * 2));
  smoke.ps.forEach((q) => (q.life = -Math.random() * 6));

  return {
    group: scene,
    /** Place the fire (the group moves; particles live in world space). */
    get root() {
      return group;
    },
    update(t: number, dt: number, wind: THREE.Vector2, camera?: THREE.PerspectiveCamera, night = 0) {
      group.getWorldPosition(wp);
      centre.value.copy(wp);
      flameTime.value = t;
      const flicker = 0.8 + Math.sin(t * 17) * 0.08 + Math.sin(t * 7.3) * 0.07 + Math.sin(t * 31) * 0.05;
      glow.value = 0.75 + flicker * 0.3;
      light.intensity = 26 * flicker * (1 + night * 0.6);
      light.position.x = Math.sin(t * 5.1) * 0.08;
      light.position.z = Math.cos(t * 4.3) * 0.08;
      const scale = camera ? window.innerHeight / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)) : 600;
      sparks.uScale.value = scale;
      smoke.uScale.value = scale;
      smoke.uLight.value = 1 - night * 0.75;
      for (const q of sparks.ps) {
        q.life -= dt;
        if (q.life <= 0) {
          if (q.life < -0.05 || Math.random() < dt * 6) spawnSpark(q);
          continue;
        }
        // updraft with swirling turbulence, slowing as they cool
        q.v.x += (Math.sin(t * 6 + q.p.y * 4) * 1.5 + wind.x * 0.6) * dt;
        q.v.z += (Math.cos(t * 5 + q.p.y * 3) * 1.5 + wind.y * 0.6) * dt;
        q.v.multiplyScalar(1 - dt * 0.6);
        q.p.addScaledVector(q.v, dt);
      }
      for (const q of smoke.ps) {
        q.life -= dt;
        if (q.life <= 0) {
          spawnSmoke(q);
          continue;
        }
        const age = 1 - q.life / q.max;
        q.v.x += wind.x * 0.25 * dt;
        q.v.z += wind.y * 0.25 * dt;
        q.p.addScaledVector(q.v, dt);
        q.size = 0.5 + age * 2.2;
      }
      sparks.sync();
      smoke.sync();
    },
  };
}
