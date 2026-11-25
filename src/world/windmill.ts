import * as THREE from 'three';

/**
 * The farmhouse ships as one merged mesh with the windmill sails inside it. The sail triangles are
 * tagged at import (vertex attribute `_tag` = 1, from the model's own sail part), so cut exactly those
 * out into their own geometry, centred on the hub, so they can turn.
 */
export function splitSails(geo: THREE.BufferGeometry): { house: THREE.BufferGeometry; sails: THREE.BufferGeometry; hub: THREE.Vector3 } | null {
  const src = geo.index ? geo.toNonIndexed() : geo;
  const tag = src.getAttribute('_tag');
  if (!tag) return null;
  const pos = src.attributes.position;
  const triCount = pos.count / 3;
  const inSail = new Uint8Array(triCount);
  const box = new THREE.Box3();
  const v = new THREE.Vector3();
  for (let t = 0; t < triCount; t++) {
    if (tag.getX(t * 3) < 0.5 || tag.getX(t * 3 + 1) < 0.5 || tag.getX(t * 3 + 2) < 0.5) continue;
    inSail[t] = 1;
    for (let k = 0; k < 3; k++) box.expandByPoint(v.fromBufferAttribute(pos, t * 3 + k));
  }
  if (box.isEmpty()) return null;
  // the sail cross is symmetric about its axle, so the box centre is the hub
  const hub = box.getCenter(new THREE.Vector3());
  const pick = (want: number, shift: THREE.Vector3) => {
    const n = inSail.reduce((a, s) => a + (s === want ? 1 : 0), 0);
    const out = new THREE.BufferGeometry();
    for (const name of Object.keys(src.attributes)) {
      if (name === '_tag') continue;
      const a = src.attributes[name] as THREE.BufferAttribute;
      const size = a.itemSize;
      const arr = new Float32Array(n * 3 * size);
      let o = 0;
      for (let t = 0; t < triCount; t++) {
        if (inSail[t] !== want) continue;
        for (let k = 0; k < 3; k++) for (let c = 0; c < size; c++) arr[o++] = a.getComponent(t * 3 + k, c) - (name === 'position' ? shift.getComponent(c) : 0);
      }
      out.setAttribute(name, new THREE.BufferAttribute(arr, size));
    }
    out.computeBoundingSphere();
    return out;
  };
  return { house: pick(0, new THREE.Vector3()), sails: pick(1, hub), hub };
}
