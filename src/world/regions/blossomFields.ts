import * as THREE from 'three/webgpu';
import { createFlowerField } from '../../realism/flowers';
import { createCherryGrove } from '../../realism/cherry';
import type { NatureInputs } from './nature';
import { BLOSSOM, BLOSSOM_PLOTS } from '../blossomField';
import { WORLD_HALF } from '../worldgen';
import { wind } from '../wind';
import { quality } from '../../engine/quality';

const HN = 2048;

/**
 * Ground height over the whole world as a texture, as the realism builders read it (uv = (xz +
 * extent) / (2 * extent)). Only the texels round `area` are filled: the builders that read it only
 * place plants there.
 */
export function regionHeightTex(heightAt: (x: number, z: number) => number, area: { x: number; z: number; r: number }) {
  const data = new Uint16Array(HN * HN);
  const cell = (WORLD_HALF * 2) / HN;
  const toI = (w: number) => Math.floor((w + WORLD_HALF) / cell);
  const i0 = Math.max(0, toI(area.x - area.r));
  const i1 = Math.min(HN - 1, toI(area.x + area.r));
  const j0 = Math.max(0, toI(area.z - area.r));
  const j1 = Math.min(HN - 1, toI(area.z + area.r));
  for (let j = j0; j <= j1; j++)
    for (let i = i0; i <= i1; i++) data[j * HN + i] = THREE.DataUtils.toHalfFloat(heightAt(-WORLD_HALF + (i + 0.5) * cell, -WORLD_HALF + (j + 0.5) * cell));
  const tex = new THREE.DataTexture(data, HN, HN, THREE.RedFormat, THREE.HalfFloatType);
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/**
 * The Blossom Fields' realism plantings: the lily and rose fields and the cherry grove from the
 * realism page, placed on their plots. Sun and wind follow the game's weather; the player parts the
 * flowers.
 */
export function createBlossomFields(heightAt: (x: number, z: number) => number, heightTex: THREE.Texture, inputs: NatureInputs) {
  const { sunDir, sunColor, push } = inputs;
  const group = new THREE.Group();
  const qs = quality();
  const fields = BLOSSOM_PLOTS.filter((p) => p.kind !== 'cherry').map((p) =>
    createFlowerField({
      field: { kind: p.kind as 'lily' | 'whiteRose' | 'redRose', x: p.x, z: p.z, r: p.r, ground: p.ground },
      heightTex,
      extent: WORLD_HALF,
      windDir: wind.dir,
      sunDir,
      sunColor,
      push,
      density: qs.flowerDensity,
      // detail distances follow the flower range setting (44 m is the high preset)
      bands: [10 * (qs.flowerRange / 44), 30 * (qs.flowerRange / 44)],
    }),
  );
  for (const f of fields) group.add(f.group);
  const plot = BLOSSOM_PLOTS.find((p) => p.kind === 'cherry')!;
  const grove = createCherryGrove({ heightAt, windDir: wind.dir, sunDir, sunColor, at: { x: plot.x, z: plot.z, r: plot.r } });
  group.add(grove.group);
  return {
    group,
    /** Where the cherry trees stand, so the game can make them solid. */
    trees: grove.spots,
    update(camera: THREE.Vector3) {
      group.visible = Math.hypot(camera.x - BLOSSOM.x, camera.z - BLOSSOM.z) < BLOSSOM.r + 110;
      if (!group.visible) return;
      for (const f of fields) f.update(camera);
      grove.update(camera);
    },
  };
}
