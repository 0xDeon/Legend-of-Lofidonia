import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { gltfLoader } from './gltf';

describe('gltfLoader', () => {
  it('is one shared loader that decodes meshopt and Draco', () => {
    const a = gltfLoader();
    expect(gltfLoader()).toBe(a);
    expect((a as unknown as { meshoptDecoder: unknown }).meshoptDecoder).toBeTruthy();
    expect((a as unknown as { dracoLoader: unknown }).dracoLoader).toBeTruthy();
  });

  it('gives a loader of its own, set up the same, for a separate loading manager', () => {
    const m = new THREE.LoadingManager();
    const b = gltfLoader(m);
    expect(b).not.toBe(gltfLoader());
    expect(b.manager).toBe(m);
    expect((b as unknown as { meshoptDecoder: unknown }).meshoptDecoder).toBeTruthy();
  });
});
