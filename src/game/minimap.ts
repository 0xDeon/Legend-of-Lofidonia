import { HUB_RADIUS, WATER_LEVEL, WORLD_HALF, heightAt, layersAt } from '../world/terrain';
import { regionName } from '../world/buildWorld';
import type { Mark } from './waypoint';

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

const MARK_COLOR = { quest: '#ffc845', custom: '#7fc8ff' };

/** A diamond marker at (0, 0) in the current transform, `r` px across. */
function diamond(g: CanvasRenderingContext2D, color: string, r: number, lw: number) {
  g.fillStyle = color;
  g.strokeStyle = '#0b0f1a';
  g.lineWidth = lw;
  g.beginPath();
  g.moveTo(0, -r);
  g.lineTo(r * 0.8, 0);
  g.lineTo(0, r);
  g.lineTo(-r * 0.8, 0);
  g.closePath();
  g.fill();
  g.stroke();
}

/** Centre of each named region, found by sampling the world on a grid. */
function regionCentres(): { name: string; x: number; z: number }[] {
  const n = 64;
  const acc = new Map<string, { x: number; z: number; c: number }>();
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const x = -WORLD_HALF + ((i + 0.5) / n) * WORLD_HALF * 2;
      const z = -WORLD_HALF + ((j + 0.5) / n) * WORLD_HALF * 2;
      const name = regionName(x, z);
      if (!name) continue;
      const a = acc.get(name) ?? { x: 0, z: 0, c: 0 };
      acc.set(name, { x: a.x + x, z: a.z + z, c: a.c + 1 });
    }
  return [...acc].filter(([, a]) => a.c > 4).map(([name, a]) => ({ name, x: a.x / a.c, z: a.z / a.c }));
}

/** `places`: extra named spots labelled on the full map (the stables). */
export function createMinimap(parent: HTMLElement, places: { name: string; x: number; z: number }[] = []) {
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

  // Full-world map: north up, whole world in view.
  const big = document.createElement('div');
  big.className = 'world-map';
  big.hidden = true;
  big.innerHTML = `<div class="world-map-frame"><canvas></canvas><div class="world-map-labels"></div><span class="world-map-n">N</span></div>
    <div class="world-map-bar"><strong class="world-map-here"></strong>
    <span class="world-map-key"><i class="is-you"></i>You<i class="is-ally"></i>Party<i class="is-enemy"></i>Enemy<i class="is-quest"></i>Objective<i class="is-custom"></i>Waypoint</span>
    <span class="world-map-tip">Click the map to set a waypoint, click it again to clear</span>
    <span class="world-map-close"></span></div>`;
  parent.appendChild(big);
  const bigCanvas = big.querySelector('canvas')!;
  const bg = bigCanvas.getContext('2d')!;
  const labels = big.querySelector('.world-map-labels') as HTMLElement;
  const here = big.querySelector('.world-map-here') as HTMLElement;
  const closeHint = big.querySelector('.world-map-close') as HTMLElement;
  let labelled = false;

  let pick: ((x: number, z: number) => void) | null = null;
  bigCanvas.addEventListener('click', (e) => {
    const r = bigCanvas.getBoundingClientRect();
    pick?.(((e.clientX - r.left) / r.width) * WORLD_HALF * 2 - WORLD_HALF, ((e.clientY - r.top) / r.height) * WORLD_HALF * 2 - WORLD_HALF);
  });

  function drawBig(px: number, pz: number, playerYaw: number, blips: Blip[], marks: Mark[]) {
    const css = bigCanvas.clientWidth;
    if (!css) return;
    const s = Math.round(css * dpr);
    if (bigCanvas.width !== s) bigCanvas.width = bigCanvas.height = s;
    const k = s / (WORLD_HALF * 2);
    const sx = (x: number) => (x + WORLD_HALF) * k;
    bg.setTransform(1, 0, 0, 1, 0, 0);
    bg.imageSmoothingEnabled = true;
    bg.drawImage(terrain, 0, 0, s, s);
    bg.strokeStyle = 'rgba(255, 214, 120, 0.9)';
    bg.lineWidth = 2 * dpr;
    bg.beginPath();
    bg.arc(sx(0), sx(0), HUB_RADIUS * k, 0, Math.PI * 2);
    bg.stroke();
    for (const b of blips) {
      bg.fillStyle = b.kind === 'enemy' ? '#ff4d3d' : '#7fd3ff';
      bg.strokeStyle = '#000a';
      bg.lineWidth = dpr;
      bg.beginPath();
      bg.arc(sx(b.x), sx(b.z), 3.5 * dpr, 0, Math.PI * 2);
      bg.fill();
      bg.stroke();
    }
    for (const m of marks) {
      // a dashed route line from you, and the marker
      bg.strokeStyle = MARK_COLOR[m.kind];
      bg.lineWidth = 2 * dpr;
      bg.setLineDash([6 * dpr, 5 * dpr]);
      bg.beginPath();
      bg.moveTo(sx(px), sx(pz));
      bg.lineTo(sx(m.x), sx(m.z));
      bg.stroke();
      bg.setLineDash([]);
      bg.save();
      bg.translate(sx(m.x), sx(m.z));
      diamond(bg, MARK_COLOR[m.kind], 9 * dpr, 2 * dpr);
      bg.restore();
    }
    bg.save();
    bg.translate(sx(px), sx(pz));
    bg.rotate(Math.PI - playerYaw);
    bg.fillStyle = '#ffd36b';
    bg.strokeStyle = '#1b1405';
    bg.lineWidth = 2 * dpr;
    bg.beginPath();
    bg.moveTo(0, -12 * dpr);
    bg.lineTo(8 * dpr, 9 * dpr);
    bg.lineTo(0, 4.5 * dpr);
    bg.lineTo(-8 * dpr, 9 * dpr);
    bg.closePath();
    bg.fill();
    bg.stroke();
    bg.restore();
  }

  let last: { px: number; pz: number; yaw: number; blips: Blip[]; marks: Mark[] } | null = null;

  return {
    get open() {
      return !big.hidden;
    },
    /** Show or hide the full map. `closeLabel` names the button that closes it. */
    toggle(closeLabel: string) {
      big.hidden = !big.hidden;
      if (big.hidden) return;
      closeHint.textContent = `${closeLabel} to close`;
      if (!labelled) {
        labelled = true;
        labels.innerHTML = [...regionCentres(), ...places]
          .map((r) => `<span style="left:${((r.x + WORLD_HALF) / (WORLD_HALF * 2)) * 100}%;top:${((r.z + WORLD_HALF) / (WORLD_HALF * 2)) * 100}%">${r.name}</span>`)
          .join('');
      }
      if (last) drawBig(last.px, last.pz, last.yaw, last.blips, last.marks);
    },
    close() {
      big.hidden = true;
    },
    /** Clicks on the full map, in world coordinates. */
    onPick(fn: (x: number, z: number) => void) {
      pick = fn;
    },
    /** `camYaw` is the orbit yaw: the view looks along -(sin, cos), drawn as map-up. */
    update(px: number, pz: number, playerYaw: number, camYaw: number, blips: Blip[], region: string, marks: Mark[] = []) {
      last = { px, pz, yaw: playerYaw, blips, marks };
      if (!big.hidden) {
        drawBig(px, pz, playerYaw, blips, marks);
        if (here.textContent !== region) here.textContent = region;
      }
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
      for (const m of marks) {
        // route line, then the marker; pinned to the rim when it is further than the minimap shows
        let dx = m.x - px;
        let dz = m.z - pz;
        const d = Math.hypot(dx, dz);
        const rim = VIEW * 0.9;
        if (d > rim) {
          dx *= rim / d;
          dz *= rim / d;
        }
        g.strokeStyle = MARK_COLOR[m.kind];
        g.lineWidth = (2 * dpr) / scale;
        g.setLineDash([(5 * dpr) / scale, (4 * dpr) / scale]);
        g.beginPath();
        g.moveTo(0, 0);
        g.lineTo(dx, dz);
        g.stroke();
        g.setLineDash([]);
        g.save();
        g.translate(dx, dz);
        g.rotate(-camYaw);
        diamond(g, MARK_COLOR[m.kind], (6 * dpr) / scale, (1.5 * dpr) / scale);
        g.restore();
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
      big.remove();
    },
  };
}
