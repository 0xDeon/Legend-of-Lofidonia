import * as THREE from 'three';
import { faceForward, gaitBlend, hipsYaw } from './motion';

const Y = new THREE.Vector3(0, 1, 0);
const yawQ = (deg: number) => new THREE.Quaternion().setFromAxisAngle(Y, THREE.MathUtils.degToRad(deg));

function pelvisClip(yaws: number[], name = 'c') {
  const times = yaws.map((_, i) => i * 0.1);
  const values = yaws.flatMap((d) => yawQ(d).toArray());
  return new THREE.AnimationClip(name, times[times.length - 1], [new THREE.QuaternionKeyframeTrack('pelvis.quaternion', times, values)]);
}

const ident = new THREE.Quaternion();

test('hipsYaw reads the facing of a pelvis rotation', () => {
  expect(hipsYaw(yawQ(60), ident, ident)).toBeCloseTo(60, 3);
  expect(hipsYaw(yawQ(-176), ident, ident)).toBeCloseTo(-176, 3);
});

test('faceForward turns a sideways or backwards clip to face forward, keeping its sway', () => {
  const out = faceForward(pelvisClip([170, 180, -170, 180]), ident, ident);
  const q = new THREE.Quaternion();
  const t = out.tracks[0] as THREE.QuaternionKeyframeTrack;
  const yaws = [0, 1, 2, 3].map((i) => hipsYaw(q.fromArray(t.values, i * 4), ident, ident));
  expect(Math.abs(yaws.reduce((a, b) => a + b, 0) / 4)).toBeLessThan(1);
  expect(yaws[0]).toBeCloseTo(-10, 1);
  expect(yaws[2]).toBeCloseTo(10, 1);
});

test('faceForward works when the pelvis parent is rotated', () => {
  const parent = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
  const rest = parent.clone().invert();
  const local = (d: number) => parent.clone().invert().multiply(yawQ(d)).multiply(parent).multiply(rest);
  const clip = new THREE.AnimationClip('c', 0.1, [new THREE.QuaternionKeyframeTrack('pelvis.quaternion', [0, 0.1], [...local(-50).toArray(), ...local(-50).toArray()])]);
  expect(hipsYaw(local(-50), parent, rest)).toBeCloseTo(-50, 3);
  const out = faceForward(clip, parent, rest);
  const q = new THREE.Quaternion().fromArray((out.tracks[0] as THREE.QuaternionKeyframeTrack).values, 0);
  expect(hipsYaw(q, parent, rest)).toBeCloseTo(0, 2);
});

test('faceForward leaves spinning clips and already-forward clips alone', () => {
  const spin = pelvisClip([0, 90, 180, -90, 0]);
  expect(faceForward(spin, ident, ident)).toBe(spin);
  const fwd = pelvisClip([3, -2, 4]);
  expect(faceForward(fwd, ident, ident)).toBe(fwd);
});

test('gait blend cross-fades neighbouring gaits smoothly and always sums to 1', () => {
  const refs = [0, 1.2, 4.5, 9];
  let prev = gaitBlend(0, refs);
  expect(prev).toEqual([1, 0, 0, 0]);
  for (let s = 0.05; s <= 11; s += 0.05) {
    const w = gaitBlend(s, refs);
    expect(w.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6);
    for (let i = 0; i < 4; i++) expect(Math.abs(w[i] - prev[i])).toBeLessThan(0.1);
    prev = w;
  }
  expect(gaitBlend(1.2, refs)[1]).toBeCloseTo(1, 6);
  expect(gaitBlend(4.5, refs)[2]).toBeCloseTo(1, 6);
  expect(gaitBlend(12, refs)[3]).toBeCloseTo(1, 6);
});
