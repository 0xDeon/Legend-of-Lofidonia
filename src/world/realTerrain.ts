import * as THREE from 'three/webgpu';
import { float, min, normalWorldGeometry, positionWorld, smoothstep } from 'three/tsl';
import { realismGround } from '../realism/ground';
import { gNoise, groundWeights, terrainLight, trailDist, type F } from './nodes';
import { WATER_LEVEL } from './worldgen';

/**
 * The realism page's ground over the whole world. The game's baked ground layers pick which scan
 * shows where (mud, sand, snow, rock, trail); grass, dirt and moss stay the realism soil and meadow.
 * Baked terrain light keeps the ridge shadows and hollow occlusion.
 */
export function createRealTerrainMaterial(light: THREE.Texture): THREE.MeshStandardNodeMaterial {
  const p = positionWorld.xz;
  const g = groundWeights(p);
  const w: F[] = [];
  for (const t of g) w.push(t.x, t.y, t.z, t.w);
  const cap = (x: F) => min(x, float(1)) as unknown as F;
  const steep = smoothstep(0.78, 0.6, normalWorldGeometry.y) as unknown as F;
  const worn = smoothstep(0.95, 1.75, trailDist(p).add(gNoise(p.mul(0.8)).sub(0.5).mul(0.7))).oneMinus() as unknown as F;
  const snow = cap(w[3].add(w[10]));
  const mat = realismGround({
    weights: {
      mud: cap(w[8].add(w[1].mul(0.35))),
      sand: cap(w[4].add(w[5]).add(w[6].mul(0.6)).add(w[7].mul(0.7))),
      snow,
      // snow lies on all but the steepest faces in snowy country
      rock: cap(w[2].add(w[11]).add(w[6].mul(0.4)).add(steep)).mul(snow.mul(0.75).oneMinus()) as unknown as F,
      trail: worn,
      // wet pebbled shore just above the waterline
      shore: smoothstep(WATER_LEVEL + 1.2, WATER_LEVEL + 0.1, positionWorld.y) as unknown as F,
    },
  });
  const tl = terrainLight(light, p);
  mat.aoNode = tl.y.mul(0.65).add(0.35);
  const sh = tl.x;
  mat.receivedShadowNode = ((s: F) => s.mul(sh)) as unknown as typeof mat.receivedShadowNode;
  return mat;
}
