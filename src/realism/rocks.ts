import * as THREE from 'three/webgpu';
import { gltfLoader } from '../engine/gltf';
import { float, mix, normalWorld, smoothstep, texture, uv, vec3 } from 'three/tsl';
import { MeshoptSimplifier } from 'three/examples/jsm/libs/meshopt_simplifier.module.js';

export type RockSpot = { x: number; z: number; /** size multiplier */ s?: number; yaw?: number; /** 0 = big boulder, 1-6 = mossy set pieces */ model?: number };

/** Fraction of the scan's triangles kept at each detail level. */
const KEEP = [1, 0.2, 0.04];

async function loadParts(base: string, id: string) {
  const g = await gltfLoader().loadAsync(`${base}/${id}/${id}.gltf`);
  g.scene.updateMatrixWorld(true);
  const out: { geo: THREE.BufferGeometry; mat: THREE.MeshStandardMaterial }[] = [];
  g.scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const geo = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
    geo.computeBoundingBox();
    const b = geo.boundingBox!;
    // base at y 0, centred, and 1 m across its widest side, so sizes are given in metres
    geo.translate(-(b.min.x + b.max.x) / 2, -b.min.y, -(b.min.z + b.max.z) / 2);
    const w = Math.max(b.max.x - b.min.x, b.max.z - b.min.z);
    geo.scale(1 / w, 1 / w, 1 / w);
    out.push({ geo, mat: mesh.material as THREE.MeshStandardMaterial });
  });
  return out;
}

function simplify(geo: THREE.BufferGeometry, keep: number) {
  if (keep >= 1) return geo;
  const pos = new Float32Array((geo.attributes.position as THREE.BufferAttribute).array);
  const idx = geo.index ? new Uint32Array(geo.index.array) : new Uint32Array(pos.length / 3).map((_, i) => i);
  const target = Math.max(3, Math.floor((idx.length * keep) / 3) * 3);
  const [out] = MeshoptSimplifier.simplify(idx, pos, 3, target, 0.05, ['LockBorder']) as unknown as [Uint32Array, number];
  const g = geo.clone();
  g.setIndex(new THREE.BufferAttribute(out, 1));
  return g;
}

/**
 * Scanned rocks (Poly Haven boulder_01 and rock_moss_set_01, CC0), instanced, in three detail levels
 * decimated with meshoptimizer, with a far cull. `snow` (0..1 node) whitens the faces that look up.
 * `update(cameraPosition)` re-sorts rocks into levels after the camera moves.
 */
export async function createRocks(o: {
  spots: RockSpot[];
  heightAt: (x: number, z: number) => number;
  base?: string;
  /** Distances (m) where rocks drop to the middle and the far level. */
  bands?: [number, number];
  /** Rocks farther than this are not drawn. */
  far?: number;
  snow?: THREE.Node<'float'>;
  /** Cast shadows from the near level only (default) or not at all. */
  shadows?: boolean;
}) {
  const base = o.base ?? '/realism';
  await MeshoptSimplifier.ready;
  const parts = [...(await loadParts(base, 'boulder_01')), ...(await loadParts(base, 'rock_moss_set_01'))];
  const BANDS = o.bands ?? [25, 70];
  const FAR = o.far ?? Infinity;
  const group = new THREE.Group();
  const per: RockSpot[][] = parts.map(() => []);
  o.spots.forEach((s, i) => per[(s.model ?? i) % parts.length].push(s));

  const models = parts.map((p, pi) => {
    const src = p.mat;
    const mat = new THREE.MeshStandardNodeMaterial({ map: src.map, normalMap: src.normalMap, roughnessMap: src.roughnessMap, metalness: 0 });
    if (o.snow && src.map) {
      const up = smoothstep(0.35, 0.75, normalWorld.y).mul(o.snow);
      mat.colorNode = mix(texture(src.map, uv()).rgb, vec3(0.92, 0.94, 0.98), up);
      mat.roughnessNode = mix(texture(src.roughnessMap ?? src.map, uv()).g, float(0.55), up);
    }
    const n = per[pi].length;
    const lods = KEEP.map((k, level) => {
      const mesh = new THREE.InstancedMesh(simplify(p.geo, k), mat, Math.max(1, n));
      mesh.castShadow = (o.shadows ?? true) && level === 0;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.count = 0;
      group.add(mesh);
      return mesh;
    });
    const r = (i: number) => ((Math.sin(i * 12.9898 + pi * 78.233) * 43758.5453) % 1 + 1) % 1;
    const mats = per[pi].map((s, i) => {
      const size = s.s ?? 1;
      const y = o.heightAt(s.x, s.z) - size * 0.12;
      return new THREE.Matrix4().compose(
        new THREE.Vector3(s.x, y, s.z),
        new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), s.yaw ?? r(i) * Math.PI * 2),
        new THREE.Vector3(size, size * (0.8 + r(i + 7) * 0.4), size),
      );
    });
    return { spots: per[pi], mats, lods };
  });

  const last = new THREE.Vector3(1e9, 0, 0);
  function update(cam: THREE.Vector3) {
    if (last.distanceToSquared(cam) < 4) return;
    last.copy(cam);
    for (const m of models) {
      const counts = [0, 0, 0];
      m.spots.forEach((s, i) => {
        const d = Math.hypot(s.x - cam.x, s.z - cam.z) - (s.s ?? 1) * 0.5;
        if (d > FAR) return;
        const level = d < BANDS[0] ? 0 : d < BANDS[1] ? 1 : 2;
        m.lods[level].setMatrixAt(counts[level]++, m.mats[i]);
      });
      m.lods.forEach((mesh, level) => {
        mesh.count = counts[level];
        mesh.instanceMatrix.needsUpdate = true;
      });
    }
  }
  type Box = { x0: number; z0: number; x1: number; z1: number };
  /** The ground inside `b` changed: rocks there drop (or rise) onto it as it is now. */
  function settle(b: Box) {
    let moved = false;
    const p = new THREE.Vector3();
    for (const m of models)
      m.spots.forEach((s, i) => {
        if (s.x < b.x0 - 2 || s.x > b.x1 + 2 || s.z < b.z0 - 2 || s.z > b.z1 + 2) return;
        p.setFromMatrixPosition(m.mats[i]);
        p.y = o.heightAt(s.x, s.z) - (s.s ?? 1) * 0.12;
        m.mats[i].setPosition(p);
        moved = true;
      });
    if (moved) last.set(1e9, 0, 0);
  }
  return { group, update, settle };
}
