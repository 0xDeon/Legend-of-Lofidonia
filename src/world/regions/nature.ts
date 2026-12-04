import * as THREE from 'three/webgpu';
import { float, smoothstep, step, texture, uniform } from 'three/tsl';
import type { Node } from 'three/webgpu';
import { createMeadow } from '../../realism/meadow';
import { createForest, type Spot, type TreeModel } from '../../realism/forest';
import { createGroundCover, DEFAULT_COVER } from '../../realism/cover';
import { quality } from '../../engine/quality';
import { BLOSSOM_PLOTS } from '../blossomField';
import { trailDist, worldUv } from '../nodes';
import { WATER_LEVEL, WORLD_HALF } from '../worldgen';
import { wind } from '../wind';
import { regionHeightTex } from './blossomFields';

/** Sun and player inputs every realism builder reads, driven from the game each frame. */
export function natureInputs() {
  return { sunDir: uniform(new THREE.Vector3(0, 1, 0)), sunColor: uniform(new THREE.Color(1, 1, 1)), push: uniform(new THREE.Vector3()) };
}
export type NatureInputs = ReturnType<typeof natureInputs>;

/**
 * The realism page's meadow over the whole world, kept to where the game's grass map says grass
 * grows: none on sand, snow, rock, water's edge or the trodden middle of a trail, short in the
 * Blossom plots. Density follows the quality setting.
 */
export function createWorldMeadow(heightAt: (x: number, z: number) => number, grassTex: THREE.Texture, inputs: NatureInputs) {
  const heightTex = regionHeightTex(heightAt, { x: 0, z: 0, r: WORLD_HALF * 1.5 });
  const density = (xz: Node<'vec2'>): Node<'float'> => {
    const cover = smoothstep(0.08, 0.5, texture(grassTex, worldUv(xz)).level(float(0)).a);
    const offTrail = smoothstep(0.7, 1.6, trailDist(xz));
    const dry = texture(heightTex, worldUv(xz)).level(float(0)).r;
    return cover.mul(offTrail).mul(step(WATER_LEVEL + 0.15, dry));
  };
  return {
    heightTex,
    density,
    mesh: createMeadow({
      heightTex,
      extent: WORLD_HALF,
      windDir: wind.dir,
      sunDir: inputs.sunDir,
      sunColor: inputs.sunColor,
      push: inputs.push,
      scale: quality().grassDensity,
      density,
      lawns: BLOSSOM_PLOTS.map((p) => ({ x: p.x, z: p.z, r: p.r, k: p.kind === 'cherry' ? 0.4 : 0.62 })),
    }),
  };
}

/**
 * EZ-Tree woods from the realism page for the game's broadleaf forests: one forest per call (one
 * region), with draw and detail distances from the quality settings.
 */
export function createWorldForest(
  heightAt: (x: number, z: number) => number,
  spots: Spot[],
  inputs: NatureInputs,
  seed: number,
  o: { models?: TreeModel[]; far?: number } = {},
) {
  const qs = quality();
  const far = (o.far ?? 300) * qs.drawDistance;
  // small plants switch detail sooner than big trees
  const near = Math.min(40, (o.far ?? 300) * 0.2) * qs.detailDistance;
  const forest = createForest({
    heightAt,
    spots,
    windDir: wind.dir,
    sunDir: inputs.sunDir,
    sunColor: inputs.sunColor,
    seed,
    models: o.models,
    far,
    bands: [near, near * 2],
  });
  return forest;
}

/**
 * The realism page's scanned ground cover (grass tufts, celandine, dandelions, ferns) round the
 * camera, on the same ground as the meadow. Count and box size follow the grass quality settings.
 */
export async function createWorldCover(heightTex: THREE.Texture, density: (xz: Node<'vec2'>) => Node<'float'>) {
  const qs = quality();
  if (qs.grassDensity < 0.3) return null;
  const k = Math.min(1, qs.grassDensity);
  return createGroundCover({
    heightTex,
    extent: WORLD_HALF,
    windDir: wind.dir,
    density,
    box: qs.grassDensity >= 1.2 ? 40 : qs.grassDensity >= 0.9 ? 34 : 26,
    kinds: DEFAULT_COVER.map((c) => ({ ...c, perM2: c.perM2 * k })),
  });
}
