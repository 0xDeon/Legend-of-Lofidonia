import * as THREE from 'three/webgpu';
import { reflector } from 'three/tsl';
import { mirrorPass } from './mirror';

test('the mirror draws only layer 0, with the shadow maps left as they are, and puts everything back', () => {
  const mirror = reflector();
  const base = mirror.reflector as unknown as { updateBefore(f: unknown): unknown; getVirtualCamera(c: THREE.Camera): THREE.Camera };
  const sun = new THREE.DirectionalLight();
  const seen: { mask: number; auto: boolean }[] = [];
  const camera = new THREE.PerspectiveCamera();
  camera.layers.enable(1);
  base.updateBefore = () => {
    seen.push({ mask: base.getVirtualCamera(camera).layers.mask, auto: sun.shadow.autoUpdate });
  };
  mirrorPass(mirror, () => [sun]);
  base.updateBefore({ camera });
  expect(seen).toEqual([{ mask: 1, auto: false }]);
  expect(sun.shadow.autoUpdate).toBe(true);
  expect(camera.layers.mask).toBe(3);
});
