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

export const spellAudio = {
  /** An explosion: a crack, a roar of noise and a falling sub-bass thump. */
  boom(power = 1, near = 1) {
    const s = audio.synth();
    if (!s) return;
    const v = near * Math.min(1.4, 0.6 + power * 0.5);
    noiseBurst(s.ctx, s.out, { type: 'highpass', from: 2400, to: 800, peak: 0.5 * v, attack: 0.003, decay: 0.12 });
    noiseBurst(s.ctx, s.out, { type: 'lowpass', from: 3000, to: 120, peak: 0.9 * v, attack: 0.01, decay: 1.1 + power * 0.6 });
    tone(s.ctx, s.out, { type: 'sine', from: 110, to: 32, peak: 1.0 * v, attack: 0.008, decay: 0.7 + power * 0.3 });
  },
  /** A blade of air: a fast bright sweep. */
  whoosh(pitch = 1, near = 1) {
    const s = audio.synth();
    if (!s) return;
    noiseBurst(s.ctx, s.out, { type: 'bandpass', from: 900 * pitch, to: 5200 * pitch, q: 2.5, peak: 0.45 * near, attack: 0.04, decay: 0.16 });
  },
  /** A clean cut: a thin ring and a hiss. */
  slice(near = 1) {
    const s = audio.synth();
    if (!s) return;
    tone(s.ctx, s.out, { type: 'triangle', from: 3200, to: 2100, peak: 0.18 * near, attack: 0.002, decay: 0.35 });
    noiseBurst(s.ctx, s.out, { type: 'highpass', from: 6000, to: 3000, peak: 0.35 * near, attack: 0.002, decay: 0.09 });
  },
  /** Ice: a glassy crack and tinkling. */
  ice(big = false, near = 1) {
    const s = audio.synth();
    if (!s) return;
    noiseBurst(s.ctx, s.out, { type: 'highpass', from: 5000, to: 2500, peak: 0.5 * near, attack: 0.002, decay: big ? 0.35 : 0.15 });
    for (let i = 0; i < (big ? 6 : 3); i++)
      tone(s.ctx, s.out, { type: 'sine', from: 2200 + Math.random() * 2800, to: 1800 + Math.random() * 2000, peak: 0.08 * near, attack: 0.002, decay: 0.2 + Math.random() * 0.3, delay: Math.random() * 0.15 });
    if (big) tone(s.ctx, s.out, { type: 'sine', from: 140, to: 50, peak: 0.5 * near, attack: 0.005, decay: 0.4 });
  },
  /** A throw leaving the hand. */
  toss(near = 1) {
    const s = audio.synth();
    if (!s) return;
    noiseBurst(s.ctx, s.out, { type: 'bandpass', from: 500, to: 1600, q: 1.5, peak: 0.3 * near, attack: 0.05, decay: 0.2 });
  },
  /** A power-up: a rising roar with a crackle of energy on top. */
  surge(gold = true) {
    const s = audio.synth();
    if (!s) return;
    noiseBurst(s.ctx, s.out, { type: 'bandpass', from: 200, to: 2400, q: 1.2, peak: 0.7, attack: 0.5, decay: 1.2 });
    tone(s.ctx, s.out, { type: 'sawtooth', from: gold ? 55 : 220, to: gold ? 220 : 660, peak: 0.12, attack: 0.6, decay: 0.9 });
    tone(s.ctx, s.out, { type: 'sine', from: 90, to: 40, peak: 0.8, attack: 0.01, decay: 1.2, delay: 0.55 });
    noiseBurst(s.ctx, s.out, { type: 'highpass', from: 3000, to: 1200, peak: 0.4, attack: 0.005, decay: 0.5, delay: 0.55 });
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
    const set = (k: number) => {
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
