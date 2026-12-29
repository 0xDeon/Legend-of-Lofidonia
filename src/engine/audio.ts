import * as THREE from 'three/webgpu';

export type Bus = 'music' | 'sfx' | 'ambient' | 'ui';

export type SoundDef = {
  /** Variant count: files are /audio/<name>_<i>.mp3, or a single /audio/<name>.mp3 when 0. */
  variants?: number;
  bus?: Bus;
  volume?: number;
  /** Random multiplier ranges applied each play, so repeats never sound identical. */
  rate?: [number, number];
  jitter?: number;
  /** Seconds before this sound can play again. */
  antiSpam?: number;
  /** Positional fade: full volume within `near` metres of the focus, silent past `far`. */
  near?: number;
  far?: number;
};

export type LoopHandle = {
  setVolume(v: number, seconds?: number): void;
  setRate(r: number): void;
  setPosition(p: THREE.Vector3 | null): void;
  stop(seconds?: number): void;
};

const BUS_LEVEL: Record<Bus, number> = { music: 0.4, sfx: 0.9, ambient: 0.65, ui: 0.55 };
const MUTE_KEY = 'lophidonia.muted';
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** Positional state shared by every emitter: where the ears are. */
const ears = {
  view: new THREE.Matrix4(),
  focus: new THREE.Vector3(),
};

function createAudio() {
  let ctx: AudioContext | null = null;
  let master: GainNode | null = null;
  const buses = new Map<Bus, GainNode>();
  const defs = new Map<string, SoundDef>();
  const buffers = new Map<string, Promise<AudioBuffer | null>>();
  const lastPlay = new Map<string, number>();
  const lastVariant = new Map<string, number>();
  const positional = new Set<{ p: THREE.Vector3 | null; pan: StereoPannerNode; fade: GainNode; def: SoundDef }>();
  let muted = false;
  try {
    muted = localStorage.getItem(MUTE_KEY) === '1';
  } catch {}
  let focusLost = false;

  function ensure(): AudioContext | null {
    if (ctx) return ctx;
    try {
      ctx = new AudioContext();
    } catch {
      return null;
    }
    master = ctx.createGain();
    master.gain.value = muted || focusLost ? 0 : 1;
    master.connect(ctx.destination);
    for (const b of Object.keys(BUS_LEVEL) as Bus[]) {
      const g = ctx.createGain();
      g.gain.value = BUS_LEVEL[b];
      g.connect(master);
      buses.set(b, g);
    }
    return ctx;
  }

  // Browsers only allow audio after a user gesture.
  const pending = new Set<() => void>();
  const unlock = () => {
    const c = ensure();
    if (!c) return;
    const run = () => {
      for (const f of pending) f();
      pending.clear();
    };
    if (c.state === 'suspended') void c.resume().then(run);
    else run();
  };
  window.addEventListener('pointerdown', unlock, { capture: true });
  window.addEventListener('keydown', unlock, { capture: true });

  function applyMaster() {
    if (!ctx || !master) return;
    master.gain.setTargetAtTime(muted || focusLost ? 0 : 1, ctx.currentTime, 0.08);
  }
  window.addEventListener('blur', () => {
    focusLost = true;
    applyMaster();
  });
  window.addEventListener('focus', () => {
    focusLost = false;
    applyMaster();
  });
  window.addEventListener('keydown', (e) => {
    if (e.code === 'KeyM' && e.shiftKey && !(e.target instanceof HTMLInputElement)) api.setMuted(!muted);
  });

  function url(name: string, i: number) {
    const d = defs.get(name);
    return d?.variants ? `/audio/${name}_${i}.mp3` : `/audio/${name}.mp3`;
  }

  function buffer(u: string): Promise<AudioBuffer | null> {
    let b = buffers.get(u);
    if (!b) {
      const c = ensure();
      b = c
        ? fetch(u)
            .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(u))))
            .then((a) => c.decodeAudioData(a))
            .catch(() => null)
        : Promise.resolve(null);
      buffers.set(u, b);
    }
    return b;
  }

  function pickVariant(name: string, n: number) {
    if (n <= 1) return 0;
    const last = lastVariant.get(name) ?? -1;
    let i = Math.floor(Math.random() * (n - 1));
    if (i >= last) i++;
    lastVariant.set(name, i);
    return i;
  }

  /** Pan from where the emitter sits relative to the camera, squashing depth so sideways shifts read clearly. */
  const tmp = new THREE.Vector3();
  function spatial(p: THREE.Vector3, def: SoundDef) {
    tmp.copy(p).applyMatrix4(ears.view);
    tmp.z *= 0.1;
    const pan = tmp.lengthSq() > 1e-4 ? clamp(tmp.normalize().x, -0.85, 0.85) : 0;
    const d = p.distanceTo(ears.focus);
    const near = def.near ?? 6;
    const far = def.far ?? 40;
    const fade = 1 - clamp((d - near) / (far - near), 0, 1);
    return { pan, fade: fade * fade };
  }

  function chain(c: AudioContext, def: SoundDef, at: THREE.Vector3 | null) {
    const gain = c.createGain();
    const pan = c.createStereoPanner();
    const fade = c.createGain();
    gain.connect(pan).connect(fade).connect(buses.get(def.bus ?? 'sfx')!);
    if (at) {
      const s = spatial(at, def);
      pan.pan.value = s.pan;
      fade.gain.value = s.fade;
    }
    return { gain, pan, fade };
  }

  const api = {
    /** The running context and the effects bus, for sounds built in code; null until audio has started. */
    synth() {
      return ctx && ctx.state === 'running' ? { ctx, out: buses.get('sfx')! } : null;
    },
    register(name: string, def: SoundDef) {
      defs.set(name, def);
    },
    /** Warm the decode cache so the first play has no delay. */
    preload(...names: string[]) {
      if (!ensure()) return;
      for (const n of names) {
        const d = defs.get(n);
        if (!d) continue;
        for (let i = 0; i < Math.max(1, d.variants ?? 0); i++) void buffer(url(n, i));
      }
    },
    play(name: string, o: { at?: THREE.Vector3; volume?: number; rate?: number } = {}) {
      const def = defs.get(name);
      const c = ctx;
      if (!def || !c || c.state !== 'running') return;
      const now = c.currentTime;
      if (def.antiSpam && now - (lastPlay.get(name) ?? -1e9) < def.antiSpam) return;
      lastPlay.set(name, now);
      if (o.at && spatial(o.at, def).fade <= 0.001) return;
      const i = pickVariant(name, def.variants ?? 0);
      void buffer(url(name, i)).then((b) => {
        if (!b || !ctx) return;
        const src = ctx.createBufferSource();
        src.buffer = b;
        const r = def.rate ? def.rate[0] + Math.random() * (def.rate[1] - def.rate[0]) : 1;
        src.playbackRate.value = r * (o.rate ?? 1);
        const n = chain(ctx, def, o.at ?? null);
        const j = def.jitter ?? 0.1;
        n.gain.gain.value = (def.volume ?? 1) * (o.volume ?? 1) * (1 - j + Math.random() * j * 2);
        src.connect(n.gain);
        src.start();
      });
    },
    /**
     * Synthesized thunder. near 0..1: 1 is a strike overhead (a sharp tearing crack, then a heavy
     * boom), 0 a distant storm (a soft low rumble rolling on for seconds). pan -1..1.
     */
    thunder(near: number, pan = 0, delay = 0) {
      const c = ctx;
      if (!c || c.state !== 'running') return;
      const len = 4 + (1 - near) * 4;
      const rate = c.sampleRate;
      const buf = c.createBuffer(2, Math.floor(len * rate), rate);
      for (let ch = 0; ch < 2; ch++) {
        const d = buf.getChannelData(ch);
        // brown noise (deep, rumbly) with a slowly wandering loudness: the roll of thunder
        let b = 0;
        let roll = 0.6;
        let rollTarget = 0.6;
        for (let i = 0; i < d.length; i++) {
          if (i % 2400 === 0) rollTarget = 0.25 + Math.random() * 0.9;
          roll += (rollTarget - roll) * 0.0006;
          b = (b + (Math.random() * 2 - 1) * 0.02) / 1.02;
          const t = i / rate;
          const env = Math.min(1, t / (0.05 + (1 - near) * 0.6)) * Math.exp(-t * (0.45 + near * 0.35));
          d[i] = b * 3.5 * env * roll;
        }
        if (near > 0.35) {
          // the crack: a burst of bright noise and a few sub-booms in the first half second
          const crack = Math.floor(rate * 0.45);
          for (let i = 0; i < crack; i++) {
            const t = i / rate;
            const e = Math.exp(-t * 9) * (0.6 + 0.4 * Math.sin(t * 90 + ch));
            d[i] += (Math.random() * 2 - 1) * e * near * 0.9;
          }
        }
      }
      const src = c.createBufferSource();
      src.buffer = buf;
      const low = c.createBiquadFilter();
      low.type = 'lowpass';
      low.frequency.value = 180 + near * 2600;
      low.Q.value = 0.4;
      const boom = c.createBiquadFilter();
      boom.type = 'lowshelf';
      boom.frequency.value = 120;
      boom.gain.value = 9;
      const g = c.createGain();
      g.gain.value = 0.45 + near * 0.75;
      const p = c.createStereoPanner();
      p.pan.value = clamp(pan, -0.8, 0.8);
      src.connect(low).connect(boom).connect(g).connect(p).connect(buses.get('ambient')!);
      src.start(c.currentTime + delay);
    },
    /** A looping emitter (ambience, campfire, swimming). Starts silent; drive it with setVolume. */
    loop(name: string, at: THREE.Vector3 | null = null): LoopHandle {
      const def = defs.get(name) ?? {};
      let src: AudioBufferSourceNode | null = null;
      let nodes: ReturnType<typeof chain> | null = null;
      let target = 0;
      let rate = 1;
      let stopped = false;
      const entry = { p: at ? at.clone() : null, pan: null as unknown as StereoPannerNode, fade: null as unknown as GainNode, def };
      const start = () => {
        const c = ctx;
        if (!c || c.state !== 'running') {
          pending.add(start);
          return;
        }
        if (src || stopped) return;
        void buffer(url(name, 0)).then((b) => {
          if (!b || !ctx || src || stopped) return;
          src = ctx.createBufferSource();
          src.buffer = b;
          src.loop = true;
          src.playbackRate.value = rate;
          nodes = chain(ctx, def, entry.p);
          nodes.gain.gain.value = 0;
          nodes.gain.gain.setTargetAtTime(target * (def.volume ?? 1), ctx.currentTime, 0.3);
          entry.pan = nodes.pan;
          entry.fade = nodes.fade;
          if (entry.p) positional.add(entry);
          src.connect(nodes.gain);
          src.start(0, Math.random() * b.duration);
        });
      };
      return {
        setVolume(v, seconds = 0.5) {
          target = v;
          if (v > 0.001) start();
          if (nodes && ctx) nodes.gain.gain.setTargetAtTime(v * (def.volume ?? 1), ctx.currentTime, seconds / 3);
        },
        setRate(r) {
          rate = r;
          if (src && ctx) src.playbackRate.setTargetAtTime(r, ctx.currentTime, 0.1);
        },
        setPosition(p) {
          entry.p = p ? (entry.p ?? new THREE.Vector3()).copy(p) : null;
        },
        stop(seconds = 0.4) {
          stopped = true;
          positional.delete(entry);
          if (src && nodes && ctx) {
            nodes.gain.gain.setTargetAtTime(0, ctx.currentTime, seconds / 3);
            const s = src;
            setTimeout(() => s.stop(), seconds * 1000 + 50);
          }
          src = null;
        },
      };
    },
    /**
     * A long looping track (music) played as it downloads, a few seconds held at a time, instead of
     * being decoded whole into memory first. Starts silent; drive it with setVolume.
     */
    stream(name: string): LoopHandle {
      const def = defs.get(name) ?? {};
      let el: HTMLAudioElement | null = null;
      let nodes: ReturnType<typeof chain> | null = null;
      let target = 0;
      let stopped = false;
      const start = () => {
        const c = ctx;
        if (!c || c.state !== 'running') {
          pending.add(start);
          return;
        }
        if (el || stopped) return;
        el = new Audio(url(name, 0));
        el.loop = true;
        el.preload = 'auto';
        nodes = chain(c, def, null);
        nodes.gain.gain.value = 0;
        nodes.gain.gain.setTargetAtTime(target * (def.volume ?? 1), c.currentTime, 0.3);
        c.createMediaElementSource(el).connect(nodes.gain);
        void el.play().catch(() => {});
      };
      return {
        setVolume(v, seconds = 0.5) {
          target = v;
          if (v > 0.001) start();
          if (nodes && ctx) nodes.gain.gain.setTargetAtTime(v * (def.volume ?? 1), ctx.currentTime, seconds / 3);
        },
        setRate(r) {
          if (el) el.playbackRate = r;
        },
        setPosition() {},
        stop(seconds = 0.4) {
          stopped = true;
          if (el && nodes && ctx) {
            nodes.gain.gain.setTargetAtTime(0, ctx.currentTime, seconds / 3);
            const e = el;
            setTimeout(() => {
              e.pause();
              e.removeAttribute('src');
              e.load();
            }, seconds * 1000 + 50);
          }
          el = null;
        },
      };
    },
    /** Update the ears: camera view for panning, gameplay focus for distance. Moves positional loops. */
    listen(camera: THREE.Camera, focus: THREE.Vector3) {
      ears.view.copy(camera.matrixWorldInverse);
      ears.focus.copy(focus);
      if (!ctx) return;
      for (const e of positional) {
        if (!e.p || !e.pan) continue;
        const s = spatial(e.p, e.def);
        e.pan.pan.setTargetAtTime(s.pan, ctx.currentTime, 0.05);
        e.fade.gain.setTargetAtTime(s.fade, ctx.currentTime, 0.1);
      }
    },
    get muted() {
      return muted;
    },
    setMuted(m: boolean) {
      muted = m;
      try {
        localStorage.setItem(MUTE_KEY, m ? '1' : '0');
      } catch {}
      applyMaster();
      for (const cb of muteListeners) cb(m);
    },
    onMute(cb: (m: boolean) => void) {
      muteListeners.add(cb);
      return () => muteListeners.delete(cb);
    },
  };
  const muteListeners = new Set<(m: boolean) => void>();
  return api;
}

export const audio = createAudio();

/** Music playlist with crossfades. */
function createMusic() {
  let current: LoopHandle | null = null;
  let list: string[] = [];
  let index = 0;
  let timer = 0;
  function startTrack(name: string) {
    current?.stop(2.5);
    current = audio.stream(name);
    current.setVolume(1, 3);
  }
  return {
    playlist(names: string[], minutesPerTrack = 4) {
      if (names.join() === list.join()) return;
      list = names;
      index = 0;
      clearInterval(timer);
      startTrack(list[0]);
      if (list.length > 1)
        timer = window.setInterval(() => {
          index = (index + 1) % list.length;
          startTrack(list[index]);
        }, minutesPerTrack * 60000);
    },
    duck(v: number) {
      current?.setVolume(v, 1);
    },
    stop() {
      clearInterval(timer);
      list = [];
      current?.stop(1.5);
      current = null;
    },
  };
}

export const music = createMusic();

const S = (variants: number, bus: Bus, extra: Partial<SoundDef> = {}): SoundDef => ({ variants, bus, ...extra });

audio.register('step_grass', S(5, 'sfx', { volume: 0.45, rate: [0.9, 1.1], near: 4, far: 30 }));
audio.register('step_snow', S(5, 'sfx', { volume: 0.55, rate: [0.9, 1.1], near: 4, far: 30 }));
audio.register('step_stone', S(5, 'sfx', { volume: 0.4, rate: [0.9, 1.1], near: 4, far: 30 }));
audio.register('step_wood', S(5, 'sfx', { volume: 0.45, rate: [0.9, 1.1], near: 4, far: 30 }));
audio.register('land', S(5, 'sfx', { volume: 0.7, rate: [0.85, 1.05] }));
audio.register('punch', S(6, 'sfx', { volume: 0.85, rate: [0.9, 1.1], far: 45 }));
audio.register('clang', S(5, 'sfx', { volume: 0.7, rate: [0.9, 1.1], far: 50 }));
audio.register('plate', S(5, 'sfx', { volume: 0.6, rate: [0.9, 1.1] }));
audio.register('swing', S(3, 'sfx', { volume: 0.7, rate: [0.9, 1.15] }));
audio.register('draw', S(5, 'sfx', { volume: 0.5, antiSpam: 0.3 }));
audio.register('cloth', S(6, 'sfx', { volume: 0.5, rate: [0.9, 1.1] }));
audio.register('splash', S(6, 'sfx', { volume: 0.8, rate: [0.9, 1.1], antiSpam: 0.25 }));
audio.register('stroke', S(6, 'sfx', { volume: 0.45, rate: [0.9, 1.15] }));
audio.register('bubble', S(3, 'sfx', { volume: 0.5 }));
audio.register('grunt_m', S(6, 'sfx', { volume: 0.55, rate: [0.95, 1.05], antiSpam: 0.35 }));
audio.register('hurt_m', S(5, 'sfx', { volume: 0.75, antiSpam: 0.3 }));
audio.register('die_m', S(1, 'sfx', { volume: 0.9 }));
audio.register('grunt_f', S(6, 'sfx', { volume: 0.55, antiSpam: 0.35 }));
audio.register('hurt_f', S(3, 'sfx', { volume: 0.75, antiSpam: 0.3 }));
audio.register('goblin_grunt', S(5, 'sfx', { volume: 0.7, rate: [1.05, 1.3], far: 45 }));
audio.register('goblin_hurt', S(5, 'sfx', { volume: 0.75, rate: [1.05, 1.3], far: 45 }));
audio.register('goblin_die', S(2, 'sfx', { volume: 0.8, rate: [1.05, 1.25], far: 50 }));
audio.register('golem_roar', S(3, 'sfx', { volume: 0.9, rate: [0.6, 0.75], far: 70, antiSpam: 2 }));
audio.register('vexra_attack', S(2, 'sfx', { volume: 0.85, rate: [0.95, 1.08], far: 55, antiSpam: 0.6 }));
audio.register('vexra_hurt', S(2, 'sfx', { volume: 0.8, rate: [0.95, 1.08], far: 55, antiSpam: 0.3 }));
audio.register('vexra_die', S(1, 'sfx', { volume: 0.95, far: 70 }));
audio.register('malvoryn_attack', S(2, 'sfx', { volume: 1, rate: [0.9, 1.02], far: 90, antiSpam: 0.8 }));
audio.register('malvoryn_hurt', S(2, 'sfx', { volume: 0.9, rate: [0.9, 1.05], far: 80, antiSpam: 0.35 }));
audio.register('malvoryn_die', S(1, 'sfx', { volume: 1, far: 120 }));
audio.register('bow_loose', S(3, 'sfx', { volume: 0.75, rate: [0.94, 1.08] }));
audio.register('arrow_flesh', S(3, 'sfx', { volume: 0.8, rate: [0.9, 1.1], far: 45 }));
audio.register('arrow_wood', S(3, 'sfx', { volume: 0.8, rate: [0.92, 1.1], far: 50 }));
audio.register('arrow_ground', S(3, 'sfx', { volume: 0.6, rate: [0.9, 1.1], near: 4, far: 35 }));
audio.register('wolf', S(1, 'ambient', { volume: 0.5, rate: [0.8, 0.95], near: 30, far: 200 }));
audio.register('ui_hover', S(2, 'ui', { volume: 0.35, antiSpam: 0.05 }));
audio.register('ui_click', S(3, 'ui', { volume: 0.6 }));
audio.register('ui_confirm', S(2, 'ui', { volume: 0.7 }));
audio.register('ui_back', S(2, 'ui', { volume: 0.6 }));
audio.register('ui_open', S(2, 'ui', { volume: 0.6 }));
audio.register('ui_switch', S(3, 'ui', { volume: 0.5 }));
audio.register('amb_birds', { bus: 'ambient', volume: 0.6 });
audio.register('amb_forest', { bus: 'ambient', volume: 0.5 });
audio.register('amb_crickets', { bus: 'ambient', volume: 0.5 });
audio.register('amb_fire', { bus: 'ambient', volume: 0.9, near: 2, far: 22 });
audio.register('amb_river', { bus: 'ambient', volume: 0.6 });
audio.register('amb_rain', { bus: 'ambient', volume: 0.8 });
audio.register('amb_storm', { bus: 'ambient', volume: 0.8 });
audio.register('amb_wind', { bus: 'ambient', volume: 0.7 });
audio.register('amb_water', { bus: 'sfx', volume: 0.6 });
audio.register('amb_marsh', { bus: 'ambient', variants: 1, volume: 0.6 });
audio.register('amb_marsh_night', { bus: 'ambient', variants: 1, volume: 0.65 });
audio.register('amb_alpine', { bus: 'ambient', variants: 1, volume: 0.7 });
audio.register('amb_desert', { bus: 'ambient', variants: 1, volume: 0.6 });
audio.register('amb_deadwood', { bus: 'ambient', variants: 1, volume: 0.65 });
audio.register('amb_dawn', { bus: 'ambient', variants: 1, volume: 0.55 });
for (const m of ['music_baguira', 'music_boy', 'music_sudo']) audio.register(m, { bus: 'music', volume: 1 });
