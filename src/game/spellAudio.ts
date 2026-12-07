import { audio } from '../engine/audio';

/**
 * Spell sounds made in code: no sound files to fetch or license. Each is filtered noise and a few
 * oscillators shaped by envelopes. `near` 0..1 is how close the sound is (1: at the listener).
 */

const noiseCache = new WeakMap<BaseAudioContext, AudioBuffer>();
function noise(ctx: BaseAudioContext) {
  let b = noiseCache.get(ctx);
  if (!b) {
    b = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    noiseCache.set(ctx, b);
  }
  return b;
}

function env(g: GainNode, t: number, peak: number, attack: number, decay: number) {
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
}

function noiseBurst(ctx: AudioContext, out: AudioNode, o: { type: BiquadFilterType; from: number; to: number; q?: number; peak: number; attack: number; decay: number; delay?: number }) {
  const t = ctx.currentTime + (o.delay ?? 0);
  const src = ctx.createBufferSource();
  src.buffer = noise(ctx);
  src.loop = true;
  const f = ctx.createBiquadFilter();
  f.type = o.type;
  f.Q.value = o.q ?? 0.8;
  f.frequency.setValueAtTime(o.from, t);
  f.frequency.exponentialRampToValueAtTime(o.to, t + o.attack + o.decay);
  const g = ctx.createGain();
  env(g, t, o.peak, o.attack, o.decay);
  src.connect(f).connect(g).connect(out);
  src.start(t, Math.random());
  src.stop(t + o.attack + o.decay + 0.05);
}

function tone(ctx: AudioContext, out: AudioNode, o: { type: OscillatorType; from: number; to: number; peak: number; attack: number; decay: number; delay?: number }) {
  const t = ctx.currentTime + (o.delay ?? 0);
  const osc = ctx.createOscillator();
  osc.type = o.type;
  osc.frequency.setValueAtTime(o.from, t);
  osc.frequency.exponentialRampToValueAtTime(o.to, t + o.attack + o.decay);
  const g = ctx.createGain();
  env(g, t, o.peak, o.attack, o.decay);
  osc.connect(g).connect(out);
  osc.start(t);
  osc.stop(t + o.attack + o.decay + 0.05);
}

const loudCache = new WeakMap<BaseAudioContext, AudioNode>();
/** The spell bus: driven hot through a soft clipper and a limiter, so big blasts hit hard without crackle. */
function loud() {
  const s = audio.synth();
  if (!s) return null;
  let n = loudCache.get(s.ctx);
  if (!n) {
    const drive = s.ctx.createGain();
    drive.gain.value = 1.8;
    const clip = s.ctx.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < curve.length; i++) curve[i] = Math.tanh(((i / (curve.length - 1)) * 2 - 1) * 2.2);
    clip.curve = curve;
    clip.oversample = '2x';
    const lim = s.ctx.createDynamicsCompressor();
    lim.threshold.value = -6;
    lim.knee.value = 4;
    lim.ratio.value = 12;
    lim.attack.value = 0.002;
    lim.release.value = 0.25;
    drive.connect(clip).connect(lim).connect(s.out);
    loudCache.set(s.ctx, drive);
    n = drive;
  }
  return { ctx: s.ctx, out: n };
}

export const spellAudio = {
  /** An explosion: a crack, a roar of noise, a falling sub-bass thump and a long rolling rumble. */
  boom(power = 1, near = 1) {
    const s = loud();
    if (!s) return;
    const v = Math.max(0.12, near) * Math.min(1.6, 0.7 + power * 0.5);
    const tail = 1.4 + power * 1.2;
    noiseBurst(s.ctx, s.out, { type: 'highpass', from: 3000, to: 700, peak: 0.7 * v, attack: 0.002, decay: 0.16 });
    noiseBurst(s.ctx, s.out, { type: 'lowpass', from: 4000, to: 90, peak: 1.1 * v, attack: 0.006, decay: tail });
    noiseBurst(s.ctx, s.out, { type: 'lowpass', from: 400, to: 40, q: 2, peak: 0.9 * v, attack: 0.08, decay: tail * 1.6, delay: 0.05 });
    tone(s.ctx, s.out, { type: 'sine', from: 120, to: 26, peak: 1.3 * v, attack: 0.004, decay: 0.9 + power * 0.5 });
    tone(s.ctx, s.out, { type: 'triangle', from: 70, to: 22, peak: 0.6 * v, attack: 0.02, decay: 1.4 + power * 0.6, delay: 0.03 });
    // crackle of debris raining back down
    for (let i = 0; i < 4 + power * 4; i++)
      noiseBurst(s.ctx, s.out, { type: 'bandpass', from: 1800 + Math.random() * 2000, to: 600, q: 3, peak: 0.25 * v, attack: 0.002, decay: 0.05 + Math.random() * 0.08, delay: 0.25 + Math.random() * tail * 0.7 });
  },
  /** The biggest blast: two cracks a beat apart and a rumble that rolls on for seconds. */
  cataclysm(near = 1) {
    spellAudio.boom(2.2, near);
    setTimeout(() => spellAudio.boom(1.6, near * 0.9), 160);
    const s = loud();
    if (!s) return;
    noiseBurst(s.ctx, s.out, { type: 'lowpass', from: 220, to: 30, q: 1, peak: 1.0 * near, attack: 0.3, decay: 5, delay: 0.1 });
    tone(s.ctx, s.out, { type: 'sine', from: 48, to: 20, peak: 0.9 * near, attack: 0.2, decay: 4.5 });
  },
  /** Fire roaring up: a breathy whoomp and crackling. */
  roar(power = 1, near = 1) {
    const s = loud();
    if (!s) return;
    const v = Math.max(0.12, near) * Math.min(1.5, 0.6 + power * 0.5);
    noiseBurst(s.ctx, s.out, { type: 'lowpass', from: 300, to: 2400, q: 1, peak: 0.9 * v, attack: 0.12, decay: 1.6 + power });
    noiseBurst(s.ctx, s.out, { type: 'bandpass', from: 600, to: 200, q: 0.7, peak: 0.7 * v, attack: 0.05, decay: 2.5 + power });
    for (let i = 0; i < 10 + power * 6; i++)
      noiseBurst(s.ctx, s.out, { type: 'highpass', from: 3000 + Math.random() * 3000, to: 1500, peak: 0.2 * v, attack: 0.001, decay: 0.03 + Math.random() * 0.05, delay: Math.random() * (2 + power) });
  },
  /** A rising whine and drone as circles gather power. */
  gather(secs: number, near = 1) {
    const s = loud();
    if (!s) return;
    tone(s.ctx, s.out, { type: 'sawtooth', from: 60, to: 420, peak: 0.16 * near, attack: secs * 0.9, decay: 0.15 });
    tone(s.ctx, s.out, { type: 'sine', from: 220, to: 1800, peak: 0.12 * near, attack: secs * 0.95, decay: 0.1 });
    noiseBurst(s.ctx, s.out, { type: 'bandpass', from: 200, to: 4000, q: 2, peak: 0.45 * near, attack: secs, decay: 0.1 });
  },
  /** A lightning strike: a splitting crack, a tearing rip, then thunder rolling away for seconds. */
  thunder(near = 1, big = false) {
    const s = loud();
    if (!s) return;
    const v = Math.max(0.15, near) * (big ? 1.5 : 1.1);
    noiseBurst(s.ctx, s.out, { type: 'highpass', from: 6000, to: 1500, peak: 1.2 * v, attack: 0.001, decay: 0.09 });
    noiseBurst(s.ctx, s.out, { type: 'bandpass', from: 2600, to: 300, q: 0.9, peak: 0.9 * v, attack: 0.003, decay: 0.45 });
    tone(s.ctx, s.out, { type: 'sine', from: 90, to: 24, peak: 1.2 * v, attack: 0.004, decay: 0.8 });
    for (let i = 0; i < 4; i++)
      noiseBurst(s.ctx, s.out, { type: 'lowpass', from: 420 - i * 60, to: 45, q: 1.2, peak: (0.85 - i * 0.12) * v, attack: 0.08, decay: 1.2 + i * 0.6, delay: 0.12 + i * (0.25 + Math.random() * 0.3) });
  },
  /** A blade of air: a fast bright sweep. */
  whoosh(pitch = 1, near = 1) {
    const s = loud();
    if (!s) return;
    noiseBurst(s.ctx, s.out, { type: 'bandpass', from: 900 * pitch, to: 5200 * pitch, q: 2.5, peak: 0.45 * near, attack: 0.04, decay: 0.16 });
  },
  /** A clean cut: a thin ring and a hiss. */
  slice(near = 1) {
    const s = loud();
    if (!s) return;
    tone(s.ctx, s.out, { type: 'triangle', from: 3200, to: 2100, peak: 0.18 * near, attack: 0.002, decay: 0.35 });
    noiseBurst(s.ctx, s.out, { type: 'highpass', from: 6000, to: 3000, peak: 0.35 * near, attack: 0.002, decay: 0.09 });
  },
  /** Ice: a glassy crack and tinkling. */
  ice(big = false, near = 1) {
    const s = loud();
    if (!s) return;
    noiseBurst(s.ctx, s.out, { type: 'highpass', from: 5000, to: 2500, peak: 0.5 * near, attack: 0.002, decay: big ? 0.35 : 0.15 });
    for (let i = 0; i < (big ? 6 : 3); i++)
      tone(s.ctx, s.out, { type: 'sine', from: 2200 + Math.random() * 2800, to: 1800 + Math.random() * 2000, peak: 0.08 * near, attack: 0.002, decay: 0.2 + Math.random() * 0.3, delay: Math.random() * 0.15 });
    if (big) tone(s.ctx, s.out, { type: 'sine', from: 140, to: 50, peak: 0.5 * near, attack: 0.005, decay: 0.4 });
  },
  /** A throw leaving the hand. */
  toss(near = 1) {
    const s = loud();
    if (!s) return;
    noiseBurst(s.ctx, s.out, { type: 'bandpass', from: 500, to: 1600, q: 1.5, peak: 0.3 * near, attack: 0.05, decay: 0.2 });
  },
  /** A power-up: a rising roar with a crackle of energy on top. */
  surge(gold = true) {
    const s = loud();
    if (!s) return;
    noiseBurst(s.ctx, s.out, { type: 'bandpass', from: 200, to: 2400, q: 1.2, peak: 0.7, attack: 0.5, decay: 1.2 });
    tone(s.ctx, s.out, { type: 'sawtooth', from: gold ? 55 : 220, to: gold ? 220 : 660, peak: 0.12, attack: 0.6, decay: 0.9 });
    tone(s.ctx, s.out, { type: 'sine', from: 90, to: 40, peak: 0.8, attack: 0.01, decay: 1.2, delay: 0.55 });
    noiseBurst(s.ctx, s.out, { type: 'highpass', from: 3000, to: 1200, peak: 0.4, attack: 0.005, decay: 0.5, delay: 0.55 });
  },
  /** A loop of wind or a deep drone (tornado, black hole); `set(k)` 0..1 drives it, `stop()` ends it. */
  storm(kind: 'wind' | 'void') {
    const s = loud();
    if (!s) return { set() {}, stop() {} };
    const { ctx, out } = s;
    const g = ctx.createGain();
    g.gain.value = 0.0001;
    g.gain.exponentialRampToValueAtTime(kind === 'wind' ? 0.9 : 0.8, ctx.currentTime + 0.6);
    const src = ctx.createBufferSource();
    src.buffer = noise(ctx);
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = kind === 'wind' ? 'bandpass' : 'lowpass';
    f.Q.value = kind === 'wind' ? 1.4 : 0.8;
    f.frequency.value = kind === 'wind' ? 500 : 160;
    const o = ctx.createOscillator();
    o.type = kind === 'wind' ? 'triangle' : 'sawtooth';
    o.frequency.value = kind === 'wind' ? 55 : 38;
    const og = ctx.createGain();
    og.gain.value = kind === 'wind' ? 0.15 : 0.35;
    const lf = ctx.createBiquadFilter();
    lf.type = 'lowpass';
    lf.frequency.value = 220;
    src.connect(f).connect(g);
    o.connect(lf).connect(og).connect(g);
    g.connect(out);
    src.start();
    o.start();
    return {
      set(k: number) {
        const t = ctx.currentTime;
        const n = Number.isFinite(k) ? Math.max(0, Math.min(1, k)) : 0;
        f.frequency.setTargetAtTime(kind === 'wind' ? 300 + n * 900 + Math.random() * 200 : 90 + n * 200, t, 0.15);
        g.gain.setTargetAtTime(Math.max(0.05, n) * (kind === 'wind' ? 0.9 : 0.8), t, 0.2);
      },
      stop() {
        const t = ctx.currentTime;
        g.gain.cancelScheduledValues(t);
        g.gain.setTargetAtTime(0.0001, t, 0.3);
        src.stop(t + 1.5);
        o.stop(t + 1.5);
      },
    };
  },
  /** A held charge: a hum that climbs with `set(k)`, k 0..1; `stop()` ends it. */
  charge() {
    const s = audio.synth();
    if (!s) return { set() {}, stop() {} };
    const { ctx, out } = s;
    const g = ctx.createGain();
    g.gain.value = 0.0001;
    g.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + 0.2);
    const a = ctx.createOscillator();
    const b = ctx.createOscillator();
    a.type = 'sawtooth';
    b.type = 'sine';
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 600;
    const src = ctx.createBufferSource();
    src.buffer = noise(ctx);
    src.loop = true;
    const nf = ctx.createBiquadFilter();
    nf.type = 'bandpass';
    nf.Q.value = 3;
    const ng = ctx.createGain();
    ng.gain.value = 0.15;
    a.connect(f);
    b.connect(f);
    src.connect(nf).connect(ng).connect(f);
    f.connect(g).connect(out);
    a.start();
    b.start();
    src.start();
    const set = (raw: number) => {
      const k = Number.isFinite(raw) ? raw : 0;
      const t = ctx.currentTime;
      a.frequency.setTargetAtTime(70 + k * 160, t, 0.05);
      b.frequency.setTargetAtTime(140 + k * 420, t, 0.05);
      f.frequency.setTargetAtTime(500 + k * 3000, t, 0.05);
      nf.frequency.setTargetAtTime(400 + k * 2400, t, 0.05);
    };
    set(0);
    return {
      set,
      stop() {
        const t = ctx.currentTime;
        g.gain.cancelScheduledValues(t);
        g.gain.setTargetAtTime(0.0001, t, 0.04);
        for (const n of [a, b, src]) n.stop(t + 0.3);
      },
    };
  },
};
