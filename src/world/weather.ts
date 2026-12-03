import * as THREE from 'three';
import { biomeAt, dayPhase, sunHeight, weatherAt } from './biome';
import { createPrecipitation } from './precipitation';
import { heightAt } from './terrain';
import { createLightning } from './lightning';

type Preset = { sun: THREE.Color; sunI: number; sky: THREE.Color; ground: THREE.Color; hemiI: number; fog: THREE.Color; bg: number; env: number };
const P = (sun: string, sunI: number, sky: string, ground: string, hemiI: number, fog: string, bg: number, env: number): Preset => ({
  sun: new THREE.Color(sun),
  sunI,
  sky: new THREE.Color(sky),
  ground: new THREE.Color(ground),
  hemiI,
  fog: new THREE.Color(fog),
  bg,
  env,
});

// Time-of-day presets, blended by sun height.
const DAY = P('#fff0d6', 2.6, '#bcd6ff', '#4a5a32', 0.25, '#a9bfd6', 1, 0.9);
const GOLD = P('#ffb27a', 2.3, '#f3c2a8', '#5a4a38', 0.55, '#dcae92', 0.8, 0.8);
// moonlight: cool silver, bright enough to read the land and glint on the lakes
const NIGHT = P('#b2c4ff', 0.95, '#3a5088', '#1a1f2a', 0.4, '#111b2d', 0.07, 0.25);
// Weather overlays.
const RAIN_FOG = new THREE.Color('#717d89');
const SNOW_FOG = new THREE.Color('#c6d2df');
const GREY_SKY = new THREE.Color('#9aa3ad');
const SAND_FOG = new THREE.Color('#c79c62');
const MARSH_FOG = new THREE.Color('#8c968a');
/** Extra ambient at full night, so the darkest stormy swamp still reads. */
const NIGHT_FLOOR = 0.45;
const WHITE = new THREE.Color(1, 1, 1);

export type Env = { night: number; rain: number; snow: number; storm: number; wind: number; wet: number; flash: number; overcast: number; sand: number };

/**
 * Drives the sky: day/night cycle with golden dawn and dusk, regional weather (rain, snow, storms
 * with lightning) blended smoothly as the player crosses biomes, plus precipitation.
 */
export function createWeather(scene: THREE.Scene, sun: THREE.DirectionalLight, hemi: THREE.HemisphereLight, fog: THREE.FogExp2) {
  const precip = createPrecipitation();
  scene.add(precip.mesh);
  const lightning = createLightning();
  scene.add(lightning.group);
  const cloudLight = new THREE.Color();
  let strikeGlow = 1;
  const cur = { rain: 0, snow: 0, storm: 0, sand: 0, marsh: 0, wind: 0.3, wet: 0 };
  const env: Env = { night: 0, rain: 0, snow: 0, storm: 0, wind: 0.3, wet: 0, flash: 0, overcast: 0, sand: 0 };
  const c = new THREE.Color();
  const sunDir = new THREE.Vector3();
  const windV = new THREE.Vector2();
  let nextBolt = NaN;
  const wetUniform = { value: 0 };
  let forced: 'rain' | 'snow' | 'storm' | 'sand' | null = null;

  function blend(out: Preset, a: Preset, b: Preset, k: number) {
    out.sun.copy(a.sun).lerp(b.sun, k);
    out.sky.copy(a.sky).lerp(b.sky, k);
    out.ground.copy(a.ground).lerp(b.ground, k);
    out.fog.copy(a.fog).lerp(b.fog, k);
    out.sunI = a.sunI + (b.sunI - a.sunI) * k;
    out.hemiI = a.hemiI + (b.hemiI - a.hemiI) * k;
    out.bg = a.bg + (b.bg - a.bg) * k;
    out.env = a.env + (b.env - a.env) * k;
    return out;
  }
  const mix = P('#000', 0, '#000', '#000', 0, '#000', 0, 0);

  return {
    env,
    wet: wetUniform,
    sunDir,
    cloudLight,
    wind: windV,
    force(k: 'rain' | 'snow' | 'storm' | 'sand' | null) {
      forced = k;
    },
    update(t: number, dt: number, focus: THREE.Vector3, camera: THREE.Camera) {
      // time of day
      const phase = dayPhase(t);
      const h = sunHeight(phase);
      const day = THREE.MathUtils.smoothstep(h, -0.12, 0.3);
      const gold = Math.max(0, 1 - Math.abs(h - 0.05) / 0.3) * 0.85;
      blend(mix, NIGHT, DAY, day);
      blend(mix, mix, GOLD, gold);
      env.night = 1 - day;

      // weather where the player is, eased so crossing a border feels gradual
      const b = biomeAt(focus.x, focus.z, heightAt(focus.x, focus.z));
      const w = forced
        ? { rain: forced === 'rain' ? 0.7 : forced === 'storm' ? 1 : 0, snow: forced === 'snow' ? 1 : 0, storm: forced === 'storm' ? 1 : 0, sand: forced === 'sand' ? 1 : 0, wind: forced === 'sand' ? 1.4 : 0.7 }
        : weatherAt(b, t);
      const k = Math.min(1, dt * 0.35);
      cur.rain += (w.rain - cur.rain) * k;
      cur.snow += (w.snow - cur.snow) * k;
      cur.storm += (w.storm - cur.storm) * k;
      cur.sand += (w.sand - cur.sand) * k;
      cur.marsh += (b.marsh - cur.marsh) * k;
      cur.wind += (w.wind - cur.wind) * k;
      cur.wet += ((cur.rain > 0.15 ? 1 : 0) - cur.wet) * Math.min(1, dt * (cur.rain > 0.15 ? 0.08 : 0.02));
      Object.assign(env, { rain: cur.rain, snow: cur.snow, storm: cur.storm, sand: cur.sand, wind: cur.wind, wet: cur.wet });
      wetUniform.value = cur.wet * b.rain;

      // clouds roll in ahead of the rain, so the sky has greyed over by the time it pours
      // a sandstorm fills the whole sky with dust the same way
      const overcast = Math.min(1, Math.max(cur.rain * 1.8 + cur.snow * 0.9, cur.sand * 1.2));
      env.overcast = overcast;
      c.copy(mix.fog).lerp(RAIN_FOG, cur.rain * 0.8 * day + cur.rain * 0.2).lerp(SNOW_FOG, cur.snow * 0.85 * (0.3 + day * 0.7));
      if (env.night > 0.5) c.lerp(mix.fog, 0.6);
      // the swamp sits in a standing grey-green mist; a sandstorm swallows the desert in ochre dust
      const lit = 0.25 + day * 0.75;
      c.lerp(MARSH_FOG.clone().multiplyScalar(lit), cur.marsh * 0.6).lerp(SAND_FOG.clone().multiplyScalar(lit), cur.sand * 0.9);
      fog.color.copy(c);
      fog.density = 0.0042 + cur.rain * 0.009 + cur.snow * 0.009 + cur.marsh * 0.006 + cur.sand * cur.sand * 0.045;

      // sun sweeps a low arc on the same side so shading always reads; the moon takes over at night
      const elev = h > -0.05 ? 0.25 + h * 0.85 : 0.3;
      const az = THREE.MathUtils.degToRad(140) + (phase - 0.5) * 1.6;
      sunDir.setFromSphericalCoords(1, Math.PI / 2 - elev, h > -0.05 ? az : az + Math.PI);
      sun.color.copy(mix.sun);
      // under rain cloud the sunshine fades to a dull, slightly darker grey day
      // (by night cloud only veils the moon a little, or a stormy night goes pitch black)
      sun.intensity = mix.sunI * (1 - overcast * (0.85 - env.night * 0.45)) * (1 - cur.sand * 0.7);
      hemi.color.copy(mix.sky).lerp(GREY_SKY, overcast * 0.7);
      hemi.groundColor.copy(mix.ground);
      // a floor of cool moonlit ambient keeps players and paths readable on the darkest nights
      hemi.intensity = mix.hemiI * (1 + overcast * 0.5) + env.night * NIGHT_FLOOR;
      scene.backgroundIntensity = mix.bg * (1 - overcast * 0.7) * (1 - cur.sand * 0.8);
      scene.environmentIntensity = mix.env * (1 - overcast * 0.45) + env.night * 0.15;
      cloudLight.copy(mix.sun).lerp(WHITE, 0.6).multiplyScalar(0.12 + day * 0.78);
      cloudLight.lerp(SAND_FOG.clone().multiplyScalar(1.25 * (0.15 + day * 0.85)), cur.sand);

      // lightning whenever a real shower is falling, day or night; storms strike far more often
      const charge = Math.max(0, cur.rain - 0.3) / 0.7 + cur.storm;
      // the wait between strikes tracks the storm as it builds, so the first bolt never waits minutes
      const gap = 18 / Math.max(0.4, Math.min(2, charge));
      if (Number.isNaN(nextBolt)) nextBolt = t + 5;
      nextBolt = Math.min(nextBolt, t + 3 + gap);
      if (charge > 0.05 && t > nextBolt) {
        strikeGlow = lightning.strike(focus, heightAt, camera);
        nextBolt = t + 3 + Math.random() * gap;
      } else if (charge <= 0.05) nextBolt = Math.max(nextBolt, t + 4);
      // the stroke flickers, then the lit clouds fade over a few tenths of a second
      env.flash = Math.max(lightning.update(dt) * strikeGlow, env.flash - dt * 3.5);
      if (env.flash > 0) {
        // a flash floods a dark night but only brightens a grey day a little
        const punch = 0.35 + env.night * 0.65;
        hemi.intensity += env.flash * 3 * punch;
        sun.intensity += env.flash * 1.5 * env.night;
        scene.backgroundIntensity += env.flash * 0.8 * punch;
      }

      windV.set(0.8, 0.3).multiplyScalar(0.6 + cur.wind * 2.2);
      const amount = Math.max(cur.rain, cur.snow);
      const weight = cur.rain + cur.snow > 0.001 ? cur.rain / (cur.rain + cur.snow) : 1;
      precip.update(t, (camera as THREE.PerspectiveCamera).position, amount, weight, windV, 0.35 + day * 0.65 + env.flash, cur.sand);
    },
  };
}
