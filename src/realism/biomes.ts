import type { TreeModel } from './forest';

type Opts = Parameters<NonNullable<TreeModel['tweak']>>[0];
type Branch = Record<string, Record<number, number>> & { levels: number; force: { direction: { x: number; y: number; z: number }; strength: number } };
type Leaves = { type: string; count: number; size: number; sizeVariance: number; angle: number; start: number; tint: number };
type Bark = { type: string; tint: number; textureScale: { x: number; y: number } };

/** Evergreen trees taper the trunk to a point whatever the options say; columns and stumps need this off. */
const deciduous = (o: Opts) => ((o as unknown as { type: string }).type = 'deciduous');

const parts = (o: Opts) => ({ b: o.branch as unknown as Branch, l: o.leaves as unknown as Leaves, k: o.bark as unknown as Bark });

/** Saguaro-style cactus: a thick, barely tapering column with a few arms that turn up. */
const saguaro = (arms: number) => (o: Opts) => {
  deciduous(o);
  const { b, l, k } = parts(o);
  b.levels = 1;
  b.length[0] = 20;
  b.radius[0] = 2.2;
  b.taper[0] = 0.08;
  b.taper[1] = 0.1;
  b.gnarliness[0] = 0.01;
  b.gnarliness[1] = 0.01;
  b.children[0] = arms;
  b.start[1] = 0.35;
  b.angle[1] = 88;
  b.length[1] = 8;
  b.radius[1] = 0.65;
  b.sections[0] = 14;
  b.sections[1] = 12;
  b.segments[0] = 12;
  b.segments[1] = 10;
  b.force.direction = { x: 0, y: 1, z: 0 };
  b.force.strength = 0.12;
  l.count = 0;
  k.type = 'pine';
  k.tint = 0x6f8c55;
  k.textureScale = { x: 3, y: 1 };
};

/** Palm: one slender, slightly curving trunk and a crown of long drooping fronds at its top. */
const palm = (o: Opts) => {
  const { b, l, k } = parts(o);
  b.levels = 1;
  b.length[0] = 22;
  b.radius[0] = 0.8;
  b.taper[0] = 0.75;
  b.gnarliness[0] = 0.05;
  b.children[0] = 14;
  b.start[1] = 0.95;
  b.angle[1] = 72;
  b.length[1] = 8;
  b.radius[1] = 0.12;
  b.gnarliness[1] = 0.02;
  b.force.direction = { x: 0, y: 1, z: 0 };
  b.force.strength = -0.04;
  l.type = 'ash';
  l.count = 22;
  l.angle = 70;
  l.size = 2.2;
  l.sizeVariance = 0.3;
  l.start = 0.1;
  l.tint = 0xc8d890;
  k.type = 'pine';
  k.tint = 0xb59c7c;
  k.textureScale = { x: 1, y: 6 };
};

/** Dry desert shrub: a bush with sparse, olive-brown leaves. */
const dryShrub = (o: Opts) => {
  const { l, k } = parts(o);
  l.count = Math.max(1, Math.round(l.count * 0.5));
  l.tint = 0xa59a62;
  k.tint = 0x8a7458;
};

/** Tumbleweed: a dense, leafless ball of pale twigs. */
const tumbleweed = (o: Opts) => {
  const { b, l, k } = parts(o);
  b.levels = 3;
  b.length[0] = 1;
  b.children[0] = 9;
  b.children[1] = 6;
  b.children[2] = 4;
  b.angle[1] = 80;
  b.angle[2] = 70;
  b.angle[3] = 65;
  b.start[1] = 0;
  b.length[1] = 6;
  b.length[2] = 3;
  b.length[3] = 1.5;
  b.radius[0] = 0.3;
  b.gnarliness[1] = 0.6;
  b.gnarliness[2] = 0.7;
  b.gnarliness[3] = 0.6;
  b.force.strength = 0;
  l.count = 0;
  k.tint = 0xc8ae84;
};

/** Dead fir: a pine stripped of needles, grey. */
const deadFir = (o: Opts) => {
  const { l, k } = parts(o);
  l.count = 0;
  k.tint = 0x9a948c;
};

/** Marsh cypress: tall buttressed trunk, high wide limbs, twigs hung with grey-green moss. */
const cypress = (o: Opts) => {
  const { b, l, k } = parts(o);
  b.radius[0] *= 1.4;
  b.taper[0] = 0.55;
  b.start[1] = 0.55;
  b.angle[1] = 55;
  b.length[1] *= 0.8;
  b.force.direction = { x: 0, y: 1, z: 0 };
  b.force.strength = -0.06;
  l.type = 'pine';
  l.count = Math.round(l.count * 1.6);
  l.size *= 1.4;
  l.angle = 5;
  l.tint = 0x9aa88a;
  k.type = 'willow';
  k.tint = 0x7a6f62;
};

/** Reeds: a clump of thin stalks fanning out from one root. */
const reeds = (o: Opts) => {
  deciduous(o);
  const { b, l, k } = parts(o);
  b.levels = 1;
  b.length[0] = 0.4;
  b.radius[0] = 0.4;
  b.children[0] = 24;
  b.start[1] = 0;
  b.angle[1] = 14;
  b.length[1] = 30;
  b.radius[1] = 0.25;
  b.taper[1] = 0.6;
  b.gnarliness[1] = 0.04;
  b.sections[1] = 6;
  b.segments[0] = 3;
  b.segments[1] = 3;
  b.force.strength = 0.01;
  l.count = 0;
  k.tint = 0x8d9a5a;
};

/** Stump: a short, broad, sawn-off trunk. */
const stump = (o: Opts) => {
  deciduous(o);
  const { b, l, k } = parts(o);
  b.levels = 0;
  b.length[0] = 2.2;
  b.radius[0] = 1.6;
  b.taper[0] = 0.25;
  b.gnarliness[0] = 0.05;
  l.count = 0;
  k.tint = 0x7a6a5c;
};

/** Fallen log: a trunk with a few broken limb stubs, laid on its side (`lie`). */
const log = (o: Opts) => {
  deciduous(o);
  const { b, l, k } = parts(o);
  b.levels = 1;
  b.length[0] = 20;
  b.radius[0] = 1.1;
  b.taper[0] = 0.5;
  b.children[0] = 3;
  b.length[1] = 2;
  b.angle[1] = 60;
  l.count = 0;
  k.tint = 0x6d6258;
};

/** Desert: saguaros, palms, dry shrubs and tumbleweeds. Heights in metres. */
export const DESERT: TreeModel[] = [
  { preset: 'Pine Medium', seed: 101, height: [6, 10], tweak: saguaro(3) },
  { preset: 'Pine Medium', seed: 202, height: [4, 7], tweak: saguaro(2) },
  { preset: 'Ash Medium', seed: 303, height: [9, 14], tweak: palm },
  { preset: 'Ash Medium', seed: 404, height: [7, 11], tweak: palm },
  { preset: 'Bush 1', seed: 505, height: [0.8, 1.6], tweak: dryShrub },
  { preset: 'Bush 2', seed: 606, height: [0.6, 1.0], tweak: tumbleweed },
];

/** Alpine: pines and firs (pass `snow` to createForest), and dead firs. */
export const ALPINE: TreeModel[] = [
  { preset: 'Pine Large', seed: 44166, height: [18, 26] },
  { preset: 'Pine Large', seed: 9031, height: [16, 24] },
  { preset: 'Pine Medium', seed: 1777, height: [9, 14] },
  { preset: 'Pine Small', seed: 2888, height: [3, 6] },
  { preset: 'Pine Medium', seed: 3999, height: [10, 16], tweak: deadFir },
];

/** Marsh: moss-hung cypresses and reed clumps. */
export const MARSH: TreeModel[] = [
  { preset: 'Oak Large', seed: 7101, height: [16, 22], tweak: cypress },
  { preset: 'Ash Large', seed: 7202, height: [18, 24], tweak: cypress },
  { preset: 'Oak Medium', seed: 7303, height: [1.4, 2.2], tweak: reeds },
  { preset: 'Oak Medium', seed: 7404, height: [1.0, 1.8], tweak: reeds },
];

/** Dead wood for any woods: stumps and fallen logs (`lie`: `height` is the log's length). */
export const DEADWOOD: TreeModel[] = [
  { preset: 'Oak Medium', seed: 8101, height: [0.5, 1.0], tweak: stump },
  { preset: 'Pine Medium', seed: 8202, height: [0.4, 0.8], tweak: stump },
  { preset: 'Oak Medium', seed: 8303, height: [5, 9], tweak: log, lie: true },
  { preset: 'Pine Medium', seed: 8404, height: [6, 11], tweak: log, lie: true },
];
