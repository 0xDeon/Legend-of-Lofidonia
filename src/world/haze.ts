import * as THREE from 'three/webgpu';
import { densityFogFactor, mix, output, uniform, vec4 } from 'three/tsl';
import { hazeFog } from '../realism/atmosphere';
import type { NatureInputs } from './regions/nature';
import { WORLD_HALF } from './worldgen';

const DAY = { aerial: 0.0008, ground: 0.0015, falloff: 0.09, mist: 0.002, mistHeight: 2, brightness: 1 };
const GOLD = { aerial: 0.0016, ground: 0.004, falloff: 0.09, mist: 0.009, mistHeight: 2.6, brightness: 0.48 };
const CLEAR_DENSITY = 0.0042;

/**
 * The realism page's aerial haze, height fog and drifting mist banks, lit by the sky photograph,
 * with the game's weather fog (rain, snow, marsh mist, dust, underwater) laid over it: the weather
 * fog's colour, and its density beyond a clear day's.
 */
export function createHaze(scene: THREE.Scene, weatherFog: THREE.FogExp2, inputs: NatureInputs, heightTex: THREE.Texture) {
  const u = {
    aerial: uniform(DAY.aerial),
    ground: uniform(DAY.ground),
    falloff: uniform(DAY.falloff),
    mist: uniform(DAY.mist),
    mistHeight: uniform(DAY.mistHeight),
    brightness: uniform(DAY.brightness),
    weatherDensity: uniform(0),
    weatherColor: uniform(new THREE.Color()),
  };
  // grey until the sky photographs load
  const blank = new THREE.DataTexture(new Float32Array(8 * 4 * 4).fill(0.6), 8, 4, THREE.RGBAFormat, THREE.FloatType);
  blank.mapping = THREE.EquirectangularReflectionMapping;
  blank.needsUpdate = true;
  const haze = hazeFog({ sky: blank, sunDir: inputs.sunDir, sunColor: inputs.sunColor, heightTex, extent: WORLD_HALF, ...u });
  const w = densityFogFactor(u.weatherDensity);
  scene.fogNode = vec4(mix(haze.rgb, u.weatherColor, w), output.a);
  return {
    /** gold 0..1 (realism golden-hour values), ground: terrain height under the player. */
    update(gold: number, ground: number) {
      const k = THREE.MathUtils.smoothstep(gold, 0.15, 0.6);
      for (const key of ['aerial', 'mist', 'mistHeight', 'falloff'] as const) u[key].value = DAY[key] + (GOLD[key] - DAY[key]) * k;
      // the ground fog is anchored at sea level: keep it at the player's ground instead
      u.ground.value = (DAY.ground + (GOLD.ground - DAY.ground) * k) * Math.exp(u.falloff.value * Math.max(0, ground));
      u.brightness.value = scene.backgroundIntensity;
      u.weatherDensity.value = Math.max(0, weatherFog.density - CLEAR_DENSITY);
      u.weatherColor.value.copy(weatherFog.color);
      if (scene.environment && haze.sky.value !== scene.environment) haze.sky.value = scene.environment;
    },
  };
}
