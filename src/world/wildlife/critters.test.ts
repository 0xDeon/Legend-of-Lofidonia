import * as THREE from 'three/webgpu';
import { SpotIndex, type WildFrame, type WildWorld } from './common';
import { createCritters } from './critters';

// the animated models stream from the web server; the behaviour runs on the stand-ins
vi.mock('./models', () => ({ makeAnimal: () => new Promise(() => {}) }));
// no Web Audio here
vi.mock('../../game/animalAudio', () => ({ animalSounds: { track() {}, forget() {} } }));

const world: WildWorld = { heightAt: () => 1, meadow: () => 1, snow: () => 0, waterLevel: -1 };

function setup() {
  const bushes = new SpotIndex();
  const trees = new SpotIndex();
  for (let a = 0; a < 40; a++) {
    const r = 15 + (a % 8) * 6;
    bushes.add({ x: Math.cos(a) * r, z: Math.sin(a) * r, r: 0.6 });
    trees.add({ x: Math.cos(a + 0.5) * r, z: Math.sin(a + 0.5) * r, r: 0.3 });
  }
  const critters = createCritters(world, bushes, trees, [], () => {});
  const frame: WildFrame = { t: 0, dt: 0.1, focus: new THREE.Vector3(), threat: 0, day: 1, rain: 0, wind: new THREE.Vector2(), sneaking: false, view: new THREE.Vector2(0, -1) };
  const run = (seconds: number) => {
    for (let i = 0; i < seconds * 10; i++) {
      frame.t += 0.1;
      critters.update(frame);
    }
  };
  return { critters, frame, run };
}

test('animals appear away from the player, never right beside them', () => {
  const { critters, run } = setup();
  run(40);
  const near = critters.nearest(0, 0, 12);
  expect(near).toBeNull();
  expect(critters.nearest(0, 0, 100)).not.toBeNull();
});

test('a killed animal can be gathered once, and does not come straight back', () => {
  const { critters, frame, run } = setup();
  run(60);
  const prey = critters.nearest(0, 0, 100)!;
  expect(prey).not.toBeNull();
  // walk up to it while sneaking, and strike
  frame.focus.set(prey.x + 1, 0, prey.z);
  frame.sneaking = true;
  const killed = critters.hit((a) => Math.hypot(a.x - prey.x, a.z - prey.z) < 0.01, 999, frame.t, { x: prey.x + 1, z: prey.z });
  expect(killed.killed).toHaveLength(1);
  run(1);
  const got = critters.gather(prey.x, prey.z, frame.t);
  expect(got).toHaveLength(1);
  expect(critters.gather(prey.x, prey.z, frame.t + 1)).toHaveLength(0);
});

test('a killed animal topples over in about half a second, whatever clock the caller strikes it on', () => {
  const { critters, frame, run } = setup();
  run(60);
  const prey = critters.nearest(0, 0, 100)! as unknown as { x: number; z: number; root: THREE.Object3D };
  // the game's clock runs minutes behind the world's time of day
  critters.hit((a) => a === (prey as unknown), 999, frame.t - 200, { x: prey.x + 3, z: prey.z });
  run(0.1);
  expect(Math.abs(prey.root.rotation.z)).toBeLessThan(0.3);
  run(1.4);
  expect(Math.abs(prey.root.rotation.z)).toBeGreaterThan(1.2);
});

test('a wounded animal runs off, away from the player', () => {
  const { critters, frame, run } = setup();
  run(60);
  const prey = critters.nearest(0, 0, 100)!;
  const start = { x: prey.x, z: prey.z };
  const from = { x: prey.x + 1.5, z: prey.z };
  frame.focus.set(from.x, 0, from.z);
  critters.hit((a) => a === prey, 1, frame.t, from);
  run(1.5);
  const now = critters.nearest(start.x, start.z, 60);
  // it moved and it moved away (x decreased, away from the player on its +x side)
  expect(now).not.toBeNull();
  expect(Math.hypot(prey.x - start.x, prey.z - start.z)).toBeGreaterThan(1);
  expect(prey.x).toBeLessThan(start.x);
});

test('an animal that notices you freezes and stares first, then bolts: a quick strike lands in that window', () => {
  const { critters, frame, run } = setup();
  run(60);
  const prey = critters.nearest(0, 0, 100)! as unknown as { x: number; z: number; kind: string };
  // walk up openly to 2.5 m: inside every small animal's notice distance
  const start = { x: prey.x, z: prey.z };
  frame.focus.set(prey.x + 2.5, 0, prey.z);
  run(0.2);
  expect(Math.hypot(prey.x - start.x, prey.z - start.z)).toBeLessThan(0.3);
  const hit = critters.hit((a) => a === (prey as unknown), 999, frame.t, { x: prey.x + 2.5, z: prey.z });
  expect(hit.struck).toBe(1);
});

test('left alone, the startled animal runs once the stare is over', () => {
  const { critters, frame, run } = setup();
  run(60);
  const prey = critters.nearest(0, 0, 100)!;
  const start = { x: prey.x, z: prey.z };
  frame.focus.set(prey.x + 2.5, 0, prey.z);
  run(2);
  expect(Math.hypot(prey.x - start.x, prey.z - start.z)).toBeGreaterThan(2);
});

test('online: a follower mirrors the host’s animals, and its blows go to the host', () => {
  const host = setup();
  const guest = setup();
  host.run(60);
  const hits: number[] = [];
  guest.critters.setFollower({ hit: (i) => hits.push(i), gather: () => {} });
  guest.critters.apply(host.critters.snapshot(), host.frame.t);
  guest.run(0.3);
  const prey = host.critters.nearest(0, 0, 100)!;
  const mirror = guest.critters.nearest(prey.x, prey.z, 0.5);
  expect(mirror).not.toBeNull();
  // the guest strikes: nothing dies there, the blow is sent to the host
  const r = guest.critters.hit((a) => Math.hypot(a.x - prey.x, a.z - prey.z) < 0.5, 999, guest.frame.t, { x: prey.x + 1, z: prey.z });
  expect(r.killed).toEqual([]);
  expect(hits).toHaveLength(1);
  // the host applies it; the next update shows the animal dead on the guest too
  expect(host.critters.hitAt(hits[0], 999, host.frame.t, { x: prey.x + 1, z: prey.z }).killed).toHaveLength(1);
  guest.critters.apply(host.critters.snapshot(), host.frame.t);
  expect(guest.critters.nearest(prey.x, prey.z, 0.5)).toBeNull(); // dead animals are not 'nearest'
});
