import * as THREE from 'three';
import { biomeAt, dayPhase, sunHeight, weatherAt } from './biome';
import { createPrecipitation } from './precipitation';
import { heightAt } from './terrain';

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
const NIGHT = P('#8ea7ff', 0.5, '#33457a', '#181c26', 0.35, '#0f1828', 0.07, 0.22);
// Weather overlays.
const RAIN_FOG = new THREE.Color('#717d89');
const SNOW_FOG = new THREE.Color('#c6d2df');

export type Env = { night: number; rain: number; snow: number; storm: number; wind: number; wet: number; flash: number };

/**
 * Drives the sky: day/night cycle with golden dawn and dusk, regional weather (rain, snow, storms
 * with lightning) blended smoothly as the player crosses biomes, plus precipitation.
 */
export function createWeather(scene: THREE.Scene, sun: THREE.DirectionalLight, hemi: THREE.HemisphereLight, fog: THREE.FogExp2) {
  const precip = createPrecipitation();
  scene.add(precip.mesh);
  const cur = { rain: 0, snow: 0, storm: 0, wind: 0.3, wet: 0 };
  const env: Env = { night: 0, rain: 0, snow: 0, storm: 0, wind: 0.3, wet: 0, flash: 0 };
  const c = new THREE.Color();
  const sunDir = new THREE.Vector3();
  const windV = new THREE.Vector2();
  let nextBolt = 8;
  const wetUniform = { value: 0 };
  let forced: 'rain' | 'snow' | 'storm' | null = null;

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
    force(k: 'rain' | 'snow' | 'storm' | null) {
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
      const w = forced ? { rain: forced === 'snow' ? 0 : forced === 'storm' ? 1 : 0.7, snow: forced === 'snow' ? 1 : 0, storm: forced === 'storm' ? 1 : 0, wind: 0.7 } : weatherAt(b, t);
      const k = Math.min(1, dt * 0.35);
      cur.rain += (w.rain - cur.rain) * k;
      cur.snow += (w.snow - cur.snow) * k;
      cur.storm += (w.storm - cur.storm) * k;
      cur.wind += (w.wind - cur.wind) * k;
      cur.wet += ((cur.rain > 0.15 ? 1 : 0) - cur.wet) * Math.min(1, dt * (cur.rain > 0.15 ? 0.08 : 0.02));
      Object.assign(env, { rain: cur.rain, snow: cur.snow, storm: cur.storm, wind: cur.wind, wet: cur.wet });
      wetUniform.value = cur.wet * b.rain;

      const overcast = Math.min(1, cur.rain * 1.3 + cur.snow * 0.9);
      c.copy(mix.fog).lerp(RAIN_FOG, cur.rain * 0.8 * day + cur.rain * 0.2).lerp(SNOW_FOG, cur.snow * 0.85 * (0.3 + day * 0.7));
      if (env.night > 0.5) c.lerp(mix.fog, 0.6);
      fog.color.copy(c);
      fog.density = 0.0042 + cur.rain * 0.009 + cur.snow * 0.009;

      // sun sweeps a low arc on the same side so shading always reads; the moon takes over at night
      const elev = h > -0.05 ? 0.25 + h * 0.85 : 0.45;
      const az = THREE.MathUtils.degToRad(140) + (phase - 0.5) * 1.6;
      sunDir.setFromSphericalCoords(1, Math.PI / 2 - elev, h > -0.05 ? az : az + Math.PI);
      sun.color.copy(mix.sun);
      sun.intensity = mix.sunI * (1 - overcast * 0.75);
      hemi.color.copy(mix.sky);
      hemi.groundColor.copy(mix.ground);
      hemi.intensity = mix.hemiI * (1 + overcast * 0.8);
      scene.backgroundIntensity = mix.bg * (1 - overcast * 0.62);
      scene.environmentIntensity = mix.env * (1 - overcast * 0.35);

      // lightning in storms
      env.flash = Math.max(0, env.flash - dt * 6);
      if (cur.storm > 0.3 && t > nextBolt) {
        env.flash = 1;
        nextBolt = t + 4 + Math.random() * 14 / cur.storm;
      }
      if (env.flash > 0) {
        hemi.intensity += env.flash * 2.5 * (Math.sin(t * 90) > -0.3 ? 1 : 0.3);
        scene.backgroundIntensity += env.flash * 0.8;
      }

      windV.set(0.8, 0.3).multiplyScalar(0.6 + cur.wind * 2.2);
      const amount = Math.max(cur.rain, cur.snow);
      const weight = cur.rain + cur.snow > 0.001 ? cur.rain / (cur.rain + cur.snow) : 1;
      precip.update(t, (camera as THREE.PerspectiveCamera).position, amount, weight, windV, 0.35 + day * 0.65 + env.flash);
    },
  };
}
