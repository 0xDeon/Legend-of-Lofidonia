import { padKind, padLabel, readPad, stick } from './gamepad';
import { moveAmount, moveDirection } from './movement';

const idle = { forward: false, back: false, left: false, right: false, sprint: false, jump: false };

test('controller ids map to their family', () => {
  expect(padKind('Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)')).toBe('xbox');
  expect(padKind('DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)')).toBe('playstation');
  expect(padKind('Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)')).toBe('playstation');
  expect(padKind('054c-05c4-Wireless Controller')).toBe('playstation');
  expect(padKind('Some Generic Pad')).toBe('generic');
});

test('face buttons use each family\'s names', () => {
  expect(padLabel('xbox', 'south')).toBe('A');
  expect(padLabel('playstation', 'south')).toBe('✕');
  expect(padLabel('playstation', 'lt')).toBe('L2');
});

test('stick dead zone drops drift and still reaches full tilt', () => {
  expect(stick(0.1, -0.1)).toEqual({ x: 0, y: 0 });
  expect(stick(1, 0).x).toBeCloseTo(1);
  expect(stick(0.6, 0).x).toBeGreaterThan(0);
  expect(stick(0.6, 0).x).toBeLessThan(0.6);
});

test('readPad reads standard buttons, analog triggers and both sticks', () => {
  const buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0, touched: false }));
  buttons[0].pressed = true;
  buttons[7].value = 0.8;
  const f = readPad({ buttons, axes: [0, -1, 1, 0] });
  expect(f.held.has('south')).toBe(true);
  expect(f.held.has('rt')).toBe(true);
  expect(f.held.has('east')).toBe(false);
  expect(f.move.y).toBeCloseTo(-1);
  expect(f.look.x).toBeCloseTo(1);
});

test('half-tilted stick moves at half strength in the stick direction', () => {
  expect(moveAmount({ ...idle, moveY: 0.5 })).toBeCloseTo(0.5);
  expect(moveAmount({ ...idle, forward: true, moveY: 0.5 })).toBe(1);
  expect(moveDirection({ ...idle, moveY: 0.5 }, 0)).toEqual(moveDirection({ ...idle, forward: true }, 0));
});
