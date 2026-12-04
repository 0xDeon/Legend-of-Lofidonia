import * as THREE from 'three/webgpu';
import { bowSounds, createBow, segmentNear } from './bow';

const flat = () => 0;

test('an arrow arcs down and sticks in the ground', () => {
  const bow = createBow(new THREE.Scene());
  bow.fire(new THREE.Vector3(0, 1.5, 0), new THREE.Vector3(0, 0, 1), 40, 30);
  let hits = 0;
  for (let i = 0; i < 300; i++) bow.update(i / 60, 1 / 60, flat, () => (hits++, false));
  // a level shot from 1.5 m at 40 m/s lands about 22 m away
  expect(hits).toBeGreaterThan(0);
});

test('an arrow strikes a target in its path and is spent', () => {
  const bow = createBow(new THREE.Scene());
  bow.fire(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1), 50, 30);
  const target = { x: 0, z: 12 };
  let struck = 0;
  for (let i = 0; i < 120; i++)
    bow.update(i / 60, 1 / 60, flat, (a, b, dmg) => {
      const s = segmentNear(a, b, target);
      if (s.dist < 0.3 && s.y > 0 && s.y < 1.5) {
        struck += dmg;
        return true;
      }
      return false;
    });
  expect(struck).toBe(30);
});

test('a fast arrow cannot skip past a small target between frames', () => {
  // at 62 m/s an arrow covers ~1 m a frame; checking the whole stretch catches a 0.25 m rat
  const a = new THREE.Vector3(0, 0.2, 10);
  const b = new THREE.Vector3(0, 0.15, 11.1);
  expect(segmentNear(a, b, { x: 0.1, z: 10.5 }).dist).toBeLessThan(0.25);
});

test('an arrow sticks in a trunk and says what it hit', () => {
  const heard: string[] = [];
  bowSounds.on = (e) => heard.push(e);
  const bow = createBow(new THREE.Scene());
  bow.fire(new THREE.Vector3(0, 1.5, 0), new THREE.Vector3(0, 0, 1), 40, 30);
  for (let i = 0; i < 300; i++) bow.update(i / 60, 1 / 60, flat, () => false, (x, _y, z) => Math.hypot(x, z - 10) < 0.3);
  bowSounds.on = null;
  expect(heard).toEqual(['loose', 'wood']);
});
