import * as THREE from 'three';
import type { Accessory, BodyShape, Palette, Skin, Species } from '../data/types';

type Head = { y: number; r: number; z: number };

const HIGHLIGHT = '#fffaf5';

function mat(color: string): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0, flatShading: true });
}

function mesh(geo: THREE.BufferGeometry, color: string, x = 0, y = 0, z = 0): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat(color));
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

const sphere = (r: number) => new THREE.SphereGeometry(r, 14, 10);

function addFace(rig: THREE.Group, head: Head, p: Palette) {
  for (const s of [-1, 1]) {
    const ex = s * head.r * 0.36;
    const ey = head.y + head.r * 0.18;
    const ez = head.z + head.r * 0.86;
    rig.add(mesh(sphere(head.r * 0.14), p.eye, ex, ey, ez));
    rig.add(mesh(sphere(head.r * 0.05), HIGHLIGHT, ex + head.r * 0.04, ey + head.r * 0.05, ez + head.r * 0.11));
    const cheek = mesh(sphere(head.r * 0.12), p.accent, s * head.r * 0.55, head.y - head.r * 0.08, head.z + head.r * 0.74);
    cheek.scale.set(1, 0.6, 0.4);
    rig.add(cheek);
  }
}

function buildRound(rig: THREE.Group, p: Palette): Head {
  const head = { y: 0.55, r: 0.5, z: 0 };
  const body = mesh(sphere(0.5), p.body, 0, 0.55, 0);
  body.name = 'body';
  body.scale.set(1, 0.95, 1);
  rig.add(body);
  const belly = mesh(sphere(0.34), p.belly, 0, 0.42, 0.26);
  belly.scale.set(1, 1, 0.6);
  rig.add(belly);
  for (const s of [-1, 1]) {
    const ear = mesh(new THREE.ConeGeometry(0.13, 0.32, 8), p.body, s * 0.28, 0.98, 0);
    ear.rotation.z = -s * 0.4;
    rig.add(ear);
    rig.add(mesh(sphere(0.12), p.body, s * 0.2, 0.1, 0.12));
  }
  return head;
}

function buildTiny(rig: THREE.Group, p: Palette): Head {
  const head = { y: 0.46, r: 0.38, z: 0 };
  const body = mesh(sphere(0.38), p.body, 0, 0.46, 0);
  body.name = 'body';
  rig.add(body);
  const belly = mesh(sphere(0.25), p.belly, 0, 0.36, 0.2);
  belly.scale.set(1, 1, 0.6);
  rig.add(belly);
  for (const s of [-1, 1]) rig.add(mesh(sphere(0.1), p.accent, s * 0.16, 0.09, 0.08));
  return head;
}

function buildLong(rig: THREE.Group, p: Palette): Head {
  const head = { y: 0.75, r: 0.3, z: 0.42 };
  const body = mesh(new THREE.CapsuleGeometry(0.27, 0.5, 6, 12), p.body, 0, 0.48, -0.05);
  body.name = 'body';
  body.rotation.x = Math.PI / 2;
  rig.add(body);
  const belly = mesh(new THREE.CapsuleGeometry(0.18, 0.4, 4, 10), p.belly, 0, 0.36, 0);
  belly.rotation.x = Math.PI / 2;
  rig.add(belly);
  rig.add(mesh(sphere(0.3), p.body, 0, head.y, head.z));
  const snout = mesh(new THREE.ConeGeometry(0.12, 0.22, 8), p.belly, 0, head.y - 0.08, head.z + 0.3);
  snout.rotation.x = Math.PI / 2;
  rig.add(snout);
  for (const s of [-1, 1]) {
    const ear = mesh(new THREE.ConeGeometry(0.08, 0.26, 6), p.body, s * 0.15, head.y + 0.3, head.z - 0.04);
    ear.rotation.z = -s * 0.25;
    rig.add(ear);
    for (const z of [0.28, -0.38]) rig.add(mesh(new THREE.CylinderGeometry(0.07, 0.08, 0.26, 8), p.body, s * 0.17, 0.13, z));
  }
  const tail = mesh(new THREE.ConeGeometry(0.15, 0.7, 8), p.body, 0, 0.62, -0.75);
  tail.rotation.x = -Math.PI / 3;
  rig.add(tail);
  const tip = mesh(sphere(0.11), p.accent, 0, 0.9, -1.0);
  rig.add(tip);
  return head;
}

function buildTall(rig: THREE.Group, p: Palette): Head {
  const head = { y: 1.18, r: 0.25, z: 0.05 };
  for (const s of [-1, 1]) {
    rig.add(mesh(new THREE.CylinderGeometry(0.07, 0.09, 0.42, 8), p.body, s * 0.14, 0.21, 0));
    rig.add(mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.06, 8), p.accent, s * 0.14, 0.03, 0.02));
    const ear = mesh(sphere(0.09), p.body, s * 0.27, head.y + 0.1, head.z - 0.02);
    ear.scale.set(1.4, 0.6, 0.6);
    rig.add(ear);
  }
  const body = mesh(new THREE.CapsuleGeometry(0.27, 0.32, 6, 12), p.body, 0, 0.72, 0);
  body.name = 'body';
  rig.add(body);
  const belly = mesh(sphere(0.2), p.belly, 0, 0.72, 0.15);
  belly.scale.set(1, 1.3, 0.6);
  rig.add(belly);
  rig.add(mesh(sphere(0.25), p.body, 0, head.y, head.z));
  return head;
}

const SHAPES: Record<BodyShape, (rig: THREE.Group, p: Palette) => Head> = {
  round: buildRound,
  tiny: buildTiny,
  long: buildLong,
  tall: buildTall,
};

function buildAccessory(kind: Accessory, head: Head, p: Palette): THREE.Group | null {
  if (kind === 'none') return null;
  const g = new THREE.Group();
  g.name = 'accessory';
  const { y, r, z } = head;
  if (kind === 'headphones') {
    const band = mesh(new THREE.TorusGeometry(r * 1.06, 0.04, 8, 28, Math.PI), p.eye, 0, y + r * 0.1, z);
    g.add(band);
    for (const s of [-1, 1]) {
      const cup = mesh(new THREE.CylinderGeometry(r * 0.26, r * 0.26, 0.1, 14), p.accent, s * r * 1.06, y + r * 0.1, z);
      cup.rotation.z = Math.PI / 2;
      g.add(cup);
    }
  } else if (kind === 'scarf') {
    const dy = r * 0.55;
    const ringR = Math.sqrt(r * r - dy * dy) + 0.02;
    const ring = mesh(new THREE.TorusGeometry(ringR, 0.07, 8, 24), p.accent, 0, y - dy, z);
    ring.rotation.x = Math.PI / 2;
    g.add(ring);
    const tail = mesh(new THREE.BoxGeometry(0.12, 0.28, 0.05), p.accent, ringR * 0.45, y - dy - 0.12, z + ringR * 0.92);
    tail.rotation.z = 0.2;
    g.add(tail);
  } else if (kind === 'crown') {
    const cy = y + r * 0.95;
    g.add(mesh(new THREE.CylinderGeometry(r * 0.34, r * 0.38, 0.1, 10), p.accent, 0, cy, z));
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      g.add(mesh(new THREE.ConeGeometry(0.04, 0.12, 5), p.accent, Math.cos(a) * r * 0.32, cy + 0.1, z + Math.sin(a) * r * 0.32));
    }
  } else if (kind === 'leaf') {
    const top = y + r * 0.95;
    g.add(mesh(new THREE.CylinderGeometry(0.02, 0.025, 0.16, 6), p.accent, 0, top + 0.06, z));
    const leaf = mesh(sphere(0.12), p.accent, 0.08, top + 0.16, z);
    leaf.scale.set(1.3, 0.35, 0.7);
    leaf.rotation.z = 0.5;
    g.add(leaf);
  } else if (kind === 'horns') {
    for (const s of [-1, 1]) {
      const horn = mesh(new THREE.ConeGeometry(0.055, 0.3, 7), p.accent, s * r * 0.42, y + r * 1.15, z);
      horn.rotation.z = -s * 0.3;
      g.add(horn);
    }
  }
  return g;
}

export function buildCharacter(species: Species, skin: Skin): THREE.Group {
  const root = new THREE.Group();
  root.name = `${species.id}:${skin.id}`;
  const rig = new THREE.Group();
  rig.name = 'rig';
  root.add(rig);
  const head = SHAPES[species.body](rig, skin.palette);
  addFace(rig, head, skin.palette);
  const acc = buildAccessory(skin.accessory, head, skin.palette);
  if (acc) rig.add(acc);
  root.userData.bobPhase = Math.random() * Math.PI * 2;
  return root;
}

export function animateIdle(group: THREE.Group, t: number): void {
  const rig = group.children[0];
  const phase = (group.userData.bobPhase as number) ?? 0;
  rig.position.y = Math.abs(Math.sin(t * 2.2 + phase)) * 0.05;
  rig.rotation.z = Math.sin(t * 1.1 + phase) * 0.04;
  rig.scale.y = 1 + Math.sin(t * 4.4 + phase) * 0.015;
}

export function disposeCharacter(group: THREE.Group): void {
  group.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    }
  });
  group.removeFromParent();
}
