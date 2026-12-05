import * as THREE from 'three/webgpu';
import type { reflector } from 'three/tsl';

type Frame = { camera: THREE.Camera };
type Base = { updateBefore(frame: Frame): unknown; getVirtualCamera(camera: THREE.Camera): THREE.Camera };

/**
 * Trims the water mirror's own render: its camera sees only layer 0 (the game camera's clone would
 * carry layer 1 too, with the grass and far scenery kept out of reflections), and it reuses this
 * frame's shadow maps instead of drawing every cascade again. `casters` lists the shadow lights.
 */
export function mirrorPass(mirror: ReturnType<typeof reflector>, casters: () => THREE.DirectionalLight[]) {
  const base = mirror.reflector as unknown as Base;
  const draw = base.updateBefore.bind(base);
  base.updateBefore = (frame) => {
    base.getVirtualCamera(frame.camera).layers.set(0);
    const ls = casters();
    const was = ls.map((l) => l.shadow.autoUpdate);
    for (const l of ls) l.shadow.autoUpdate = false;
    try {
      return draw(frame);
    } finally {
      ls.forEach((l, i) => (l.shadow.autoUpdate = was[i]));
    }
  };
}
