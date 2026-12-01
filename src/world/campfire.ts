import * as THREE from 'three';

const NOISE_GLSL = `
float fHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float fNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(fHash(i), fHash(i + vec2(1.0, 0.0)), f.x), mix(fHash(i + vec2(0.0, 1.0)), fHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fFbm(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    s += fNoise(p) * a;
    p = p * 2.03 + 7.1;
    a *= 0.5;
  }
  return s;
}`;

/** One flame sheet: rolling noise pushed upward, pinched into a tongue, coloured white-hot to red. */
function flameMaterial(seed: number) {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uSeed: { value: seed } },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    vertexShader: `
varying vec2 vUv;
void main() {
  vUv = uv;
  // turn about the vertical axis to face the camera
  vec3 centre = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  vec3 toCam = cameraPosition - centre;
  toCam.y = 0.0;
  toCam = normalize(toCam);
  vec3 side = vec3(toCam.z, 0.0, -toCam.x);
  vec3 s = vec3(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz), 1.0);
  vec3 world = centre + side * position.x * s.x + vec3(0.0, position.y * s.y, 0.0);
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}`,
    fragmentShader: `
uniform float uTime, uSeed;
varying vec2 vUv;
${NOISE_GLSL}
void main() {
  vec2 uv = vUv;
  float t = uTime * 1.6 + uSeed * 10.0;
  // licking motion: sideways wobble growing with height
  uv.x += (fNoise(vec2(uv.y * 3.0 - t * 1.3, uSeed)) - 0.5) * 0.35 * uv.y;
  float n = fFbm(vec2(uv.x * 3.0, uv.y * 2.2 - t * 1.8));
  // tongue: wide at the base, pinched to a point, torn by noise at the top
  float width = mix(0.42, 0.04, pow(uv.y, 0.8));
  float body = 1.0 - smoothstep(width * 0.45, width, abs(uv.x - 0.5));
  float heat = body * smoothstep(1.0, 0.15, uv.y + (1.0 - n) * 0.55) * smoothstep(0.0, 0.08, uv.y);
  if (heat < 0.01) discard;
  vec3 col = mix(vec3(0.7, 0.08, 0.0), vec3(1.0, 0.42, 0.06), smoothstep(0.1, 0.45, heat));
  col = mix(col, vec3(1.0, 0.85, 0.45), smoothstep(0.5, 0.85, heat));
  col = mix(col, vec3(1.0, 0.97, 0.85), smoothstep(0.85, 1.0, heat));
  gl_FragColor = vec4(col * heat * 2.2, heat);
}`,
  });
}

type Particle = { p: THREE.Vector3; v: THREE.Vector3; life: number; max: number; size: number };

function pointsMaterial(o: { additive: boolean; smoke: boolean }) {
  return new THREE.ShaderMaterial({
    uniforms: { uScale: { value: 600 }, uLight: { value: 1 } },
    transparent: true,
    depthWrite: false,
    blending: o.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    vertexShader: `
attribute float aLife;
attribute float aSize;
uniform float uScale;
varying float vLife;
void main() {
  vLife = aLife;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = aSize * uScale / -mv.z;
}`,
    fragmentShader: o.smoke
      ? `
uniform float uLight;
varying float vLife;
void main() {
  float d = length(gl_PointCoord - 0.5);
  float a = smoothstep(0.5, 0.1, d) * sin(clamp(vLife, 0.0, 1.0) * 3.14159) * 0.22;
  if (a < 0.003) discard;
  // warm where it leaves the fire, grey as it rises
  vec3 c = mix(vec3(0.35, 0.33, 0.32), vec3(0.75, 0.45, 0.25), smoothstep(0.75, 1.0, vLife)) * uLight;
  gl_FragColor = vec4(c, a);
}`
      : `
varying float vLife;
void main() {
  float d = length(gl_PointCoord - 0.5);
  float a = smoothstep(0.5, 0.0, d);
  float l = clamp(vLife, 0.0, 1.0);
  vec3 c = mix(vec3(1.0, 0.25, 0.02), vec3(1.0, 0.85, 0.4), l);
  a *= smoothstep(0.0, 0.3, l);
  if (a < 0.01) discard;
  gl_FragColor = vec4(c * a * 2.5, a);
}`,
  });
}

function particleSystem(count: number, mat: THREE.ShaderMaterial) {
  const pos = new Float32Array(count * 3);
  const life = new Float32Array(count);
  const size = new Float32Array(count);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aLife', new THREE.BufferAttribute(life, 1).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1).setUsage(THREE.DynamicDrawUsage));
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  const ps: Particle[] = Array.from({ length: count }, () => ({ p: new THREE.Vector3(), v: new THREE.Vector3(), life: 0, max: 1, size: 0 }));
  return {
    pts,
    ps,
    sync() {
      ps.forEach((q, i) => {
        q.p.toArray(pos, i * 3);
        life[i] = q.life / q.max;
        size[i] = q.life > 0 ? q.size : 0;
      });
      geo.attributes.position.needsUpdate = true;
      geo.attributes.aLife.needsUpdate = true;
      geo.attributes.aSize.needsUpdate = true;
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
  const glow = { value: 1 };
  const ashMat = new THREE.MeshStandardMaterial({ color: '#2a2420', roughness: 1 });
  ashMat.onBeforeCompile = (shader) => {
    shader.uniforms.uGlow = glow;
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vAsh;').replace('#include <uv_vertex>', '#include <uv_vertex>\nvAsh = position.xy;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float uGlow;\nvarying vec2 vAsh;\n${NOISE_GLSL}`)
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
{
  float r = length(vAsh);
  float coal = smoothstep(0.55, 0.05, r) * smoothstep(0.35, 0.75, fNoise(vAsh * 14.0));
  totalEmissiveRadiance += vec3(1.0, 0.3, 0.05) * coal * 2.5 * uGlow;
}`,
      );
  };
  const ash = new THREE.Mesh(new THREE.CircleGeometry(0.75, 24), ashMat);
  ash.rotation.x = -Math.PI / 2;
  ash.position.y = 0.02;
  ash.receiveShadow = true;
  group.add(ash);

  // logs, charred toward the middle with glowing cracks
  const logMat = new THREE.MeshStandardMaterial({ color: '#4a3324', roughness: 1 });
  logMat.onBeforeCompile = (shader) => {
    shader.uniforms.uGlow = glow;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLogW;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvLogW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float uGlow;\nuniform vec3 uFireCentre;\nvarying vec3 vLogW;\n${NOISE_GLSL}`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
float burnt = smoothstep(0.75, 0.15, length(vLogW.xz - uFireCentre.xz));
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.09, 0.075, 0.065), burnt * 0.85);`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
{
  float cracks = smoothstep(0.06, 0.0, abs(fNoise(vLogW.xz * 11.0 + vLogW.y * 7.0) - 0.5));
  totalEmissiveRadiance += vec3(1.0, 0.28, 0.04) * cracks * burnt * 3.0 * uGlow;
}`,
      );
    shader.uniforms.uFireCentre = centre;
  };
  const centre = { value: new THREE.Vector3() };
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
  const flames: { mesh: THREE.Mesh; mat: THREE.ShaderMaterial }[] = [];
  const plane = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
  for (let i = 0; i < 5; i++) {
    const mat = flameMaterial(i * 0.37);
    const mesh = new THREE.Mesh(plane, mat);
    const a = (i / 5) * Math.PI * 2;
    const r = i === 0 ? 0 : 0.18;
    mesh.position.set(Math.cos(a) * r, 0.08, Math.sin(a) * r);
    mesh.scale.set(i === 0 ? 1.15 : 0.75, i === 0 ? 2.3 : 1.35 + Math.random() * 0.4, 1);
    mesh.renderOrder = 2;
    mesh.frustumCulled = false;
    group.add(mesh);
    flames.push({ mesh, mat });
  }

  const sparks = particleSystem(90, pointsMaterial({ additive: true, smoke: false }));
  const smoke = particleSystem(36, pointsMaterial({ additive: false, smoke: true }));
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
      for (const f of flames) f.mat.uniforms.uTime.value = t;
      const flicker = 0.8 + Math.sin(t * 17) * 0.08 + Math.sin(t * 7.3) * 0.07 + Math.sin(t * 31) * 0.05;
      glow.value = 0.75 + flicker * 0.3;
      light.intensity = 26 * flicker * (1 + night * 0.6);
      light.position.x = Math.sin(t * 5.1) * 0.08;
      light.position.z = Math.cos(t * 4.3) * 0.08;
      const scale = camera ? window.innerHeight / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)) : 600;
      (sparks.pts.material as THREE.ShaderMaterial).uniforms.uScale.value = scale;
      (smoke.pts.material as THREE.ShaderMaterial).uniforms.uScale.value = scale;
      (smoke.pts.material as THREE.ShaderMaterial).uniforms.uLight.value = 1 - night * 0.75;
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
