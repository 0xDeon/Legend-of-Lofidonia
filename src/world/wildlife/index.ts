import * as THREE from 'three/webgpu';
import { animalSounds } from '../../game/animalAudio';
import { createBirds } from './birds';
import { createButterflies } from './butterflies';
import { SpotIndex, type Spot, type WildFrame, type WildWorld } from './common';
import { createCritters } from './critters';
import { createAmbientParticles, createLeafBurst } from './particles';

/** Everything alive in the landscape that isn't a character: birds, butterflies, critters, fireflies. */
/** clearings: slots this fills with each visible animal's x, z and the radius of grass it flattens. */
export function createWildlife(world: WildWorld, clearings: THREE.Vector3[] = []) {
  const bushes = new SpotIndex();
  const trees = new SpotIndex();
  const group = new THREE.Group();
  const birds = createBirds(world);
  const butterflies = createButterflies(world);
  const leaves = createLeafBurst();
  const at = new THREE.Vector3();
  const critters = createCritters(world, bushes, trees, clearings, (x, y, z, r) => {
    leaves.burst(x, y, z, r, 9);
    animalSounds.rustle(at.set(x, y + 0.5, z));
  });
  const particles = createAmbientParticles(world);
  group.add(birds.mesh, butterflies.mesh, leaves.mesh, critters.group, particles.group);

  const last = new THREE.Vector3();
  let threat = 0;
  let first = true;
  const frame: WildFrame = { t: 0, dt: 0, focus: new THREE.Vector3(), threat: 0, day: 1, rain: 0, wind: new THREE.Vector2(), sneaking: false, view: new THREE.Vector2(0, -1) };
  const fwd = new THREE.Vector3();

  return {
    group,
    /** Hunting: strike, find, and gather animals. */
    hunt: {
      hit: critters.hit,
      shoot: critters.shoot.bind(critters),
      ray: critters.ray,
      nearest: critters.nearest,
      gather: critters.gather,
      // online sync: the host runs the animals, the others mirror them
      setPlayers: critters.setPlayers,
      setFollower: critters.setFollower,
      snapshot: critters.snapshot,
      apply: critters.apply,
      hitAt: critters.hitAt.bind(critters),
      gatheredAt: critters.gatheredAt,
      debugList: critters.debugList,
      debugPlace: critters.debugPlace,
      debugBox: critters.debugBox,
    },
    /** The player is sneaking (crouched, slow). */
    setSneaking(on: boolean) {
      frame.sneaking = on;
    },
    addTrees(list: Spot[]) {
      for (const s of list) trees.add(s);
    },
    addBushes(list: Spot[]) {
      for (const s of list) bushes.add(s);
    },
    update(t: number, dt: number, focus: THREE.Vector3, env: { night: number; rain: number; snow: number }, wind: THREE.Vector2, camera?: THREE.PerspectiveCamera) {
      if (first) last.copy(focus);
      first = false;
      const speed = dt > 0 ? Math.hypot(focus.x - last.x, focus.z - last.z) / dt : 0;
      threat += (Math.min(speed, 12) - threat) * Math.min(1, dt * 6);
      last.copy(focus);
      Object.assign(frame, { t, dt, threat, day: 1 - env.night, rain: env.rain });
      frame.focus.copy(focus);
      frame.wind.copy(wind);
      if (camera) {
        camera.getWorldDirection(fwd);
        frame.view.set(fwd.x, fwd.z).normalize();
      }
      if (camera) particles.resize(window.innerHeight / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)));
      birds.update(frame);
      butterflies.update(frame);
      critters.update(frame);
      leaves.update(dt, world.heightAt);
      particles.update(frame, world.snow(focus.x, focus.z));
    },
  };
}
