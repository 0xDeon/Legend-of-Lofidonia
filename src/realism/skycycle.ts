import * as THREE from 'three/webgpu';
import { dot, equirectUV, mix, texture, uniform, vec3 } from 'three/tsl';
import type { Env } from '../world/env';
import { forestFill } from './forest';
import { toonFill, toonLevel } from '../characters/toon';
import { hazeFog } from './atmosphere';
import { averageSky, loadSky, shrinkSky, SKIES, skyFile, skyTexture } from './sky';
import { createNightSky, navyNight } from './nightSky';
import { blendSky, createSchedule, PHASES, phaseOf, type Mood } from './daycycle';

type Look = { sky: string; sun: number; color?: [number, number, number]; warm?: number; env: number; bg: number; fill: number; toon: number; toonLevel: number; haze: { aerial: number; ground: number; mist: number; mistHeight: number }; minSunY: number };

/**
 * Per-mood light, after the realism page: a photographed sky (its sun or moon sets the light's
 * direction and colour), how much the sky fills the shade, and the haze.
 */
export const MOODS: Record<Mood, Look> = {
  day: { sky: SKIES.day, sun: 3.2, color: [1, 0.96, 0.9], env: 0.7, bg: 1, fill: 0.3, toon: 1, toonLevel: 0.78, haze: { aerial: 0.0008, ground: 0.0015, mist: 0.002, mistHeight: 2 }, minSunY: 0.35 },
  golden: { sky: SKIES.golden, sun: 5.2, warm: 0.35, env: 0.38, bg: 0.48, fill: 0.22, toon: 0.7, toonLevel: 0.78, haze: { aerial: 0.0016, ground: 0.004, mist: 0.009, mistHeight: 2.6 }, minSunY: 0.07 },
  // moonlight: a cool, dim key light from the moon in the photograph, the starry sky as fill
  night: { sky: 'rogland_clear_night', sun: 0.9, color: [0.62, 0.72, 1], env: 2.2, bg: 0.35, fill: 0.08, toon: 0.1, toonLevel: 0.55, haze: { aerial: 0.0012, ground: 0.003, mist: 0.006, mistHeight: 2.2 }, minSunY: 0.07 },
};

const mkV3 = () => uniform(new THREE.Vector3());
const mkC3 = () => uniform(new THREE.Color());
type V3 = ReturnType<typeof mkV3>;
type C3 = ReturnType<typeof mkC3>;

type Sky = { light: Float32Array; bg: THREE.Texture | null; sunDir: THREE.Vector3; color: THREE.Color; flipY: boolean };

const LIGHT_F = 4;

/**
 * The valley's day: the sky, its light and haze move round the phases of `createSchedule`, each
 * blending into the next. The visible sky crossfades on the GPU between two photographs; the scene
 * is lit from a small float copy re-blended on the CPU as the blend moves (its prefiltered maps
 * rebuild from that copy, which is cheap at its size). Only the two skies in use are held at full
 * size. `frozen` keeps the starting mood (dev, `?cycle=0`).
 */
export function createDayCycle(o: {
  scene: THREE.Scene;
  sun: THREE.DirectionalLight;
  sunDir: V3;
  sunColor: C3;
  env: Env;
  heightTex: THREE.Texture;
  extent: number;
  start: Mood;
  frozen: boolean;
  /** Background is the photograph shrunk this many times each way (1: full size). */
  bgScale: number;
  base: string;
}) {
  const { scene, env } = o;
  const schedule = createSchedule(phaseOf(o.start), Math.floor(Math.random() * 1e6), o.frozen);
  const skies = new Map<Mood, Sky>();
  const loading = new Map<Mood, Promise<Sky>>();

  async function load(mood: Mood) {
    const M = MOODS[mood];
    // at half size the 2k photograph is loaded and shown as it is
    const small = o.bgScale >= 2;
    const { hdr, sunDir, sunColor } = await loadSky(skyFile(M.sky, o.bgScale), { base: o.base, minSunY: M.minSunY });
    if (mood === 'night') navyNight(hdr, M.bg);
    const color = M.color ? new THREE.Color(...M.color) : sunColor.clone().lerp(new THREE.Color(1, 0.72, 0.45), M.warm ?? 0);
    const sky: Sky = { light: averageSky(hdr, small ? LIGHT_F / 2 : LIGHT_F).data, bg: shrinkSky(hdr, 1), sunDir, color, flipY: hdr.flipY };
    hdr.dispose();
    skies.set(mood, sky);
    return sky;
  }
  // a download that fails (a slow or dropped connection) is tried again, waiting longer each time
  const failed = new Map<Mood, { at: number; tries: number }>();
  function want(mood: Mood) {
    const s = skies.get(mood);
    if (s && !s.bg) {
      // its full-size sky was let go: load it again
      skies.delete(mood);
      loading.delete(mood);
    }
    const f = failed.get(mood);
    if (!loading.has(mood) && (!f || performance.now() - f.at > Math.min(30_000, 2000 * 2 ** f.tries))) {
      loading.set(
        mood,
        load(mood).then(
          (sky) => (failed.delete(mood), sky),
          (e) => {
            console.warn(`sky ${mood} failed to load, retrying`, e);
            loading.delete(mood);
            failed.set(mood, { at: performance.now(), tries: (f?.tries ?? 0) + 1 });
            throw e;
          },
        ),
      );
    }
    return loading.get(mood) ?? Promise.reject(new Error(`sky ${mood} waiting to retry`));
  }

  // the lit copy everything reads: environment, haze
  // every sky is a 4096x2048 photograph
  const LW = 4096 / LIGHT_F;
  const LH = 2048 / LIGHT_F;
  const lightData = new Float32Array(LW * LH * 4);
  // until the first photograph is in: a soft overcast sky, brighter overhead, so nothing is lit black
  for (let y = 0; y < LH; y++) {
    const up = 1 - y / LH;
    const v = 0.25 + 0.55 * up;
    for (let x = 0; x < LW; x++) lightData.set([v * 0.85, v * 0.92, v, 1], (y * LW + x) * 4);
  }
  const light = skyTexture(lightData, LW, LH, true);
  scene.environment = light;

  // the visible sky: two photographs crossfaded, greyed under cloud
  const k = uniform(0);
  const overcastU = uniform(0);
  const bgA = uniform(1);
  const bgB = uniform(1);
  const placeholder = skyTexture(new Float32Array([0.55, 0.62, 0.72, 1]), 1, 1, true);
  const texA = texture(placeholder, equirectUV());
  const texB = texture(placeholder, equirectUV());
  const raw = mix(texA.rgb.mul(bgA), texB.rgb.mul(bgB), k);
  const grey = dot(raw, vec3(0.2126, 0.7152, 0.0722)).min(4).mul(0.55);
  scene.backgroundNode = mix(raw, vec3(grey), overcastU);
  // a plain colour keeps the renderer treating the scene as having a sky, without converting a texture
  scene.background = new THREE.Color(0);
  scene.backgroundIntensity = 1;

  const haze = { aerial: uniform(0), ground: uniform(0), mist: uniform(0), mistHeight: uniform(2), brightness: uniform(1) };
  scene.fogNode = hazeFog({ sky: light, sunDir: o.sunDir, sunColor: o.sunColor, heightTex: o.heightTex, extent: o.extent, falloff: 0.09, ...haze });

  let night: ReturnType<typeof createNightSky> | null = null;
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  const last = { a: -1, b: -1, k: -1, overcast: -1 };
  const dir = new THREE.Vector3();
  const state = { night: 0, overcast: 0, gold: 0 };

  function apply(t: number) {
    const p = schedule.at(t);
    const A = PHASES[p.a];
    const B = PHASES[p.b];
    const sa = skies.get(A.mood);
    if (!sa?.bg) {
      want(A.mood).catch(() => {});
      return;
    }
    const sb = skies.get(B.mood);
    // fetch the next sky well before its blend; hold until it is in
    if (!sb?.bg) want(B.mood).catch(() => {});
    const kk = sb?.bg ? p.k : 0;
    const b = sb?.bg ? sb : sa;
    const Ma = MOODS[A.mood];
    const Mb = MOODS[sb?.bg ? B.mood : A.mood];
    // let go of full-size skies no longer in use
    for (const [m, s] of skies) if (s.bg && m !== A.mood && m !== B.mood) (s.bg.dispose(), (s.bg = null));

    const overcast = lerp(A.rain, sb?.bg ? B.rain : A.rain, kk);
    k.value = kk;
    overcastU.value = overcast;
    texA.value = sa.bg;
    texB.value = b.bg!;
    bgA.value = Ma.bg;
    bgB.value = Mb.bg;

    // re-blend the lit copy in small steps (its prefiltered maps rebuild each time), and exactly at the ends
    const ends = (kk === 0 || kk === 1) && kk !== last.k;
    if (p.a !== last.a || p.b !== last.b || ends || Math.abs(kk - last.k) > 0.02 || Math.abs(overcast - last.overcast) > 0.02) {
      blendSky(lightData, sa.light, b.light, kk, overcast);
      light.needsUpdate = true;
      light.needsPMREMUpdate = true;
      Object.assign(last, { a: p.a, b: p.b, k: kk, overcast });
    }

    scene.environmentIntensity = lerp(Ma.env, Mb.env, kk) * (1 - overcast * 0.25);
    forestFill.value = lerp(Ma.fill, Mb.fill, kk);
    toonFill.value = lerp(Ma.toon, Mb.toon, kk);
    toonLevel.value = lerp(Ma.toonLevel, Mb.toonLevel, kk);
    haze.aerial.value = lerp(Ma.haze.aerial, Mb.haze.aerial, kk) * (1 + overcast * 1.5);
    haze.ground.value = lerp(Ma.haze.ground, Mb.haze.ground, kk) * (1 + overcast);
    haze.mist.value = lerp(Ma.haze.mist, Mb.haze.mist, kk) * (1 + overcast * 2);
    haze.mistHeight.value = lerp(Ma.haze.mistHeight, Mb.haze.mistHeight, kk);
    haze.brightness.value = lerp(Ma.bg, Mb.bg, kk) * (1 - overcast * 0.3);

    dir.copy(sa.sunDir).lerp(b.sunDir, kk).normalize();
    o.sunDir.value.copy(dir);
    o.sun.color.copy(sa.color).lerp(b.color, kk);
    const intensity = lerp(Ma.sun, Mb.sun, kk) * (1 - overcast * 0.75);
    o.sun.intensity = intensity;
    // the light the plants' translucency reads: dimmed with the key light, so leaves never glow by moonlight
    o.sunColor.value.copy(o.sun.color).multiplyScalar(Math.min(1, intensity / 3.2));

    state.night = lerp(A.mood === 'night' ? 1 : 0, (sb?.bg ? B.mood : A.mood) === 'night' ? 1 : 0, kk);
    state.gold = lerp(A.mood === 'golden' ? 1 : 0, (sb?.bg ? B.mood : A.mood) === 'golden' ? 1 : 0, kk);
    state.overcast = overcast;
    env.night = state.night;
    env.gold = state.gold;
    env.overcast = overcast;
    // the shower comes once the cloud is in, and leaves before it clears
    env.rain = Math.max(0, Math.min(1, (overcast - 0.5) * 2));

    if (!night && skies.get('night')) night = createNightSky(scene, skies.get('night')!.sunDir.clone());
    if (night) night.amount.value = state.night * (1 - overcast);
  }

  let clock = 0;
  // the first sky: keep trying until it is in (the loading screen waits on this)
  const ready = (async () => {
    for (;;) {
      try {
        await want(o.start);
        break;
      } catch {
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
    apply(0);
  })();
  return {
    ready,
    state,
    /** Seconds into the cycle; dev: set it to jump ahead. */
    get time() {
      return clock;
    },
    set time(t: number) {
      clock = t;
    },
    update(dt: number, camera?: THREE.Camera) {
      apply((clock += dt));
      // the ground stays wet a while after the rain
      env.wet += ((env.rain > 0 ? 1 : 0) - env.wet) * Math.min(1, dt * (env.rain > 0 ? 0.05 : 0.01));
      if (night && camera && state.night > 0.001) night.update(dt, camera);
    },
  };
}
