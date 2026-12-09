import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { shrinkSky, skyFile } from './sky';

describe('shrinkSky', () => {
  it('box-averages the sky into a half-float copy a quarter the size', () => {
    const w = 8, h = 4;
    const data = new Float32Array(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set([x < 4 ? 2 : 6, y, 1, 1], (y * w + x) * 4);
    const src = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.FloatType);
    src.flipY = true;
    const small = shrinkSky(src, 4);
    expect([small.image.width, small.image.height]).toEqual([2, 1]);
    expect(small.type).toBe(THREE.HalfFloatType);
    expect(small.flipY).toBe(true);
    expect(small.mapping).toBe(THREE.EquirectangularReflectionMapping);
    const px = Array.from(small.image.data as Uint16Array, (v) => THREE.DataUtils.fromHalfFloat(v));
    expect(px.slice(0, 4)).toEqual([2, 1.5, 1, 1]);
    expect(px.slice(4, 8)).toEqual([6, 1.5, 1, 1]);
  });

  it('clamps the sun core to half-float range instead of overflowing to infinity', () => {
    const src = new THREE.DataTexture(new Float32Array([75000, 1, 1, 1]), 1, 1, THREE.RGBAFormat, THREE.FloatType);
    const v = THREE.DataUtils.fromHalfFloat((shrinkSky(src, 1).image.data as Uint16Array)[0]);
    expect(Number.isFinite(v)).toBe(true);
    expect(v).toBeGreaterThan(60000);
  });
});

describe('skyFile', () => {
  it('picks the 2k photograph where the sky is shown at half size', () => {
    expect(skyFile('x', 2)).toBe('x_2k');
    expect(skyFile('x', 1)).toBe('x');
  });
});
