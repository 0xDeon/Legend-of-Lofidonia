import * as THREE from "three/webgpu";

/**
 * Loading screens. Progress comes from three.js's default loading manager, which every GLTF, texture
 * and HDR loader in the game reports to. "Idle" means nothing has been in flight for a short while,
 * so assets that start loading in waves are all caught before the screen lifts.
 */
const manager = THREE.DefaultLoadingManager;
let loaded = 0;
let total = 0;
let lastChange = performance.now();
manager.onStart = (_url, l, t) => {
  loaded = l;
  total = t;
  lastChange = performance.now();
};
manager.onProgress = (_url, l, t) => {
  loaded = l;
  total = t;
  lastChange = performance.now();
};
manager.onLoad = () => {
  loaded = total;
  lastChange = performance.now();
};

const TIPS = [
  "Lofi was trapped in ice for millennia. He is not in a hurry.",
  "Press B for the emote wheel. Lofi knows a few moves.",
  "Rolling (R) dodges an enemy strike completely.",
  "Snow falls in the Frozen Peaks; the Whispering Grove gets the rain.",
  "Switch weapons with 1 to 5, or cycle with Q.",
  "Press Shift+M to mute, any time.",
];

const el = document.getElementById("loader") as HTMLDivElement;
const bar = el.querySelector(".loader-bar i") as HTMLElement;
const pct = el.querySelector(".loader-pct") as HTMLElement;
const title = el.querySelector(".loader-title") as HTMLElement;
const tip = el.querySelector(".loader-tip") as HTMLElement;
let shown = 0;
let raf = 0;

// a little snow drifting down behind the title
for (let i = 0; i < 26; i++) {
  const f = document.createElement("i");
  f.className = "flake";
  const size = 2 + Math.random() * 3;
  f.style.cssText = `left:${Math.random() * 110 - 10}%;width:${size}px;height:${size}px;animation-duration:${8 + Math.random() * 8}s;animation-delay:${-Math.random() * 16}s`;
  el.append(f);
}

function tick() {
  const f = total > 0 ? loaded / total : 0;
  // never go backwards while new files keep joining the queue; hold back the last 8% for warm-up
  shown = Math.max(shown, Math.min(0.92, f * 0.92));
  bar.style.width = `${(shown * 100).toFixed(1)}%`;
  pct.textContent = `${Math.round(shown * 100)}%`;
  raf = requestAnimationFrame(tick);
}

export const loader = {
  show(heading: string) {
    title.textContent = heading;
    tip.textContent = TIPS[Math.floor(Math.random() * TIPS.length)];
    shown = 0;
    el.hidden = false;
    el.classList.remove("is-done");
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(tick);
  },
  /** Wait until no asset has been loading for `quietMs` (bounded by `maxMs`). */
  async idle(quietMs = 900, maxMs = 30000) {
    const start = performance.now();
    await new Promise((r) => setTimeout(r, 100));
    while (performance.now() - start < maxMs) {
      if (loaded >= total && performance.now() - lastChange > quietMs) return;
      await new Promise((r) => setTimeout(r, 100));
    }
  },
  async hide() {
    cancelAnimationFrame(raf);
    bar.style.width = "100%";
    pct.textContent = "100%";
    await new Promise((r) => setTimeout(r, 250));
    el.classList.add("is-done");
    await new Promise((r) => setTimeout(r, 600));
    el.hidden = true;
  },
};

/** Two animation frames: lets the browser paint the loader before heavy work starts. */
export const nextPaint = () =>
  new Promise<void>((r) =>
    requestAnimationFrame(() => requestAnimationFrame(() => r())),
  );
