import type { ActorInput } from './actor';

type Input = Omit<ActorInput, 'moveX' | 'moveY'>;

const KEYS: Record<string, keyof Input> = {
  KeyW: 'forward',
  ArrowUp: 'forward',
  KeyS: 'back',
  ArrowDown: 'back',
  KeyA: 'left',
  ArrowLeft: 'left',
  KeyD: 'right',
  ArrowRight: 'right',
  ShiftLeft: 'sprint',
  ShiftRight: 'sprint',
  Space: 'jump',
  KeyC: 'crouch',
  ControlLeft: 'crouch',
};

export function createInput() {
  const state: Input = { forward: false, back: false, left: false, right: false, sprint: false, jump: false, crouch: false, dive: false };
  const set = (e: KeyboardEvent, v: boolean) => {
    const k = KEYS[e.code];
    if (!k) return;
    state[k] = v;
    if (k === 'crouch') state.dive = v;
    e.preventDefault();
  };
  const down = (e: KeyboardEvent) => set(e, true);
  const up = (e: KeyboardEvent) => set(e, false);
  const blur = () => (Object.keys(state) as (keyof Input)[]).forEach((k) => (state[k] = false));
  window.addEventListener('keydown', down);
  window.addEventListener('keyup', up);
  window.addEventListener('blur', blur);
  return {
    state,
    dispose() {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    },
  };
}
