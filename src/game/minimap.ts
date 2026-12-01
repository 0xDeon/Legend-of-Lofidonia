import { HUB_RADIUS, WATER_LEVEL, WORLD_HALF, heightAt, layersAt } from '../world/terrain';

/** Map colour per ground layer (worldgen LAYERS order). */
const LAYER_RGB: [number, number, number][] = [
  [86, 120, 56], [124, 104, 78], [128, 124, 116], [232, 238, 244], [196, 182, 140], [222, 190, 128],
  [190, 116, 70], [182, 166, 136], [72, 66, 44], [92, 112, 50], [168, 210, 222], [140, 132, 122],
];

const RES = 512;
const SIZE = 196;
const VIEW = 90;

function bakeTerrain(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = RES;
  const g = c.getContext('2d')!;
  const img = g.createImageData(RES, RES);
  const step = (WORLD_HALF * 2) / RES;
  for (let j = 0; j < RES; j++)
    for (let i = 0; i < RES; i++) {
      const x = -WORLD_HALF + (i + 0.5) * step;
      const z = -WORLD_HALF + (j + 0.5) * step;
      const h = heightAt(x, z);
      const shade = Math.max(-1, Math.min(1, (heightAt(x - step, z - step) - h) * 0.25));
      const w = layersAt(x, z);
      let rgb: [number, number, number] = [0, 0, 0];
      w.forEach((v, l) => (rgb = [rgb[0] + LAYER_RGB[l][0] * v, rgb[1] + LAYER_RGB[l][1] * v, rgb[2] + LAYER_RGB[l][2] * v]));
      if (h < WATER_LEVEL) rgb = [46, 98, 132];
      const k = (j * RES + i) * 4;
      const f = 1 + shade * 0.35;
      img.data[k] = rgb[0] * f;
      img.data[k + 1] = rgb[1] * f;
      img.data[k + 2] = rgb[2] * f;
      img.data[k + 3] = 255;
    }
  g.putImageData(img, 0, 0);
  return c;
}

export type Blip = { x: number; z: number; kind: 'enemy' | 'ally' };

export function createMinimap(parent: HTMLElement) {
  const wrap = document.createElement('div');
  wrap.className = 'hud-map';
  wrap.innerHTML = '<canvas></canvas><span class="hud-map-n">N</span><span class="hud-map-region"></span>';
  parent.appendChild(wrap);
  const canvas = wrap.querySelector('canvas')!;
  const dpr = Math.min(2, devicePixelRatio || 1);
  canvas.width = canvas.height = SIZE * dpr;
  const g = canvas.getContext('2d')!;
  const terrain = bakeTerrain();
  const north = wrap.querySelector('.hud-map-n') as HTMLElement;
  const regionEl = wrap.querySelector('.hud-map-region') as HTMLElement;
  const toPx = RES / (WORLD_HALF * 2);

  return {
    /** `camYaw` is the orbit yaw: the view looks along -(sin, cos), drawn as map-up. */
    update(px: number, pz: number, playerYaw: number, camYaw: number, blips: Blip[], region: string) {
      const s = SIZE * dpr;
      const r = s / 2;
      const scale = s / (VIEW * 2);
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, s, s);
      g.save();
      g.beginPath();
      g.arc(r, r, r, 0, Math.PI * 2);
      g.clip();
      g.fillStyle = '#1c2a33';
      g.fillRect(0, 0, s, s);
      // world -> screen: translate to player, rotate so view direction points up
      g.translate(r, r);
      g.rotate(camYaw);
      g.scale(scale, scale);
      g.imageSmoothingEnabled = true;
      g.drawImage(terrain, -WORLD_HALF - px, -WORLD_HALF - pz, RES / toPx, RES / toPx);
      g.strokeStyle = 'rgba(255, 214, 120, 0.9)';
      g.lineWidth = (1.5 * dpr) / scale;
      g.beginPath();
      g.arc(-px, -pz, HUB_RADIUS, 0, Math.PI * 2);
      g.stroke();
      for (const b of blips) {
        const dx = b.x - px;
        const dz = b.z - pz;
        if (dx * dx + dz * dz > VIEW * VIEW * 1.2) continue;
        g.fillStyle = b.kind === 'enemy' ? '#ff4d3d' : '#7fd3ff';
        g.beginPath();
        g.arc(dx, dz, 2.6 / scale * dpr, 0, Math.PI * 2);
        g.fill();
      }
      g.restore();
      // player arrow, rotated relative to the view
      g.save();
      g.translate(r, r);
      g.rotate(camYaw - playerYaw + Math.PI);
      g.fillStyle = '#ffd36b';
      g.strokeStyle = '#1b1405';
      g.lineWidth = 1.5 * dpr;
      g.beginPath();
      g.moveTo(0, -9 * dpr);
      g.lineTo(6 * dpr, 7 * dpr);
      g.lineTo(0, 3.5 * dpr);
      g.lineTo(-6 * dpr, 7 * dpr);
      g.closePath();
      g.fill();
      g.stroke();
      g.restore();
      // north marker on the rim
      const nx = Math.sin(camYaw) * (SIZE / 2 - 11);
      const ny = -Math.cos(camYaw) * (SIZE / 2 - 11);
      north.style.transform = `translate(${nx}px, ${ny}px)`;
      if (regionEl.textContent !== region) regionEl.textContent = region;
    },
    dispose() {
      wrap.remove();
    },
  };
}
