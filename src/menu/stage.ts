import * as THREE from 'three';


function canvasTex(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  draw(cv.getContext('2d')!);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

const additive = (map: THREE.Texture, color: string, opacity = 1) =>
  new THREE.MeshBasicMaterial({
    map,
    color,
    transparent: true,
    opacity,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });

function buildFloor(): THREE.Mesh {
  const tex = canvasTex(256, 256, (c) => {
    c.fillStyle = '#1a2244';
    c.fillRect(0, 0, 256, 256);
    c.strokeStyle = '#2f3b6e';
    c.lineWidth = 3;
    for (let i = 0; i <= 256; i += 32) {
      c.beginPath();
      c.moveTo(i, 0);
      c.lineTo(i, 256);
      c.moveTo(0, i);
      c.lineTo(256, i);
      c.stroke();
    }
    c.fillStyle = 'rgba(255,255,255,0.04)';
    for (let i = 0; i < 400; i++) c.fillRect(Math.random() * 256, Math.random() * 256, 2, 2);
  });
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(14, 14);
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(40, 40),
    new THREE.MeshStandardMaterial({ map: tex, roughness: 0.55, metalness: 0.3 }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  return floor;
}

function buildPlatform(): { group: THREE.Group; spinA: THREE.Object3D; spinB: THREE.Object3D } {
  const group = new THREE.Group();
  const glow = canvasTex(256, 256, (c) => {
    const g = c.createRadialGradient(128, 128, 0, 128, 128, 128);
    g.addColorStop(0, 'rgba(160,200,255,0.55)');
    g.addColorStop(0.6, 'rgba(110,150,255,0.18)');
    g.addColorStop(1, 'rgba(110,150,255,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, 256, 256);
  });
  const pool = new THREE.Mesh(new THREE.PlaneGeometry(4.4, 4.4), additive(glow, '#ffffff'));
  pool.rotation.x = -Math.PI / 2;
  pool.position.y = 0.01;
  group.add(pool);

  const ringMat = additive(new THREE.Texture(), '#a9c8ff', 0.9);
  ringMat.map = null;
  const mk = (inner: number, outer: number, start: number, len: number) => {
    const m = new THREE.Mesh(new THREE.RingGeometry(inner, outer, 96, 1, start, len), ringMat);
    m.rotation.x = -Math.PI / 2;
    return m;
  };
  const spinA = new THREE.Group();
  const spinB = new THREE.Group();
  for (let i = 0; i < 4; i++) spinA.add(mk(1.42, 1.5, i * (Math.PI / 2) + 0.15, Math.PI / 2 - 0.3));
  for (let i = 0; i < 6; i++) spinB.add(mk(1.12, 1.16, i * (Math.PI / 3), Math.PI / 4));
  spinB.add(mk(0.82, 0.85, 0, Math.PI * 2));
  for (let i = 0; i < 24; i++) spinA.add(mk(1.58, 1.66, (i / 24) * Math.PI * 2, 0.05));
  spinA.position.y = spinB.position.y = 0.02;
  group.add(spinA, spinB);
  return { group, spinA, spinB };
}

function buildBeam(): THREE.Mesh {
  const tex = canvasTex(64, 256, (c) => {
    const g = c.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(0.35, 'rgba(255,255,255,0.35)');
    g.addColorStop(1, 'rgba(255,255,255,0.9)');
    c.fillStyle = g;
    c.fillRect(0, 0, 64, 256);
  });
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.5, 7, 48, 1, true), additive(tex, '#7fa6ff', 0.12));
  beam.position.y = 3.5;
  return beam;
}

/** A hanging banner with a sponsor logo in its dark oval. `mirrored` banners are flipped in the scene, so the logo is drawn pre-flipped. */
function buildBanner(logo: string, mirrored: boolean): THREE.Mesh {
  const S = 2;
  let ctx: CanvasRenderingContext2D | null = null;
  const tex = canvasTex(256 * S, 768 * S, (c) => {
    ctx = c;
    c.scale(S, S);
    c.fillStyle = '#28323f';
    c.fillRect(0, 0, 256, 768);
    for (let i = 0; i < 3000; i++) {
      c.fillStyle = `rgba(0,0,0,${Math.random() * 0.12})`;
      c.fillRect(Math.random() * 256, Math.random() * 768, 3, 3);
    }
    c.fillStyle = '#121822';
    c.beginPath();
    c.ellipse(128, 430, 150, 260, 0.35, 0, Math.PI * 2);
    c.fill();
    c.strokeStyle = '#3d7fe0';
    c.lineWidth = 22;
    c.beginPath();
    c.arc(150, 110, 90, Math.PI * 0.6, Math.PI * 1.9);
    c.stroke();
    c.fillStyle = '#3d7fe0';
    c.fillRect(214, 140, 18, 520);
  });
  const img = new Image();
  img.onload = () => {
    const c = ctx!;
    const box = 168;
    const k = Math.min(box / img.width, box / img.height);
    const w = img.width * k;
    const h = img.height * k;
    c.save();
    c.translate(118, 430);
    if (mirrored) c.scale(-1, 1);
    const glow = c.createRadialGradient(0, 0, 0, 0, 0, box * 0.75);
    glow.addColorStop(0, 'rgba(77,162,255,0.28)');
    glow.addColorStop(1, 'rgba(77,162,255,0)');
    c.fillStyle = glow;
    c.fillRect(-box, -box, box * 2, box * 2);
    c.drawImage(img, -w / 2, -h / 2, w, h);
    c.restore();
    tex.needsUpdate = true;
  };
  img.src = logo;
  const geo = new THREE.PlaneGeometry(1.7, 5.6, 8, 28);
  geo.userData.base = (geo.attributes.position.array as Float32Array).slice();
  const m = new THREE.Mesh(
    geo,
    new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95, side: THREE.DoubleSide }),
  );
  return m;
}

function buildMotes(): THREE.Points {
  const n = 220;
  const pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    pos[i * 3] = (Math.random() - 0.5) * 14;
    pos[i * 3 + 1] = Math.random() * 7;
    pos[i * 3 + 2] = (Math.random() - 0.5) * 10 - 2;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const dot = canvasTex(32, 32, (c) => {
    const g = c.createRadialGradient(16, 16, 0, 16, 16, 16);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, 32, 32);
  });
  return new THREE.Points(
    geo,
    new THREE.PointsMaterial({ map: dot, color: '#bcd0ff', size: 0.06, transparent: true, opacity: 0.6, depthWrite: false }),
  );
}

export function buildStage(scene: THREE.Scene) {
  scene.fog = new THREE.Fog('#0d1230', 9, 22);
  scene.add(buildFloor());
  const { group: platform, spinA, spinB } = buildPlatform();
  scene.add(platform, buildBeam());
  const banners = [-1, 1].map((s) => {
    const b = buildBanner(s < 0 ? '/brand/sui.svg' : '/brand/lofi.png', s > 0);
    b.position.set(s * 4.0, 3.1, -4);
    b.rotation.y = -s * 0.3;
    b.scale.setScalar(0.85);
    if (s > 0) b.scale.x *= -1;
    scene.add(b);
    return b;
  });
  const motes = buildMotes();
  scene.add(motes);

  return {
    update(dt: number, t: number, still: boolean) {
      if (still) return;
      spinA.rotation.y += dt * 0.15;
      spinB.rotation.y -= dt * 0.25;
      for (const [k, b] of banners.entries()) {
        const p = b.geometry.attributes.position as THREE.BufferAttribute;
        const base = b.geometry.userData.base as Float32Array;
        for (let i = 0; i < p.count; i++) {
          const x = base[i * 3];
          const y = base[i * 3 + 1];
          const sway = (2.8 - y) / 5.6;
          p.setZ(i, Math.sin(t * 0.9 + y * 0.9 + x * 1.4 + k) * 0.18 * sway + Math.sin(x * 3) * 0.06);
        }
        p.needsUpdate = true;
        b.geometry.computeVertexNormals();
      }
      const mp = motes.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < mp.count; i++) {
        let y = mp.getY(i) + dt * 0.1;
        if (y > 7) y = 0;
        mp.setY(i, y);
      }
      mp.needsUpdate = true;
    },
  };
}
