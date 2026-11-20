import * as THREE from 'three';
import { emoteClip, findClip, fitToHeight, formatStat, modelUrl } from './character';
import { COMPANIONS, HEROES } from '../data/roster';

test('modelUrl uses the model override, else the id', () => {
  expect(modelUrl({ ...HEROES[1], model: 'lofi' })).toBe('/models/lofi.glb');
  expect(modelUrl(HEROES[0])).toBe('/models/frost-1.glb');
  expect(modelUrl({ ...COMPANIONS[0], model: undefined })).toBe('/models/mossling.glb');
});

test('findClip matches common clip names case-insensitively', () => {
  const robot = ['Dance', 'Death', 'Idle', 'Jump', 'Punch', 'Running', 'Walking', 'Wave'];
  expect(findClip(robot, 'idle')).toBe('Idle');
  expect(findClip(robot, 'walk')).toBe('Walking');
  expect(findClip(robot, 'run')).toBe('Running');
  expect(findClip(robot, 'attack')).toBe('Punch');
  const meshy = ['Armature|Idle_02', 'Armature|Walking', 'Armature|Sword_Slash'];
  expect(findClip(meshy, 'idle')).toBe('Armature|Idle_02');
  expect(findClip(meshy, 'attack')).toBe('Armature|Sword_Slash');
});

test('findClip returns null when nothing matches', () => {
  expect(findClip(['Dance'], 'run')).toBeNull();
  expect(findClip([], 'idle')).toBeNull();
});

test('fitToHeight scales to target height with feet on y=0 and centered', () => {
  const box = new THREE.Box3(new THREE.Vector3(1, -2, 3), new THREE.Vector3(3, 2, 5));
  const { scale, offset } = fitToHeight(box, 2);
  expect(scale).toBeCloseTo(0.5);
  expect(offset.x).toBeCloseTo(-1);
  expect(offset.y).toBeCloseTo(1);
  expect(offset.z).toBeCloseTo(-2);
});

test('fitToHeight survives an empty or flat box', () => {
  expect(fitToHeight(new THREE.Box3(), 2).scale).toBe(1);
  const flat = new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(1, 0, 1));
  expect(fitToHeight(flat, 2).scale).toBe(1);
});

test('formatStat maps 1..10 to arcade 0..99.9', () => {
  expect(formatStat(10)).toBe('99.9');
  expect(formatStat(7)).toBe('69.9');
  expect(formatStat(1)).toBe('09.9');
});

test('emoteClip prefers the exact emote clip, then a loose match, else null', () => {
  const hero = ['Idle', 'Walk', 'Emote_Flex', 'Emote_Wave'];
  expect(emoteClip(hero, 'Flex')).toBe('Emote_Flex');
  expect(emoteClip(['Idle', 'Wave', 'Dance'], 'Wave')).toBe('Wave');
  expect(emoteClip(['Idle', 'Walk'], 'Dab')).toBeNull();
});
