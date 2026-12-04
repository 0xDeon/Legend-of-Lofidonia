/**
 * Controllers through the browser Gamepad API. Xbox (One, Series), DualShock 4 and DualSense all
 * report the "standard" layout in Chrome, Edge and Firefox, so one mapping covers them; only the
 * button names shown to the player differ.
 */
export const BTN = {
  south: 0, // A / Cross
  east: 1, // B / Circle
  west: 2, // X / Square
  north: 3, // Y / Triangle
  lb: 4,
  rb: 5,
  lt: 6,
  rt: 7,
  select: 8, // View / Share / Create
  start: 9, // Menu / Options
  l3: 10,
  r3: 11,
  up: 12,
  down: 13,
  left: 14,
  right: 15,
} as const;
export type Button = keyof typeof BTN;
export type PadKind = 'xbox' | 'playstation' | 'generic';
export type Stick = { x: number; y: number };
export type PadFrame = { held: Set<Button>; move: Stick; look: Stick };

const NAMES = Object.keys(BTN) as Button[];
const DEAD = 0.18;
const TRIGGER = 0.35;

export function padKind(id: string): PadKind {
  const s = id.toLowerCase();
  if (/045e|xbox|xinput/.test(s)) return 'xbox';
  if (/054c|playstation|dualshock|dualsense|wireless controller/.test(s)) return 'playstation';
  return 'generic';
}

/** Radial dead zone, rescaled so output still runs 0..1 past the zone. */
export function stick(x: number, y: number): Stick {
  const m = Math.hypot(x, y);
  if (m < DEAD) return { x: 0, y: 0 };
  const k = Math.min(1, (m - DEAD) / (1 - DEAD)) / m;
  return { x: x * k, y: y * k };
}

export function readPad(gp: Pick<Gamepad, 'buttons' | 'axes'>): PadFrame {
  const held = new Set<Button>();
  for (const n of NAMES) {
    const b = gp.buttons[BTN[n]];
    if (b && (b.pressed || b.value > TRIGGER)) held.add(n);
  }
  const a = gp.axes;
  return { held, move: stick(a[0] ?? 0, a[1] ?? 0), look: stick(a[2] ?? 0, a[3] ?? 0) };
}

const LABELS: Record<PadKind, Partial<Record<Button, string>>> = {
  xbox: { south: 'A', east: 'B', west: 'X', north: 'Y', lb: 'LB', rb: 'RB', lt: 'LT', rt: 'RT', select: 'View', start: 'Menu', l3: 'LS', r3: 'RS' },
  playstation: { south: '✕', east: '○', west: '□', north: '△', lb: 'L1', rb: 'R1', lt: 'L2', rt: 'R2', select: 'Share', start: 'Options', l3: 'L3', r3: 'R3' },
  generic: { south: 'A', east: 'B', west: 'X', north: 'Y', lb: 'LB', rb: 'RB', lt: 'LT', rt: 'RT', select: 'Select', start: 'Start', l3: 'L3', r3: 'R3' },
};

export function padLabel(kind: PadKind, b: Button) {
  return LABELS[kind][b] ?? b.toUpperCase();
}

const EMPTY: PadFrame = { held: new Set(), move: { x: 0, y: 0 }, look: { x: 0, y: 0 } };
let frame = EMPTY;
let kind: PadKind | null = null;
let polling = false;
const pressListeners = new Set<(b: Button) => void>();
const kindListeners = new Set<(k: PadKind | null) => void>();

/** The pad touched most recently wins, so a second controller can take over. */
function active(): Gamepad | null {
  let best: Gamepad | null = null;
  for (const g of navigator.getGamepads?.() ?? []) if (g?.connected && (!best || g.timestamp > best.timestamp)) best = g;
  return best;
}

function poll() {
  const gp = active();
  const next = gp ? readPad(gp) : EMPTY;
  const k = gp ? padKind(gp.id) : null;
  if (k !== kind) {
    kind = k;
    kindListeners.forEach((f) => f(k));
  }
  const prev = frame;
  frame = next;
  for (const b of next.held) if (!prev.held.has(b)) pressListeners.forEach((f) => f(b));
  if (gp) requestAnimationFrame(poll);
  else polling = false;
}

function start() {
  if (polling) return;
  polling = true;
  requestAnimationFrame(poll);
}

if (typeof window !== 'undefined') {
  window.addEventListener('gamepadconnected', start);
  if (navigator.getGamepads?.().some((g) => g?.connected)) start();
}

export const gamepad = {
  get kind() {
    return kind;
  },
  get move() {
    return frame.move;
  },
  get look() {
    return frame.look;
  },
  held(b: Button) {
    return frame.held.has(b);
  },
  /** Called once per button as it goes down. Returns an unsubscribe. */
  onPress(f: (b: Button) => void) {
    pressListeners.add(f);
    return () => void pressListeners.delete(f);
  },
  /** Called when a controller connects, disconnects or another kind takes over. */
  onKind(f: (k: PadKind | null) => void) {
    kindListeners.add(f);
    return () => void kindListeners.delete(f);
  },
};
