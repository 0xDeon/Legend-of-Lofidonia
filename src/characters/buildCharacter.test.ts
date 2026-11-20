import * as THREE from 'three';
import { ROSTER } from '../data/roster';
import { animateIdle, buildCharacter } from './buildCharacter';

const all = ROSTER.flatMap((species) => species.skins.map((skin) => ({ species, skin })));

test('builds every roster species/skin without throwing, name matches', () => {
  for (const { species, skin } of all) {
    const g = buildCharacter(species, skin);
    expect(g.name).toBe(`${species.id}:${skin.id}`);
  }
});

test('has body child; accessory child iff accessory !== none', () => {
  for (const { species, skin } of all) {
    const g = buildCharacter(species, skin);
    expect(g.getObjectByName('body')).toBeDefined();
    expect(Boolean(g.getObjectByName('accessory'))).toBe(skin.accessory !== 'none');
  }
});

test('bounding box min.y ~ 0 and height between 0.8 and 1.8', () => {
  for (const { species, skin } of all) {
    const box = new THREE.Box3().setFromObject(buildCharacter(species, skin));
    expect(Math.abs(box.min.y)).toBeLessThanOrEqual(0.05);
    const h = box.max.y - box.min.y;
    expect(h).toBeGreaterThanOrEqual(0.8);
    expect(h).toBeLessThanOrEqual(1.8);
  }
});

test('animateIdle changes position.y over time', () => {
  const g = buildCharacter(ROSTER[0], ROSTER[0].skins[0]);
  animateIdle(g, 0);
  const a = g.children[0].position.y;
  animateIdle(g, 0.7);
  expect(g.children[0].position.y).not.toBeCloseTo(a, 4);
});
