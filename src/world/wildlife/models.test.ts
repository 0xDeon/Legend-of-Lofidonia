import * as THREE from 'three/webgpu';
import { inPlaceClips } from './models';

test('clips that walk forward have the travel taken out; the bob stays and the travel is measured', () => {
  // root walks 10 units forward over a 1 s loop and bobs up and down on the way
  const times = [0, 0.25, 0.5, 0.75, 1];
  const values = [0, 0, 0, 0, 1, 2.5, 0, 0, 5, 0, 1, 7.5, 0, 0, 10];
  const walk = new THREE.AnimationClip('Walk', 1, [new THREE.VectorKeyframeTrack('Root.position', times, values)]);
  const still = new THREE.AnimationClip('Idle', 1, [new THREE.VectorKeyframeTrack('Root.position', times, values.map((v, i) => (i % 3 === 1 ? v : 0)))]);
  const [w, s] = inPlaceClips([walk, still]);
  expect(w.travel).toBeCloseTo(10);
  expect(w.node).toBe('Root');
  const out = w.clip.tracks[0].values;
  // forward position no longer advances; the vertical bob is untouched
  expect([out[2], out[5], out[8], out[11], out[14]].map((v) => Math.round(v * 100) / 100)).toEqual([0, 0, 0, 0, 0]);
  expect([out[1], out[4], out[7], out[10], out[13]]).toEqual([0, 1, 0, 1, 0]);
  expect(s.travel).toBe(0);
  expect(s.clip).toBe(still);
});
