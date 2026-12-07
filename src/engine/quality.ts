/**
 * Graphics quality: four presets and every setting they set, so a player can start from a preset and
 * tune any single knob. The choice is saved in the browser; `?q=low|medium|high|ultra` overrides it
 * for one visit, and `?q.<setting>=<value>` overrides a single setting.
 *
 * Settings marked "on load" are read when a world is built (they size buffers and scatter props), so a
 * change takes effect the next time the world is entered; the rest apply at once.
 */

export type PresetName = 'low' | 'medium' | 'high' | 'ultra';

export type Quality = {
  /** Top of the dynamic resolution range, as a multiple of the screen's own pixel ratio. */
  renderScale: number;
  /** Multisampled anti-aliasing (on load). */
  msaa: 1 | 4;
  /** Post-processing: occlusion, bloom, grade (on load). */
  post: boolean;
  ao: boolean;
  bloom: boolean;
  /** Sun shadow map size in texels (on load). */
  shadowRes: 1024 | 2048 | 4096;
  /** Half-width in metres of the area round the player that gets sharp sun shadows. */
  shadowRange: number;
  /** Grass blades per square metre, relative to the reference meadow (on load). */
  grassDensity: number;
  /** Width in metres of the patch of grass carried around the player (on load). */
  grassRange: number;
  /** Wildflowers and Blossom Fields flowers per square metre, relative (on load). */
  flowerDensity: number;
  /** Width in metres of the patch of flowers carried around the player (on load). */
  flowerRange: number;
  /** Flower head size, relative. */
  flowerSize: number;
  /** Number of trees, bushes and rocks scattered over the world, relative (on load). */
  propDensity: number;
  /** Minimum gap between big trees in metres (on load). */
  treeSpacing: number;
  /** How far away props are still drawn, relative. */
  drawDistance: number;
  /** How far away props keep their full model before switching to the simple one, relative. */
  detailDistance: number;
  /** How far away props still cast shadows, relative. */
  shadowDistance: number;
};

export const PRESETS: Record<PresetName, Quality> = {
  low: {
    renderScale: 0.75, msaa: 1, post: false, ao: false, bloom: false, shadowRes: 1024, shadowRange: 26,
    grassDensity: 0.35, grassRange: 56, flowerDensity: 0.4, flowerRange: 32, flowerSize: 1.1,
    propDensity: 0.55, treeSpacing: 4.5, drawDistance: 0.6, detailDistance: 0.6, shadowDistance: 0.6,
  },
  medium: {
    renderScale: 1, msaa: 4, post: true, ao: false, bloom: true, shadowRes: 2048, shadowRange: 32,
    grassDensity: 0.65, grassRange: 70, flowerDensity: 0.7, flowerRange: 40, flowerSize: 1.05,
    propDensity: 0.8, treeSpacing: 3.5, drawDistance: 0.85, detailDistance: 0.85, shadowDistance: 0.85,
  },
  high: {
    renderScale: 1.25, msaa: 4, post: true, ao: true, bloom: true, shadowRes: 2048, shadowRange: 36,
    grassDensity: 1, grassRange: 80, flowerDensity: 1, flowerRange: 44, flowerSize: 1,
    propDensity: 1, treeSpacing: 3, drawDistance: 1, detailDistance: 1, shadowDistance: 1,
  },
  ultra: {
    renderScale: 1.5, msaa: 4, post: true, ao: true, bloom: true, shadowRes: 4096, shadowRange: 48,
    grassDensity: 1.35, grassRange: 104, flowerDensity: 1.3, flowerRange: 60, flowerSize: 1,
    propDensity: 1.25, treeSpacing: 2.5, drawDistance: 1.4, detailDistance: 1.5, shadowDistance: 1.4,
  },
};

/** Slider ranges for the options panel, in display order. */
export const RANGES: { key: keyof Quality; label: string; min: number; max: number; step: number; onLoad?: boolean }[] = [
  { key: 'renderScale', label: 'Render scale', min: 0.5, max: 2, step: 0.05 },
  { key: 'shadowRange', label: 'Sharp shadow area (m)', min: 16, max: 64, step: 2 },
  { key: 'grassDensity', label: 'Grass density', min: 0.1, max: 1.6, step: 0.05, onLoad: true },
  { key: 'grassRange', label: 'Grass distance (m)', min: 40, max: 128, step: 4, onLoad: true },
  { key: 'flowerDensity', label: 'Flower density', min: 0.1, max: 1.6, step: 0.05, onLoad: true },
  { key: 'flowerRange', label: 'Flower distance (m)', min: 24, max: 80, step: 4, onLoad: true },
  { key: 'flowerSize', label: 'Flower size', min: 0.6, max: 1.6, step: 0.05 },
  { key: 'propDensity', label: 'Trees and props', min: 0.3, max: 1.5, step: 0.05, onLoad: true },
  { key: 'treeSpacing', label: 'Gap between trees (m)', min: 1.5, max: 8, step: 0.25, onLoad: true },
  { key: 'drawDistance', label: 'Draw distance', min: 0.4, max: 1.6, step: 0.05 },
  { key: 'detailDistance', label: 'Detail distance', min: 0.4, max: 1.8, step: 0.05 },
  { key: 'shadowDistance', label: 'Shadow distance', min: 0.4, max: 1.6, step: 0.05 },
];

/**
 * Alpha to coverage cuts leaf and grass cards out with the multisample mask; with MSAA off there is no
 * mask, the cut-out is lost and each card's (often white) transparent texels show. Off without MSAA.
 */
export const alphaToCoverage = () => current.msaa > 1;

const KEY = 'lophidonia.quality';
type Saved = { preset: PresetName | 'custom'; custom?: Partial<Quality> };

function load(): Saved | null {
  try {
    const s = localStorage.getItem(KEY);
    return s ? (JSON.parse(s) as Saved) : null;
  } catch {
    return null;
  }
}

/** A first guess at the right preset from what the browser says about the machine. */
async function guess(): Promise<PresetName> {
  const mobile = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
  if (mobile) return 'low';
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<{ info?: { vendor?: string; architecture?: string } } | null> } }).gpu;
  if (!gpu) return 'medium';
  const adapter = await gpu.requestAdapter().catch(() => null);
  if (!adapter) return 'medium';
  const vendor = `${adapter.info?.vendor ?? ''} ${adapter.info?.architecture ?? ''}`.toLowerCase();
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8;
  // built-in laptop graphics (Intel UHD/Iris, Apple's own chips) share memory with the CPU and run hot:
  // start them light, and let the player turn things up
  if (/intel/.test(vendor)) return 'low';
  if (/apple/.test(vendor)) return memory >= 16 ? 'medium' : 'low';
  if (/nvidia|amd|ati/.test(vendor)) return memory >= 8 ? 'high' : 'medium';
  return 'low';
}

let preset: PresetName | 'custom' = 'high';
let current: Quality = { ...PRESETS.high };
const listeners = new Set<(q: Quality) => void>();

function applyUrl() {
  const q = new URLSearchParams(location.search);
  const p = q.get('q');
  if (p && p in PRESETS) {
    preset = p as PresetName;
    current = { ...PRESETS[preset] };
  }
  for (const [k, v] of q) {
    if (!k.startsWith('q.')) continue;
    const key = k.slice(2) as keyof Quality;
    if (!(key in current)) continue;
    const base = current[key];
    (current as Record<string, unknown>)[key] = typeof base === 'boolean' ? v === '1' || v === 'true' : Number(v);
    preset = 'custom';
  }
}

/** Read the saved choice (or guess one on a first visit). Call once before the first world is built. */
export async function initQuality() {
  const saved = load();
  if (saved) {
    preset = saved.preset;
    current = saved.preset === 'custom' ? { ...PRESETS.high, ...saved.custom } : { ...PRESETS[saved.preset] };
  } else {
    preset = await guess();
    current = { ...PRESETS[preset] };
  }
  applyUrl();
}

/** The settings in force. */
export const quality = (): Readonly<Quality> => current;
export const qualityPreset = () => preset;

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(preset === 'custom' ? { preset, custom: current } : { preset }));
  } catch {
    // private mode: the choice lasts for this visit
  }
  for (const f of listeners) f(current);
}

export function setPreset(p: PresetName) {
  preset = p;
  current = { ...PRESETS[p] };
  save();
}

export function setQuality<K extends keyof Quality>(key: K, value: Quality[K]) {
  current = { ...current, [key]: value };
  preset = 'custom';
  save();
}

/** Called with the new settings whenever the player changes them. */
export function onQualityChange(f: (q: Quality) => void) {
  listeners.add(f);
  return () => listeners.delete(f);
}
