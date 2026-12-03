import * as THREE from 'three';

/**
 * Combat effects that make blows read: a bright ribbon behind the blade while it swings, a star and
 * sparks where a blow lands, blood that stays on the ground. Plain sprite and basic materials only.
 */

const TRAIL_LEN = 14;
const SPARKS = 48;
const STAINS = 40;

function starTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const glow = g.createRadialGradient(64, 64, 0, 64, 64, 40);
  glow.addColorStop(0, 'rgba(255,255,255,0.9)');
  glow.addColorStop(0.25, 'rgba(255,255,255,0.25)');
  glow.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = glow;
  g.fillRect(0, 0, 128, 128);
  g.fillStyle = '#fff';
  for (const [w, h] of [[4, 63], [63, 4]]) {
    g.beginPath();
    g.moveTo(64 - w, 64);
    g.lineTo(64, 64 - h);
    g.lineTo(64 + w, 64);
    g.lineTo(64, 64 + h);
    g.closePath();
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function dotTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const g = c.getContext('2d')!;
  const r = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  r.addColorStop(0, 'rgba(255,255,255,1)');
  r.addColorStop(0.4, 'rgba(255,255,255,0.6)');
  r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r;
  g.fillRect(0, 0, 32, 32);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function stainTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff';
  const blob = (x: number, y: number, r: number) => {
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  };
  blob(64, 64, 26);
  for (let i = 0; i < 14; i++) {
    const a = Math.random() * Math.PI * 2;
    const d = 22 + Math.random() * 34;
    blob(64 + Math.cos(a) * d, 64 + Math.sin(a) * d, 3 + Math.random() * 9);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** The blade's base and tip in the weapon's own space (its long axis is local +Y). */
function bladeEnds(obj: THREE.Object3D) {
  obj.updateMatrixWorld(true);
  const inv = obj.matrixWorld.clone().invert();
  const box = new THREE.Box3();
  const tmp = new THREE.Box3();
  obj.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    m.geometry.computeBoundingBox();
    tmp.copy(m.geometry.boundingBox!).applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld));
    box.union(tmp);
  });
  const cx = (box.min.x + box.max.x) / 2;
  const cz = (box.min.z + box.max.z) / 2;
  const len = box.max.y - box.min.y;
  return { base: new THREE.Vector3(cx, box.min.y + len * 0.5, cz), tip: new THREE.Vector3(cx, box.max.y + len * 0.04, cz) };
}

export function createCombatFx(scene: THREE.Scene) {
  // --- blade trail: a ribbon between the blade's base and tip over the last few frames ---
  const pos = new Float32Array(TRAIL_LEN * 2 * 3);
  const col = new Float32Array(TRAIL_LEN * 2 * 3);
  const idx: number[] = [];
  for (let i = 0; i < TRAIL_LEN - 1; i++) {
    const a = i * 2;
    idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const trailGeo = new THREE.BufferGeometry();
  trailGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  trailGeo.setAttribute('color', new THREE.BufferAttribute(col, 3).setUsage(THREE.DynamicDrawUsage));
  trailGeo.setIndex(idx);
  const trail = new THREE.Mesh(
    trailGeo,
    new THREE.MeshBasicMaterial({ vertexColors: true, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false }),
  );
  trail.frustumCulled = false;
  trail.renderOrder = 9;
  trail.visible = false;
  scene.add(trail);
  const hist: { b: THREE.Vector3; t: THREE.Vector3 }[] = [];
  const ends = new WeakMap<THREE.Object3D, { base: THREE.Vector3; tip: THREE.Vector3 }>();
  let swingFrom = 0;
  let swingUntil = 0;
  let held: THREE.Object3D | null = null;
  let trailFade = 0;
  const trailColor = new THREE.Color();

  // --- impact: one star plus a burst of sparks ---
  const star = new THREE.Sprite(new THREE.SpriteMaterial({ map: starTexture(), blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, transparent: true, fog: false }));
  star.renderOrder = 11;
  star.visible = false;
  scene.add(star);
  let starAt = -1;
  let starSize = 1;
  const dot = dotTexture();
  const sparks = Array.from({ length: SPARKS }, () => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: dot, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false }));
    s.visible = false;
    s.renderOrder = 10;
    scene.add(s);
    return { s, v: new THREE.Vector3(), life: 0, age: 0, size: 0.1 };
  });
  let nextSpark = 0;

  // --- blood on the ground ---
  const stainTex = stainTexture();
  const stainGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const stains = Array.from({ length: STAINS }, () => {
    const m = new THREE.Mesh(
      stainGeo,
      new THREE.MeshBasicMaterial({ map: stainTex, color: 0x5a0606, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }),
    );
    m.visible = false;
    m.renderOrder = 1;
    scene.add(m);
    return { m, at: 0 };
  });
  let nextStain = 0;

  let now = 0;

  return {
    /** A swing: draw the trail behind `weapon` between game times `from` and `until`. */
    swing(weapon: THREE.Object3D | null, from: number, until: number, heavy = false) {
      if (!weapon) return;
      if (!ends.has(weapon)) ends.set(weapon, bladeEnds(weapon));
      hist.length = 0;
      swingFrom = from;
      swingUntil = until;
      trailFade = 1;
      trailColor.set(heavy ? 0xffc27a : 0xcfe6ff);
      held = weapon;
    },
    /** A blow lands at `at`: star, sparks and (on flesh) blood underfoot at `ground`. */
    hit(at: THREE.Vector3, ground: { x: number; y: number; z: number } | null, power = 1, color = 0xffa040) {
      star.position.copy(at);
      star.material.color.set(0xffffff).multiplyScalar(2.5);
      starAt = now;
      starSize = 0.9 + power * 0.6;
      star.visible = true;
      const n = Math.round(10 + power * 8);
      for (let i = 0; i < n; i++) {
        const p = sparks[nextSpark++ % SPARKS];
        p.s.position.copy(at);
        p.v.set(Math.random() - 0.5, Math.random() * 0.8 + 0.1, Math.random() - 0.5).normalize().multiplyScalar(3 + Math.random() * 6 * power);
        p.life = 0.25 + Math.random() * 0.3;
        p.age = 0;
        p.size = 0.04 + Math.random() * 0.05;
        p.s.material.color.set(i % 3 === 0 ? 0xffffff : color).multiplyScalar(2);
        p.s.visible = true;
      }
      if (ground) {
        const c = Math.random() < 0.5 ? 2 : 1;
        for (let i = 0; i < c; i++) {
          const s = stains[nextStain++ % STAINS];
          s.m.position.set(ground.x + (Math.random() - 0.5) * 0.9, ground.y + 0.03, ground.z + (Math.random() - 0.5) * 0.9);
          s.m.rotation.y = Math.random() * Math.PI * 2;
          s.m.scale.setScalar(0.5 + Math.random() * 0.6 * power);
          s.m.material.opacity = 0.85;
          s.m.visible = true;
          s.at = now;
        }
      }
    },
    update(dt: number, t: number) {
      now = t;
      // trail
      if (held && now >= swingFrom && (now < swingUntil || trailFade > 0)) {
        if (now < swingUntil) {
          const e = ends.get(held)!;
          held.updateMatrixWorld(true);
          hist.unshift({ b: e.base.clone().applyMatrix4(held.matrixWorld), t: e.tip.clone().applyMatrix4(held.matrixWorld) });
          if (hist.length > TRAIL_LEN) hist.pop();
        } else {
          trailFade = Math.max(0, trailFade - dt * 6);
          if (hist.length) hist.pop();
        }
        const n = hist.length;
        for (let i = 0; i < TRAIL_LEN; i++) {
          const h = hist[Math.min(i, n - 1)];
          if (!h) break;
          h.b.toArray(pos, i * 6);
          h.t.toArray(pos, i * 6 + 3);
          const k = Math.max(0, 1 - i / Math.max(1, n - 1)) ** 2 * trailFade;
          // the edge glows, the inside fades
          col.set([trailColor.r * k * 0.04, trailColor.g * k * 0.04, trailColor.b * k * 0.04, trailColor.r * k * 2.2, trailColor.g * k * 2.2, trailColor.b * k * 2.2], i * 6);
        }
        trailGeo.attributes.position.needsUpdate = true;
        trailGeo.attributes.color.needsUpdate = true;
        trail.visible = n > 1;
      } else trail.visible = false;

      // star
      if (star.visible) {
        const a = (now - starAt) / 0.18;
        if (a >= 1) star.visible = false;
        else {
          star.scale.setScalar(starSize * (a < 0.25 ? a / 0.25 : 1 - (a - 0.25) / 0.75 * 0.6));
          star.material.opacity = 1 - a * a;
          star.material.rotation = a * 0.6;
        }
      }
      // sparks
      for (const p of sparks) {
        if (!p.s.visible) continue;
        p.age += dt;
        if (p.age >= p.life) {
          p.s.visible = false;
          continue;
        }
        p.v.y -= 14 * dt;
        p.v.multiplyScalar(Math.exp(-dt * 3));
        p.s.position.addScaledVector(p.v, dt);
        const k = 1 - p.age / p.life;
        p.s.scale.setScalar(p.size * (0.4 + k));
        p.s.material.opacity = k;
      }
      // blood dries and fades after a while
      for (const s of stains) {
        if (!s.m.visible) continue;
        const age = now - s.at;
        if (age > 30) s.m.visible = false;
        else if (age > 22) s.m.material.opacity = 0.85 * (1 - (age - 22) / 8);
      }
    },
    dispose() {
      scene.remove(trail, star, ...sparks.map((p) => p.s), ...stains.map((s) => s.m));
      trailGeo.dispose();
      stainGeo.dispose();
    },
  };
}

export type CombatFx = ReturnType<typeof createCombatFx>;
