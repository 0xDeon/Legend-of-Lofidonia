import { fbm, noise2 } from './noise';
import { BLOSSOM } from './blossomField';

/**
 * Pure, deterministic world generator: the region map, each region's landform, the ground layers and
 * the climate. `tools/bake_world.ts` runs it once over the whole map and writes the result to
 * public/world/gen, which the game loads; the game only calls into here directly as a fallback (tests,
 * or before the bake exists).
 */

export const WORLD_HALF = 576;
export const HUB_RADIUS = 28;
export const HUB_HEIGHT = 4;
export const WATER_LEVEL = 0;

export const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// ------------------------------------------------------------------ regions

/** Region ids, in the order region weights are returned. */
export const REGIONS = ['meadow', 'greenwood', 'savanna', 'tundra', 'desert', 'marsh'] as const;
export type Region = (typeof REGIONS)[number];
const R = { meadow: 0, greenwood: 1, savanna: 2, tundra: 3, desert: 4, marsh: 5 };

/** Seed points per region (north is -z). Each region is the soft Voronoi cell of its seeds. */
const SEEDS: [number, number][][] = [
  [[0, 0], [0, 170], [0, -150]],
  [[-390, -70], [-330, 110], [-200, -40]],
  [[390, -70], [330, 110], [200, -40]],
  [[-320, -410], [0, -440], [320, -410]],
  [[330, 360], [150, 470], [420, 230]],
  [[-330, 360], [-150, 470], [-420, 230]],
];
/** Border softness, metres: how wide the blend between two regions is. */
const BLEND = 38;

/** Soft region weights (sum 1) after warping space so borders wander instead of running straight. */
export function regionWeights(x: number, z: number): number[] {
  const wx = x + fbm(x * 0.004 + 11, z * 0.004 - 3, 3) * 90;
  const wz = z + fbm(x * 0.004 - 7, z * 0.004 + 19, 3) * 90;
  const d = SEEDS.map((ss) => Math.min(...ss.map(([sx, sz]) => Math.hypot(wx - sx, wz - sz))));
  const m = Math.min(...d);
  const w = d.map((v) => Math.exp(-(v - m) / BLEND));
  const s = w.reduce((a, b) => a + b, 0);
  return w.map((v) => v / s);
}

// ------------------------------------------------------------------ landforms

/**
 * Ridged noise for mountain crests. Plain value noise creases along its grid, which carved straight
 * north-south and east-west trenches into the land; so rotate the input off the grid, warp it, and
 * layer a few octaves, each turned a different way.
 */
const ridged = (x: number, z: number) => {
  const wx = x + fbm(x * 0.6 + 11, z * 0.6 - 4, 2) * 0.9;
  const wz = z + fbm(x * 0.6 - 7, z * 0.6 + 9, 2) * 0.9;
  let sum = 0;
  let amp = 1;
  let norm = 0;
  let px = wx;
  let pz = wz;
  for (let o = 0; o < 3; o++) {
    const a = 0.62 + o * 1.13;
    const rx = px * Math.cos(a) - pz * Math.sin(a);
    const rz = px * Math.sin(a) + pz * Math.cos(a);
    const r = 1 - Math.abs(noise2(rx + o * 17.3, rz - o * 9.1));
    sum += r * r * amp;
    norm += amp;
    amp *= 0.45;
    px *= 2.1;
    pz *= 2.1;
  }
  return sum / norm;
};

function meadowH(x: number, z: number) {
  // rolling hills; the low hollows fill with the Mirror Lakes
  const lakes = smooth(-0.05, -0.3, fbm(x * 0.007 + 140, z * 0.007 - 60, 3)) * 9 * smooth(70, 150, Math.hypot(x, z));
  return fbm(x * 0.006, z * 0.006, 5) * 14 + 5 - lakes;
}

function greenwoodH(x: number, z: number) {
  return 9 + fbm(x * 0.005 + 3, z * 0.005, 5) * 16 + ridged(x * 0.011, z * 0.011) * 9;
}

function savannaH(x: number, z: number) {
  // wide plains with the odd flat-topped butte
  const butte = smooth(0.42, 0.5, fbm(x * 0.008 + 50, z * 0.008, 3));
  return 8 + fbm(x * 0.004, z * 0.004 + 8, 4) * 7 + butte * 13;
}

function tundraH(x: number, z: number) {
  // high snowfields broken by jagged ridges; low basins hold frozen lakes
  const plateau = 24 + fbm(x * 0.004 - 9, z * 0.004, 5) * 22;
  const peaks = ridged(x * 0.007 + 4, z * 0.007 - 2) * 70 * smooth(-0.1, 0.4, fbm(x * 0.003, z * 0.003 + 30, 2));
  const basin = smooth(-0.15, -0.4, fbm(x * 0.006 + 77, z * 0.006 - 41, 3));
  return Math.max(0.6, plateau + peaks) * (1 - basin) + 0.6 * basin;
}

function desertH(x: number, z: number) {
  // crescent dunes rolling across the wind, sandstone mesas, and one oasis
  const a = 0.6;
  const u = x * Math.cos(a) + z * Math.sin(a);
  const v = -x * Math.sin(a) + z * Math.cos(a);
  const bend = fbm(x * 0.006, z * 0.006, 3) * 2.4;
  const crest = 1 - Math.abs(Math.sin(u * 0.03 + bend + Math.sin(v * 0.012) * 1.2));
  const dunes = Math.pow(crest, 2.2) * 9 * (0.55 + 0.45 * fbm(x * 0.003 + 5, z * 0.003, 2));
  const ripples = Math.sin(u * 0.35 + v * 0.05) * 0.12;
  const mesaN = fbm(x * 0.0055 - 60, z * 0.0055 + 13, 4);
  const mesa = smooth(0.36, 0.41, mesaN) * 24 + smooth(0.48, 0.52, mesaN) * 9;
  const oasis = smooth(55, 20, Math.hypot(x - 300, z - 330)) * 13;
  return 9 + fbm(x * 0.003, z * 0.003, 3) * 4 + dunes + ripples + mesa - oasis;
}

function marshH(x: number, z: number) {
  // nearly flat and sodden: hummocks and channels around countless shallow pools
  return -1.25 + fbm(x * 0.018 + 13, z * 0.018, 4) * 2.4 + fbm(x * 0.08, z * 0.08 - 5, 2) * 0.35 + ridged(x * 0.004, z * 0.004) * 1.2;
}

const LANDFORMS = [meadowH, greenwoodH, savannaH, tundraH, desertH, marshH];

/** Unbaked height (no erosion): region landforms blended, ranges along borders, walls at the edge. */
export function exactHeight(x: number, z: number): number {
  const w = regionWeights(x, z);
  let h = 0;
  for (let i = 0; i < w.length; i++) if (w[i] > 0.004) h += w[i] * LANDFORMS[i](x, z);

  // mountain ranges between regions (not around the central meadow), with passes through them
  const order = w.map((v, i) => [v, i] as const).sort((a, b) => b[0] - a[0]);
  const [[w1, r1], [w2, r2]] = order;
  if (r1 !== R.meadow && r2 !== R.meadow) {
    const border = smooth(0.55, 0.05, w1 - w2);
    const pass = smooth(-0.25, 0.1, fbm(x * 0.006 + 31, z * 0.006 - 17, 3));
    h += border * pass * (22 + ridged(x * 0.012, z * 0.012) * 34);
  }
  // the world's rim: a wall of peaks
  const e = Math.max(Math.abs(x), Math.abs(z));
  h += smooth(WORLD_HALF - 85, WORLD_HALF - 10, e) * (45 + ridged(x * 0.009 + 7, z * 0.009) * 45);

  const t = smooth(HUB_RADIUS * 0.75, HUB_RADIUS + 40, Math.hypot(x, z));
  return HUB_HEIGHT + (h - HUB_HEIGHT) * t;
}

// ------------------------------------------------------------------ ground layers & climate

/** Ground layers, in the order the terrain texture array stores them. */
export const LAYERS = ['grass', 'dirt', 'rock', 'snow', 'beach', 'dune', 'sandstone', 'cracked', 'mud', 'moss', 'ice', 'scree'] as const;
export const L = Object.fromEntries(LAYERS.map((n, i) => [n, i])) as Record<(typeof LAYERS)[number], number>;

/** Climate channels, in baked order. */
export const CLIMATE = ['snow', 'rain', 'sun', 'desert', 'marsh', 'forest', 'dry', 'grass'] as const;

export type Climate = { snow: number; rain: number; sun: number; desert: number; marsh: number; forest: number; dry: number; grass: number };

/**
 * Ground layer weights (sum 1) and climate for a point, given its height and slope (rise per metre).
 */
export function groundAt(x: number, z: number, h: number, slope: number): { layers: number[]; climate: Climate } {
  const w = regionWeights(x, z);
  const hub = smooth(HUB_RADIUS, HUB_RADIUS + 30, Math.hypot(x, z));
  const n = fbm(x * 0.02 + 3, z * 0.02 - 7, 3);
  const patch = fbm(x * 0.045 + 11, z * 0.045 - 4, 3);
  const lay = new Array(LAYERS.length).fill(0);
  const add = (k: number, v: number) => (lay[k] += Math.max(0, v));

  // climate
  const altitudeSnow = smooth(46, 60, h + n * 4);
  const snow = Math.min(1, w[R.tundra] + altitudeSnow) * hub;
  const rain = Math.min(1, w[R.marsh] * 0.95 + w[R.greenwood] * 0.65) * hub * (1 - snow);
  const sun = Math.max(0, 1 - snow - rain);
  const swales = smooth(-0.6, 0.05, fbm(x * 0.011 - 31, z * 0.011 + 12, 3));
  const lowland = smooth(WATER_LEVEL + 1, WATER_LEVEL + 4, h);
  const dry = Math.min(1, (w[R.savanna] * swales + w[R.desert]) * lowland) * hub * (1 - snow);

  // per-region ground
  const meadowDirt = smooth(-0.35, 0.35, -n);
  add(L.grass, w[R.meadow] * (1 - meadowDirt));
  add(L.dirt, w[R.meadow] * meadowDirt);
  add(L.moss, w[R.greenwood] * 0.65);
  add(L.grass, w[R.greenwood] * 0.35 * (1 - smooth(0.1, 0.5, patch)));
  add(L.dirt, w[R.greenwood] * 0.35 * smooth(0.1, 0.5, patch));
  const bare = smooth(0.0, 0.4, patch);
  add(L.grass, w[R.savanna] * (1 - bare));
  add(L.dirt, w[R.savanna] * bare * 0.6);
  add(L.cracked, w[R.savanna] * bare * 0.4);
  const flats = smooth(10, 7.5, h);
  const mesaTop = smooth(0.25, 0.55, slope) + smooth(26, 32, h) * 0.6;
  add(L.dune, w[R.desert] * (1 - flats) * (1 - mesaTop));
  add(L.cracked, w[R.desert] * flats * (1 - mesaTop));
  add(L.sandstone, w[R.desert] * mesaTop);
  const pool = smooth(1.2, 0.3, h);
  add(L.mud, w[R.marsh] * (0.45 + pool * 0.55));
  add(L.moss, w[R.marsh] * (1 - pool) * 0.3);
  add(L.grass, w[R.marsh] * (1 - pool) * 0.25);
  const frozen = smooth(1.4, 0.8, h);
  add(L.ice, w[R.tundra] * frozen);
  add(L.snow, w[R.tundra] * (1 - frozen) * (1 - smooth(0.3, 0.6, slope)));
  add(L.scree, w[R.tundra] * (1 - frozen) * smooth(0.3, 0.6, slope));

  // shared rules: steep ground is bare rock, peaks hold snow, shores are sand (mud in the marsh)
  const rock = smooth(0.55, 0.95, slope);
  const shore = (1 - smooth(WATER_LEVEL + 0.6, WATER_LEVEL + 1.8, h)) * (1 - w[R.tundra]) * hub;
  let total = lay.reduce((a, b) => a + b, 0) || 1;
  for (let k = 0; k < lay.length; k++) lay[k] = (lay[k] / total) * (1 - rock) * (1 - shore);
  add(w[R.desert] > 0.5 ? L.sandstone : L.rock, rock);
  add(w[R.marsh] > 0.5 ? L.mud : L.beach, shore);
  if (altitudeSnow > 0 && w[R.tundra] < 0.5) {
    const s = altitudeSnow * (1 - rock * 0.7);
    for (let k = 0; k < lay.length; k++) lay[k] *= 1 - s;
    add(L.snow, s);
  }
  total = lay.reduce((a, b) => a + b, 0) || 1;
  for (let k = 0; k < lay.length; k++) lay[k] /= total;

  // the village plaza is packed earth, fraying into the meadow where the grass starts
  const fromHub = Math.hypot(x, z);
  const plaza = 1 - smooth(HUB_RADIUS * 0.5, HUB_RADIUS * 0.62, fromHub + fbm(x * 0.15, z * 0.15, 2) * 3);
  for (let k = 0; k < lay.length; k++) lay[k] = lay[k] * (1 - plaza) + (k === L.dirt ? plaza : 0);

  // grass grows on meadow ground: thick in green country, none in sand, snow or water
  const grassy = lay[L.grass] + lay[L.dirt] * 0.55 + lay[L.moss] * 0.5 + lay[L.mud] * 0.35;
  const grass = h < WATER_LEVEL + 0.4 || fromHub < HUB_RADIUS * 0.55 ? 0 : Math.min(1, grassy * 1.4) * (1 - snow);

  return {
    layers: lay,
    climate: { snow, rain, sun, desert: w[R.desert] * hub, marsh: w[R.marsh] * hub, forest: w[R.greenwood] * hub, dry, grass },
  };
}

// ------------------------------------------------------------------ erosion (runs on the baked grid)

/**
 * Cut gullies straight down the slope on high ground and roughen it, on a height grid in place.
 * Noise is stretched along the downhill direction (fast across, slow along) and its zero lines are
 * cut in as channels, deeper where the slope is steeper.
 */
export function erode(g: Float32Array, n: number, step: number, half: number) {
  // the downhill direction comes from a blurred copy so gullies follow the big landforms
  const blur = new Float32Array(g.length);
  const k = Math.max(1, Math.round(3 / step));
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      let s = 0;
      let c = 0;
      for (let dj = -k; dj <= k; dj += k)
        for (let di = -k; di <= k; di += k) {
          const ii = Math.min(n - 1, Math.max(0, i + di));
          const jj = Math.min(n - 1, Math.max(0, j + dj));
          s += g[jj * n + ii];
          c++;
        }
      blur[j * n + i] = s / c;
    }
  for (let j = 1; j < n - 1; j++)
    for (let i = 1; i < n - 1; i++) {
      const b = blur[j * n + i];
      const m = smooth(7, 24, b);
      if (m <= 0) continue;
      const x = -half + i * step;
      const z = -half + j * step;
      const gx = (blur[j * n + i + 1] - blur[j * n + i - 1]) / (2 * step);
      const gz = (blur[(j + 1) * n + i] - blur[(j - 1) * n + i]) / (2 * step);
      const gl = Math.hypot(gx, gz);
      if (gl < 1e-4) continue;
      const dx = gx / gl;
      const dz = gz / gl;
      const along = x * dx + z * dz;
      const across = -x * dz + z * dx;
      const steep = Math.min(1, gl * 1.6);
      const channel = (kk: number, s: number) => smooth(0, 0.45, Math.abs(noise2(across * kk + s, along * kk * 0.22 - s)));
      const gullies = (channel(0.075, 3.1) - 1) * 4.2 + (channel(0.17, 8.7) - 1) * 1.6;
      const rubble = fbm(x * 0.09 + 21, z * 0.09 - 5, 3) * 0.9;
      // the hub stays flat
      const hub = smooth(HUB_RADIUS * 0.75, HUB_RADIUS + 40, Math.hypot(x, z));
      g[j * n + i] += (gullies * steep + rubble) * m * hub;
    }
}

/** Region name for the HUD. */
export function regionNameAt(x: number, z: number, h: number): string {
  if (Math.hypot(x, z) < HUB_RADIUS + 12) return 'Frostfall Village';
  const w = regionWeights(x, z);
  const top = w.indexOf(Math.max(...w));
  if (h > 46) return 'Frozen Peaks';
  if (Math.hypot(x - BLOSSOM.x, z - BLOSSOM.z) < BLOSSOM.r * 0.8 && h > WATER_LEVEL + 0.4) return 'Blossom Fields';
  if (REGIONS[top] === 'meadow') return h < WATER_LEVEL + 1.5 ? 'Mirror Lakes' : 'Frostfall Meadows';
  return { greenwood: 'Whispering Greenwood', savanna: 'Ember Flats', tundra: 'Frozen Icelands', desert: 'Sunscorch Dunes', marsh: 'Murkmire Swamp' }[REGIONS[top]] ?? '';
}
