import * as THREE from "three/webgpu";
import {
  emoteClip,
  findClip,
  fitToHeight,
  formatStat,
  modelUrl,
  retargetClip,
} from "./character";
import { COMPANIONS, HEROES } from "../data/roster";

test("modelUrl uses the model override, else the id", () => {
  expect(modelUrl({ ...HEROES[1], model: "lofi" })).toBe("/models/lofi.glb");
  expect(modelUrl(HEROES[0])).toBe("/models/chars/lofi_yeti.glb");
  expect(modelUrl({ ...COMPANIONS[2], model: undefined })).toBe(
    "/models/mossling.glb",
  );
  expect(modelUrl(COMPANIONS[0])).toBe("/models/chars/ubc_female_base.glb");
});

test("findClip matches common clip names case-insensitively", () => {
  const robot = [
    "Dance",
    "Death",
    "Idle",
    "Jump",
    "Punch",
    "Running",
    "Walking",
    "Wave",
  ];
  expect(findClip(robot, "idle")).toBe("Idle");
  expect(findClip(robot, "walk")).toBe("Walking");
  expect(findClip(robot, "run")).toBe("Running");
  expect(findClip(robot, "attack")).toBe("Punch");
  const meshy = [
    "Armature|Idle_02",
    "Armature|Walking",
    "Armature|Sword_Slash",
  ];
  expect(findClip(meshy, "idle")).toBe("Armature|Idle_02");
  expect(findClip(meshy, "attack")).toBe("Armature|Sword_Slash");
});

test("findClip returns null when nothing matches", () => {
  expect(findClip(["Dance"], "run")).toBeNull();
  expect(findClip([], "idle")).toBeNull();
});

test("fitToHeight scales to target height with feet on y=0 and centered", () => {
  const box = new THREE.Box3(
    new THREE.Vector3(1, -2, 3),
    new THREE.Vector3(3, 2, 5),
  );
  const { scale, offset } = fitToHeight(box, 2);
  expect(scale).toBeCloseTo(0.5);
  expect(offset.x).toBeCloseTo(-1);
  expect(offset.y).toBeCloseTo(1);
  expect(offset.z).toBeCloseTo(-2);
});

test("fitToHeight survives an empty or flat box", () => {
  expect(fitToHeight(new THREE.Box3(), 2).scale).toBe(1);
  const flat = new THREE.Box3(
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(1, 0, 1),
  );
  expect(fitToHeight(flat, 2).scale).toBe(1);
});

test("formatStat maps 1..10 to arcade 0..99.9", () => {
  expect(formatStat(10)).toBe("99.9");
  expect(formatStat(7)).toBe("69.9");
  expect(formatStat(1)).toBe("09.9");
});

test("emoteClip prefers the exact emote clip, then a loose match, else null", () => {
  const hero = ["Idle", "Walk", "Emote_Flex", "Emote_Wave"];
  expect(emoteClip(hero, "Flex")).toBe("Emote_Flex");
  expect(emoteClip(["Idle", "Wave", "Dance"], "Wave")).toBe("Wave");
  expect(emoteClip(["Idle", "Walk"], "Dab")).toBeNull();
});

test("findClip picks the right Universal Animation Library clips", () => {
  const ual = [
    "Crouch_Fwd_Loop",
    "Crouch_Idle_Loop",
    "Dance_Loop",
    "Idle_Loop",
    "Idle_Talking_Loop",
    "Jog_Fwd_Loop",
    "Jump_Loop",
    "Pistol_Idle_Loop",
    "Punch_Cross",
    "Punch_Jab",
    "Roll",
    "Sprint_Loop",
    "Swim_Fwd_Loop",
    "Swim_Idle_Loop",
    "Walk_Formal_Loop",
    "Walk_Loop",
  ];
  expect(findClip(ual, "idle")).toBe("Idle_Loop");
  expect(findClip(ual, "walk")).toBe("Walk_Loop");
  expect(findClip(ual, "run")).toBe("Sprint_Loop");
  expect(findClip(ual, "attack")).toBe("Punch_Cross");
  expect(findClip(ual, "swim")).toBe("Swim_Fwd_Loop");
  expect(findClip(ual, "swimIdle")).toBe("Swim_Idle_Loop");
  expect(findClip(ual, "crouch")).toBe("Crouch_Idle_Loop");
  expect(findClip(ual, "crawl")).toBe("Crouch_Fwd_Loop");
  expect(findClip(ual, "roll")).toBe("Roll");
  expect(findClip(ual, "jump")).toBe("Jump_Loop");
  expect(findClip(ual, "punch")).toBe("Punch_Jab");
});

test("retargetClip keeps rotations, drops limb positions, scales the pelvis", () => {
  const clip = new THREE.AnimationClip("Walk_Loop", 1, [
    new THREE.QuaternionKeyframeTrack(
      "thigh_l.quaternion",
      [0, 1],
      [0, 0, 0, 1, 0, 0, 0, 1],
    ),
    new THREE.VectorKeyframeTrack(
      "thigh_l.position",
      [0, 1],
      [1, 2, 3, 1, 2, 3],
    ),
    new THREE.VectorKeyframeTrack(
      "pelvis.position",
      [0, 1],
      [0, 1, 0, 0, 2, 0],
    ),
    new THREE.VectorKeyframeTrack("pelvis.scale", [0, 1], [1, 1, 1, 1, 1, 1]),
  ]);
  const out = retargetClip(clip, 0.5);
  expect(out.tracks.map((t) => t.name)).toEqual([
    "thigh_l.quaternion",
    "pelvis.position",
  ]);
  expect(Array.from(out.tracks[1].values)).toEqual([0, 0.5, 0, 0, 1, 0]);
  expect(Array.from(clip.tracks[2].values)).toEqual([0, 1, 0, 0, 2, 0]);
});

test("findClip honours per-species clip overrides when the clip exists", () => {
  const names = [
    "Idle_Loop",
    "Walk_Loop",
    "Sprint_Loop",
    "Mutant_Walk",
    "Mutant_Run",
  ];
  expect(findClip(names, "walk", { walk: "Mutant_Walk" })).toBe("Mutant_Walk");
  expect(findClip(names, "run", { run: "Mutant_Run" })).toBe("Mutant_Run");
  expect(findClip(names, "idle", { idle: "Mutant_Idle" })).toBe("Idle_Loop");
});
