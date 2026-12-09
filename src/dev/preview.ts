import * as THREE from 'three/webgpu';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { boneOf, createCharacter, type ClipKind } from '../characters/character';
import { createOutfitPanel } from './outfitPanel';
import { loadCatalog } from '../characters/outfits/kit';
import type { Species } from '../data/types';

// Dev-only: /preview.html?m=chars/frosty_yeti&clip=walk&h=1.9&yaw=0
const q = new URLSearchParams(location.search);
const clear = q.get('bg') === 'none';
const renderer = new THREE.WebGPURenderer({ antialias: true, alpha: clear });
await renderer.init();
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
if (!clear) scene.background = new THREE.Color('#2a3050');
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
const sun = new THREE.DirectionalLight('#ffffff', 2.2);
sun.position.set(2, 4, 3);
scene.add(sun, new THREE.HemisphereLight('#cfd8ff', '#40384a', 0.8));
const floor = new THREE.Mesh(new THREE.PlaneGeometry(20, 20), new THREE.MeshStandardMaterial({ color: '#5a6280' }));
floor.rotation.x = -Math.PI / 2;
if (!clear) scene.add(floor);
const grid = new THREE.GridHelper(20, 40, '#8890b0', '#6a7090');
grid.position.y = 0.002;
if (!clear) scene.add(grid);
const h = Number(q.get('h') ?? 1.8);
const camera = new THREE.PerspectiveCamera(35, innerWidth / innerHeight, 0.1, 100);
if (q.get('feet')) {
  camera.position.set(0, 0.06, h * 0.75);
  camera.lookAt(0, 0.1, 0);
} else if (q.get('cam')) {
  // ?cam=azimuth,elevation,distance,lookHeight (radians, metres): orbit the character
  const [az, el, d, ly] = q.get('cam')!.split(',').map(Number);
  camera.position.set(Math.sin(az) * Math.cos(el) * d, ly + Math.sin(el) * d, Math.cos(az) * Math.cos(el) * d);
  camera.lookAt(0, ly, 0);
} else {
  camera.position.set(0, h * 0.3, h * 2.6);
  camera.lookAt(0, h * 0.45, 0);
}
(window as unknown as { __cam: THREE.Camera }).__cam = camera;
const STY: Record<string, Record<string, string>> = { yeti_warrior: { idle: 'Mutant_Idle', walk: 'Mutant_Walk', run: 'Mutant_Run' }, frosty_yeti: { idle: 'Idle_Loop', walk: 'Mutant_Walk', run: 'Jog_Fwd_Loop' }, kelvin: { idle: 'Loco_IdleD', walk: 'Loco_WalkB', run: 'Sprint_Loop' }, paladin: { idle: 'Loco_IdleB', walk: 'Walk_Loop', run: 'Jog_Fwd_Loop' }, goblin: { idle: 'Idle_Talking_Loop', walk: 'Walk_Loop', run: 'Sprint_Loop' }, eve: { idle: 'Idle', walk: 'Walk', run: 'Run_Alt', jump: 'Jump', crawl: 'Sneak_Walk' } };
STY.eve_base = STY.eve;
const species = { id: 'x', model: q.get('m') ?? 'chars/frosty_yeti', height: h, sink: Number(q.get('sink') ?? 0), name: 'x', lore: '', theme: '#fff', stats: { hp: 1, atk: 1, def: 1, spd: 1 }, ability: { name: '', description: '' }, skins: [{ id: 'o', name: 'o', tint: '#ffffff', swatch: ['#ffffff', '#ffffff'] }], clips: { ...STY[(q.get('m') ?? '').replace('chars/', '')], ...(q.get('idle') ? { idle: q.get('idle')! } : {}), ...(q.get('run') ? { run: q.get('run')! } : {}) }, ...(q.get('kit') ? { outfit: `/models/outfits/${q.get('kit')}/outfit.json` } : {}) } as Species;
const c = await createCharacter(species, species.skins[0]);
c.root.rotation.y = Number(q.get('yaw') ?? 0);
scene.add(c.root);
// ?kit=eve&m=chars/eve_base: a hero built from an outfit kit, with the dev panel to swap pieces per slot;
// &kits=a,b adds the pieces of other kits made for the same base body
if (c.outfit) {
  (window as unknown as { __outfit: unknown }).__outfit = c.outfit;
  const more = q.get('kits')?.split(',').map((k) => `/models/outfits/${k}/outfit.json`) ?? [];
  if (more.length) c.outfit.addPieces((await loadCatalog(more)).values());
  if (q.get('panel') !== '0') createOutfitPanel(c.outfit);
}
if (q.get('bones')) {
  const sk = new THREE.SkeletonHelper(c.root);
  (sk.material as THREE.LineBasicMaterial).depthTest = false;
  sk.renderOrder = 9;
  scene.add(sk);
  c.root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { const mm = m.material as THREE.MeshStandardMaterial; mm.transparent = true; mm.opacity = 0.45; } });
}
const rest = q.get('rest') === '1';
if (!rest) c.play((q.get('clip') ?? 'idle') as ClipKind);
if (q.get('emote')) c.emote(q.get('emote')!);
if (q.get('weapon')) {
  const { WEAPON_INFO } = await import('../game/weapons');
  const { mounts } = await import('../game/weaponMounts');
  const w = q.get('weapon') as keyof typeof WEAPON_INFO;
  const where = q.get('where') === 'back' ? 'back' : 'held';
  c.setStance(WEAPON_INFO[w].stance);
  for (const part of WEAPON_INFO[w].parts) c.setGrip(part.hand, where === 'held');
  for (const part of WEAPON_INFO[w].parts) {
    const m = mounts(part.hand, part.headUp)[where];
    await c.mount(`/models/weapons/${part.model}.glb`, m.bone, part.length, m.dir, m.face, m.offset);
  }
  if (q.get('attack')) c.oneShot(WEAPON_INFO[w].attacks[Number(q.get('attack')) - 1]);
}
const clock = new THREE.Clock();
const t = Number(q.get('t') ?? 0);
if (t && !rest) c.update(t);
(window as unknown as { __c: unknown }).__c = c;
(window as unknown as { ready: boolean }).ready = true;
const feet = () => {
  c.root.updateMatrixWorld(true);
  const ys = ['foot_l', 'foot_r', 'ball_l', 'ball_r'].map((n) => boneOf(c.root, n)?.getWorldPosition(new THREE.Vector3()).y ?? 99);
  return Math.min(...ys);
};
(window as unknown as { footY: () => number }).footY = feet;
// ?aim=0..1: draw a bow along +z at that draw, with an arrow in flight in front
const aimDraw = q.get('aim');
const bowRig = aimDraw !== null ? (await import('../game/bow')).createBow(scene) : null;
const aimYaw = Number(q.get('yaw') ?? 0);
const aimDir = new THREE.Vector3(Math.sin(aimYaw), 0.05, Math.cos(aimYaw)).normalize();
renderer.setAnimationLoop(() => {
  if (bowRig) c.setAim({ dir: aimDir, draw: (window as unknown as { __draw?: number }).__draw ?? Number(aimDraw) });
  if (!t && !rest) c.update(clock.getDelta());
  if (bowRig) {
    const held = c.bowPose();
    if (held) bowRig.hold(held, true);
    bowRig.update(0, 0.0001, () => -10, () => false);
  }
  renderer.render(scene, camera);
});
// Dev probe: step the animation and report how far hands and feet travel (in metres, relative to the root).
(window as unknown as { probe: (secs: number) => unknown }).probe = (secs: number) => {
  const names = ['hand_l', 'hand_r', 'foot_l', 'foot_r', 'upperarm_l', 'lowerarm_l'];
  const v = new THREE.Vector3();
  const tracks: Record<string, THREE.Vector3[]> = {};
  for (let i = 0; i < 40; i++) c.update(0.05);
  for (let i = 0; i < 30; i++) {
    c.update(secs / 30);
    c.root.updateMatrixWorld(true);
    for (const n of names) {
      const o = c.root.getObjectByName(n);
      if (!o) continue;
      o.getWorldPosition(v);
      c.root.worldToLocal(v);
      (tracks[n] ??= []).push(v.clone());
    }
  }
  const out: Record<string, string> = {};
  for (const [n, ps] of Object.entries(tracks)) {
    const box = new THREE.Box3().setFromPoints(ps);
    const s = box.getSize(new THREE.Vector3());
    const mid = box.getCenter(new THREE.Vector3());
    out[n] = `range ${s.x.toFixed(2)},${s.y.toFixed(2)},${s.z.toFixed(2)} centre ${mid.x.toFixed(2)},${mid.y.toFixed(2)},${mid.z.toFixed(2)}`;
  }
  return out;
};
// Dev probe: foot contact. Per side, the lowest skinned vertex of the boot (heel half and toe half) above
// the floor, in metres, after stepping the animation `secs`.
(window as unknown as { contact: (secs?: number) => unknown }).contact = (secs = 0) => {
  if (secs) for (let i = 0; i < Math.ceil(secs / 0.05); i++) c.update(0.05);
  c.root.updateMatrixWorld(true);
  const v = new THREE.Vector3();
  const pts: Record<'l' | 'r', THREE.Vector3[]> = { l: [], r: [] };
  c.root.traverse((o) => {
    const m = o as THREE.SkinnedMesh;
    if (!m.isSkinnedMesh) return;
    const bones = m.skeleton.bones.map((b) => b.name);
    const si = m.geometry.getAttribute('skinIndex');
    const sw = m.geometry.getAttribute('skinWeight');
    for (let i = 0; i < si.count; i++) {
      let best = 0;
      let bi = -1;
      for (let k = 0; k < 4; k++) if (sw.getComponent(i, k) > best) (best = sw.getComponent(i, k)), (bi = si.getComponent(i, k));
      const n = bones[bi] ?? '';
      if (!/^(foot|ball)_[lr]$/.test(n)) continue;
      m.getVertexPosition(i, v).applyMatrix4(m.matrixWorld);
      pts[n.slice(-1) as 'l' | 'r'].push(c.root.worldToLocal(v.clone()));
    }
  });
  const out: Record<string, string> = {};
  for (const s of ['l', 'r'] as const) {
    const p = pts[s];
    if (!p.length) continue;
    const zs = p.map((q) => q.z);
    const mid = (Math.min(...zs) + Math.max(...zs)) / 2;
    const low = (a: THREE.Vector3[]) => Math.min(...a.map((q) => q.y)).toFixed(3);
    out[s] = `min ${low(p)} heel ${low(p.filter((q) => q.z < mid))} toe ${low(p.filter((q) => q.z >= mid))}`;
  }
  return out;
};
// Dev probe: drive the gait at a game speed (m/s, game walk 4.5 / run 9) and compare how fast the planted
// foot sweeps back under the body with that speed. ratio 1 = no foot sliding.
(window as unknown as { slip: (speed: number, walkRef?: number, runRef?: number) => unknown }).slip = (speed: number, walkRef = 4.5, runRef = 9) => {
  const foot = ['foot_l', 'foot_r'].map((n) => boneOf(c.root, n)!);
  const p = (o: THREE.Object3D) => c.root.worldToLocal(o.getWorldPosition(new THREE.Vector3()));
  for (let i = 0; i < 60; i++) {
    c.locomote(speed, walkRef, runRef);
    c.update(1 / 60);
  }
  let travel = 0;
  let time = 0;
  let prev = foot.map(p);
  for (let i = 0; i < 180; i++) {
    c.locomote(speed, walkRef, runRef);
    c.update(1 / 60);
    c.root.updateMatrixWorld(true);
    const cur = foot.map(p);
    const low = cur[0].y < cur[1].y ? 0 : 1;
    if (Math.abs(cur[0].y - cur[1].y) > 0.03) {
      travel += prev[low].z - cur[low].z;
      time += 1 / 60;
    }
    prev = cur;
  }
  const footSpeed = travel / Math.max(time, 1e-3);
  return { speed, footSpeed: footSpeed.toFixed(2), ratio: (footSpeed / speed).toFixed(2) };
};
// Dev probe: play a one-shot clip and report, over its length, the highest hands reach relative to the head
// (m, positive = above the head) and how much the pelvis rises/drops inside the clip.
(window as unknown as { reach: (clip: string) => unknown }).reach = (clip: string) => {
  const p = (n: string) => c.root.worldToLocal(c.root.getObjectByName(n)!.getWorldPosition(new THREE.Vector3()));
  const len = c.oneShot(clip, 1, true);
  let hand = -Infinity;
  let lo = Infinity;
  let hi = -Infinity;
  const steps = Math.ceil(len / 0.05);
  for (let i = 0; i < steps; i++) {
    c.update(0.05);
    c.root.updateMatrixWorld(true);
    const h = p('Head').y;
    hand = Math.max(hand, p('hand_l').y - h, p('hand_r').y - h);
    const y = p('pelvis').y;
    lo = Math.min(lo, y);
    hi = Math.max(hi, y);
  }
  return { clip, len: len.toFixed(2), handsOverHead: hand.toFixed(2), pelvisTravel: (hi - lo).toFixed(2) };
};
// Dev probe: posture through the playing clip. lean = forward tilt of pelvis->head (deg), hunch = extra
// forward bend of the upper spine over the lower (deg), swing = fore-aft hand travel (m).
(window as unknown as { posture: () => unknown }).posture = () => {
  const p = (n: string) => c.root.worldToLocal(c.root.getObjectByName(n)!.getWorldPosition(new THREE.Vector3()));
  const tilt = (a: THREE.Vector3, b: THREE.Vector3) => (Math.atan2(b.z - a.z, b.y - a.y) * 180) / Math.PI;
  let lean = 0;
  let hunch = 0;
  const hz: number[] = [];
  const n = 30;
  for (let i = 0; i < n; i++) {
    c.update(0.05);
    c.root.updateMatrixWorld(true);
    const pel = p('pelvis');
    const sp2 = p('spine_02');
    const head = p('Head');
    lean += tilt(pel, head) / n;
    hunch += (tilt(sp2, head) - tilt(pel, sp2)) / n;
    hz.push(p('hand_l').z);
  }
  return { lean: Math.round(lean), hunch: Math.round(hunch), swing: (Math.max(...hz) - Math.min(...hz)).toFixed(2) };
};
// Dev probe: which way the hips face (degrees, 0 = facing +Z like the rest pose) through a clip.
(window as unknown as { facing: () => unknown }).facing = () => {
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const yaws: number[] = [];
  const lifts: number[] = [];
  for (let i = 0; i < 40; i++) c.update(0.05);
  for (let i = 0; i < 24; i++) {
    c.update(0.05);
    c.root.updateMatrixWorld(true);
    c.root.getObjectByName('thigh_l')!.getWorldPosition(a);
    c.root.getObjectByName('thigh_r')!.getWorldPosition(b);
    // left thigh sits at +X when facing +Z
    yaws.push((Math.atan2(-(a.z - b.z), a.x - b.x) * 180) / Math.PI);
    c.root.getObjectByName('foot_l')!.getWorldPosition(a);
    c.root.getObjectByName('foot_r')!.getWorldPosition(b);
    lifts.push(Math.abs(a.y - b.y));
  }
  const avg = yaws.reduce((s, y) => s + y, 0) / yaws.length;
  return { yaw: Math.round(avg), spread: Math.round(Math.max(...yaws) - Math.min(...yaws)), footGap: Math.max(...lifts).toFixed(2) };
};
