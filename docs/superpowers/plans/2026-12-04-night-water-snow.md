# Night sky, living water, deep snow — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Navy night with moon and shooting stars; marsh water that ripples and splashes around
wading actors and reflects; snow and water that slow people and the horse by depth, with trails.

**Architecture:** Pure gameplay maths (depth lookup, drag) in `src/game/terrainDrag.ts`, unit
tested and fed into `stepActor`. GPU effects are self-contained modules in `src/realism/`
(`nightSky.ts`, `ripples.ts`, `trails.ts`) that `valley.ts` creates and updates; each owns one
render target or one mesh and exposes a uniform/texture the materials read.

**Tech Stack:** TypeScript, three.js r187 WebGPU + TSL, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-04-night-water-snow-design.md`

## Global Constraints

- Load time at q=ultra must stay within +10 s of 63 s (measure with `scratchpad/juice/prof.mjs`).
- New materials share code across instances: per-instance values are `uniform()`s, never JS
  literals baked into node graphs (the cause of the 197 s load).
- No second scene render on `low` quality; reflections only on `medium` and up.
- `valley.ts` and `sceneManager.ts` are shared with another session: message it before editing.
- Keep each file's line endings (CRLF: `valley.ts`, `GameScene.ts`, `sceneManager.ts`).
- Commit as 0xDeon, no co-author lines; do not push.

## Review Focus

- Player standing exactly at the waterline (depth 0) or on a marsh island: no slowdown, no jitter.
- Riding into deep marsh water (> swim depth): horse is slowed, never switches to swim, never stuck.
- Night on `low` quality (no post pass): still navy, not black — set by scene light, not by grade.
- Ripple field when the player teleports or respawns far away: field recentres, no smear streaks.
- Snow trail texture with no actors in snow: decays to flat, no growing artefacts over time.

---

### Task 1: Depth-aware drag (gameplay)

**Files:**
- Create: `src/game/terrainDrag.ts`, `src/game/terrainDrag.test.ts`
- Modify: `src/game/actor.ts` (`stepActor` gains optional `drag?: (x: number, z: number) => number`)
- Modify: `src/game/GameScene.ts` (pass drag for player and companions)

**Interfaces:**
- Produces: `snowDepth(x, z): number` (m, 0..0.6, from `biomeAt(x,z).alpine` × height above 30 m
  ramp); `waterDepth(x, z, ground: number): number` (m, `max(0, MARSH_WATER - ground)` × marsh
  weight > 0.25, else 0); `dragFactor(snow: number, water: number): number` — speed multiplier
  `1 - min(0.45, snow * 0.9) - min(0.55, water * 0.6)`, clamped to ≥ 0.35.
- `stepActor(..., ride?, drag?)`: horizontal max speed and acceleration × `drag(x, z)`.

- [ ] Step 1: tests — `dragFactor(0,0) === 1`; `dragFactor(0.5,0) ≈ 0.55`; `dragFactor(0,0.9) ≈ 0.46`;
  `dragFactor(1,2) === 0.35`; `waterDepth` is 0 outside the marsh and when ground ≥ MARSH_WATER;
  `stepActor` with drag 0.5 reaches ≤ 0.5 × the speed it reaches with no drag after 2 s of input
  (both on foot and with `HORSE_GAIT`); ride + drag in water never sets `mode: 'swim'`.
- [ ] Step 2: run `npx vitest run src/game/terrainDrag.test.ts src/game/actor.test.ts` → FAIL.
- [ ] Step 3: implement; wire `drag` in GameScene for the player (`stepActor` call ~L776) and
  companions (follow speed × drag).
- [ ] Step 4: tests pass; `npx tsc --noEmit -p .` clean.
- [ ] Step 5: commit `feat(movement): snow and marsh water slow walkers and riders by depth`.

### Task 2: Horse labour

**Files:** Modify `src/game/horseRig.ts`, `src/game/horseRig.test.ts`, `GameScene.ts` (pass drag).

**Interfaces:** `HorseRig.drive(speed: number, drag = 1)`. With drag < 1: stride length × drag,
leg lift × (1 + (1 − drag) × 1.5), gait cycle rate × (0.6 + 0.4 × drag), head bob amplitude
× (1 + (1 − drag) × 2).

- [ ] Step 1: test — `legPose` lift at drag 0.5 > lift at drag 1 for the same phase (export a pure
  `labour(drag)` returning `{ stride, lift, rate, bob }` and test its values at 1 and 0.5).
- [ ] Step 2: FAIL → Step 3 implement → Step 4 PASS + tsc.
- [ ] Step 5: commit `feat(horse): the horse labours through snow and water`.

### Task 3: Navy night, moon, shooting stars

**Files:** Create `src/realism/nightSky.ts`; modify `src/realism/valley.ts` (MOODS.night values,
create/update nightSky when `mood === 'night'`).

**Interfaces:** `createNightSky(scene, moonDir: THREE.Vector3): { update(dt: number, cam: THREE.Camera): void; dispose(): void }`.
Moon: disc (angular size ~0.6°) + additive halo sprite at 900 m along `moonDir`, follows camera
position. Shooting star: additive streak, 0.6–1.0 s long, every 20–60 s random, upper sky only.
Night values: `bg` raised until sky mean reads navy (target sky colour ≈ #0c1a33 on screen),
`env` so unlit ground reads ≈ #0d1626, `fill` 0.08.

- [ ] Step 1: screenshot `?sky=night` at q=low and q=ultra before (scratchpad/juice/real.mjs).
- [ ] Step 2: implement; tune night values.
- [ ] Step 3: screenshots after: sky navy not black on both; moon visible when facing it
  (`?yaw=` toward moonDir); force a star with `window.__star()` dev hook and shoot it.
- [ ] Step 4: load-time check with prof.mjs (≤ 73 s at q=ultra).
- [ ] Step 5: commit `feat(night): navy night sky, moon and shooting stars`.

### Task 4: Water ripples and splashes

**Files:** Create `src/realism/ripples.ts`; modify `valley.ts` (water material, update loop),
`GameScene.ts` (report wading actors).

**Interfaces:** `createRipples(renderer, size = 256, extent = 64): { texture: THREE.Texture; centre: UniformNode<vec2>; addDrop(x: number, z: number, strength: number): void; update(dt: number, follow: THREE.Vector3): void }`.
Height-field wave sim ping-ponged between two float render targets via a fullscreen TSL pass;
damping 0.985 per step; recentre (shift field) when follow moves > 8 m, clear when > extent.
`valley` exposes `wade(x: number, z: number, speed: number)`; GameScene calls it each frame for
player, horse and companions whose `waterDepth > 0.05`; strength ∝ speed, splash particles
(reuse wildlife particle style) when speed > 4.
Water material normal = ripple gradient + two scrolling wind-noise normals; roughness 0.04.

- [ ] Step 1: implement sim; dev page check: drop at centre makes a ring that spreads and fades.
- [ ] Step 2: wire to water + GameScene; screenshot player wading at marsh (`?at=-230,0` dev spawn
  if absent add it) at q=medium: rings visible behind the player.
- [ ] Step 3: teleport test: respawn far away and back — no streaks.
- [ ] Step 4: load check; commit `feat(water): ripples and splashes where people wade`.

### Task 5: Reflections (medium and up)

**Files:** Modify `valley.ts` water material.

**Interfaces:** three.js TSL `reflector({ resolutionScale: 0.5 })` added to water when
`quality().post` is true; reflection target updated only when camera within 120 m of the marsh;
layers: reflection camera sees characters, trees (LOD far), sky, moon — not grass, flowers, cover.
Low: env-map (sky + moon) reflection only. Ripple normal distorts reflection UV.

- [ ] Step 1: implement; screenshot at the marsh edge, night: moon and Yeti visible in water.
- [ ] Step 2: fps check: frame time with/without near marsh at q=high (`window.__fps` if present).
- [ ] Step 3: commit `feat(water): reflections of the moon, sky and people`.

### Task 6: Snow trails

**Files:** Create `src/realism/trails.ts`; modify `valley.ts`/`ground.ts` snow shading.

**Interfaces:** `createTrails(renderer, size = 512, extent = 96): { texture; centre; stamp(x, z, r: number): void; update(dt, follow) }`
— decaying (×0.997/frame) footprint field following the player. Ground snow shading: where trail
> 0, push normal down along the trail edge, darken albedo 15 %, reduce snow sparkle.
GameScene stamps feet (r 0.25) for walkers and hooves (r 0.35) for the horse when `snowDepth > 0.05`.

- [ ] Step 1: implement; screenshot walking a loop in Frostpeak: trail visible, fades over ~60 s.
- [ ] Step 2: load check; commit `feat(snow): footprints and hoof trails in deep snow`.
