import { HUB_RADIUS, LAYERS, L, REGIONS, WATER_LEVEL, WORLD_HALF, exactHeight, groundAt, regionNameAt, regionWeights } from './worldgen';

const top = (x: number, z: number) => REGIONS[regionWeights(x, z).reduce((b, v, i, w) => (v > w[b] ? i : b), 0)];
const sum = (w: number[]) => w.reduce((a, b) => a + b, 0);

test('the map is five times the old 512 m world by area', () => {
  expect((WORLD_HALF * 2) ** 2 / 512 ** 2).toBeGreaterThan(4.9);
});

test('regions sit where the map says', () => {
  expect(top(0, 0)).toBe('meadow');
  expect(top(-380, -60)).toBe('greenwood');
  expect(top(380, -60)).toBe('savanna');
  expect(top(0, -440)).toBe('tundra');
  expect(top(330, 360)).toBe('desert');
  expect(top(-330, 360)).toBe('marsh');
});

test('region weights are a soft partition', () => {
  for (let x = -500; x <= 500; x += 125)
    for (let z = -500; z <= 500; z += 125) {
      const w = regionWeights(x, z);
      expect(sum(w)).toBeCloseTo(1, 5);
      for (const v of w) expect(v).toBeGreaterThanOrEqual(0);
    }
});

test('ground layers always sum to 1', () => {
  for (const [x, z] of [[0, 0], [330, 360], [-330, 360], [0, -440], [-380, -60], [380, -60]]) {
    const h = exactHeight(x, z);
    const { layers } = groundAt(x, z, h, 0.1);
    expect(layers).toHaveLength(LAYERS.length);
    expect(sum(layers)).toBeCloseTo(1, 4);
  }
});

test('each region gets its own ground and climate', () => {
  const at = (x: number, z: number, h: number) => groundAt(x, z, h, 0.05);
  const desert = at(330, 400, 12);
  expect(desert.layers[L.dune] + desert.layers[L.cracked] + desert.layers[L.sandstone]).toBeGreaterThan(0.6);
  expect(desert.climate.desert).toBeGreaterThan(0.8);
  expect(desert.climate.grass).toBeLessThan(0.2);
  const swamp = at(-330, 360, 0.8);
  expect(swamp.layers[L.mud]).toBeGreaterThan(0.3);
  expect(swamp.climate.rain).toBeGreaterThan(0.6);
  const ice = at(0, -440, 0.6);
  expect(ice.layers[L.ice]).toBeGreaterThan(0.5);
  expect(ice.climate.snow).toBeGreaterThan(0.9);
  const village = at(0, 0, 4);
  expect(village.climate.snow).toBe(0);
  expect(village.layers[L.dirt]).toBeGreaterThan(0.9);
});

test('the village is flat, the swamp is low and wet, the rim is a wall of peaks', () => {
  for (let a = 0; a < Math.PI * 2; a += 0.5) expect(Math.abs(exactHeight(Math.cos(a) * HUB_RADIUS * 0.6, Math.sin(a) * HUB_RADIUS * 0.6) - 4)).toBeLessThan(0.6);
  let n = 0;
  let wet = 0;
  for (let x = -560; x < 0; x += 12)
    for (let z = 0; z < 560; z += 12)
      if (regionWeights(x, z)[5] > 0.7) {
        n++;
        if (exactHeight(x, z) < WATER_LEVEL) wet++;
      }
  expect(wet / n).toBeGreaterThan(0.2);
  expect(exactHeight(WORLD_HALF - 15, 0)).toBeGreaterThan(40);
});

test('region names follow the map', () => {
  expect(regionNameAt(0, 0, 4)).toBe('Frostfall Village');
  expect(regionNameAt(330, 400, 12)).toBe('Sunscorch Dunes');
  expect(regionNameAt(-330, 360, 0.8)).toBe('Murkmire Swamp');
  expect(regionNameAt(0, -440, 20)).toBe('Frozen Icelands');
});
