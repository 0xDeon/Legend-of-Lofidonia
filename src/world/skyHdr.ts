import * as THREE from 'three/webgpu';
import { cos, equirectUV, mix, positionWorldDirection, sin, texture, uniform, vec3 } from 'three/tsl';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';

/** Photographed skies from the realism page: a clear day, and a golden sunset for dawn and dusk. */
const SKIES = { day: '/realism/kloofendal_48d_partly_cloudy_puresky.hdr', gold: '/realism/belfast_sunset_puresky.hdr' };

type Sky = { tex: THREE.Texture; azimuth: number; sunColor: THREE.Color };

/** Load an HDR sky and find its sun (the brightest texel): its azimuth and colour. */
async function loadSky(url: string): Promise<Sky> {
  const tex = await new HDRLoader().setDataType(THREE.FloatType).loadAsync(url);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  const { data, width, height } = tex.image as { data: Float32Array; width: number; height: number };
  let best = 0;
  let bi = 0;
  for (let i = 0; i < width * height; i++) {
    const l = data[i * 4] * 0.2126 + data[i * 4 + 1] * 0.7152 + data[i * 4 + 2] * 0.0722;
    if (l > best) (best = l), (bi = i);
  }
  const u = ((bi % width) + 0.5) / width;
  const phi = (u - 0.5) * Math.PI * 2;
  const sum = [0, 0, 0];
  const cx = bi % width;
  const cy = Math.floor(bi / width);
  for (let y = -6; y <= 6; y++)
    for (let x = -6; x <= 6; x++) {
      const j = (Math.min(height - 1, Math.max(0, cy + y)) * width + ((cx + x + width) % width)) * 4;
      for (let c = 0; c < 3; c++) sum[c] += data[j + c];
    }
  const top = Math.max(...sum);
  return { tex, azimuth: phi, sunColor: new THREE.Color(sum[0] / top, sum[1] / top, sum[2] / top) };
}

/**
 * The game's sky by day: the day and sunset photographs, cross-faded by how golden the light is and
 * turned so the sun in the photograph sits where the game's sun is. The image lighting follows the
 * same choice. By night the background is dimmed by the weather and the night sky draws over it.
 */
export function createHdrSky(scene: THREE.Scene) {
  const goldK = uniform(0);
  const bgI = uniform(1);
  const rotDay = uniform(0);
  const rotGold = uniform(0);
  const turn = (a: typeof rotDay) => {
    const d = positionWorldDirection;
    return vec3(d.x.mul(cos(a)).sub(d.z.mul(sin(a))), d.y, d.x.mul(sin(a)).add(d.z.mul(cos(a))));
  };
  let day: Sky | null = null;
  let gold: Sky | null = null;
  let envIs: 'day' | 'gold' | '' = '';
  const sunColor = new THREE.Color(1, 1, 1);
  void Promise.all([loadSky(SKIES.day), loadSky(SKIES.gold)]).then(([d, g]) => {
    day = d;
    gold = g;
    scene.background = d.tex;
    scene.backgroundNode = mix(texture(d.tex, equirectUV(turn(rotDay))), texture(g.tex, equirectUV(turn(rotGold))), goldK).mul(bgI);
  });
  return {
    /** Colour of the photographed sun for the current blend (multiply into the game's sun light). */
    sunColor,
    update(sunDir: THREE.Vector3, goldness: number, backgroundIntensity: number) {
      if (!day || !gold) return;
      const k = THREE.MathUtils.smoothstep(goldness, 0.15, 0.6);
      goldK.value = k;
      bgI.value = backgroundIntensity;
      const az = Math.atan2(sunDir.z, sunDir.x);
      // turn each photograph about the vertical so its sun's azimuth matches the game's
      rotDay.value = day.azimuth - az;
      rotGold.value = gold.azimuth - az;
      sunColor.copy(day.sunColor).lerp(gold.sunColor, k);
      const want = k > 0.5 ? 'gold' : 'day';
      if (want !== envIs) {
        envIs = want;
        const s = want === 'gold' ? gold : day;
        scene.environment = s.tex;
        scene.environmentRotation.set(0, az - s.azimuth, 0);
      } else scene.environmentRotation.y = az - (envIs === 'gold' ? gold : day).azimuth;
    },
  };
}
