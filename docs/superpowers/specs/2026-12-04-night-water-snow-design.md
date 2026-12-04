# Night sky, living water, deep snow — design

## Why
The user wants the world to react to the player the way the meadow already does (grass parts as
you walk through it), so the game reads as high budget rather than generic. Three gaps: night is
too dark and empty, water is a flat dark sheet, snow and water do not slow anyone down.

## Goals
1. Night is deep navy, never black. A visible moon with a soft halo; an occasional shooting star.
2. Marsh water reacts: rings spread from the player, the horse and companions as they wade;
   splashes when moving fast; gentle wind ripples; reflects the sky and moon, and (medium and up)
   nearby objects including the Yeti.
3. Deep snow and water slow people and the horse in proportion to depth. In snow they sink in and
   leave a trail; the horse labours (shorter, higher steps, head bob). In water they kick up spray.

## Non-goals
- No new lakes or rivers (the marsh is the water for now).
- No swimming changes; deep water still switches to swim as today.
- No weather (rain, snowfall).

## Anti-goals
- Load time must not regress meaningfully (it was just cut from 197 s to 63 s): new effects reuse
  shaders and add a handful of pipelines at most.
- Low quality must stay fast: no second scene render on low.

## Approaches considered (reflections)
- **Planar reflector** (three.js `reflector()` node) drawing a cut-down scene: true reflections of
  the Yeti and moon; costs a second render. Chosen for medium and up, only when the camera is near
  water, at reduced resolution and with grass, flowers and far trees hidden in that pass.
- Screen-space reflections: cheap but only reflect what is on screen and break at screen edges.
  Rejected: looks wrong exactly where the player looks down at the water.
- Sky/environment only: what low quality gets (sky and moon, no Yeti).

## Design
- **Night (`valley.ts` MOODS.night, `sky.ts`)**: raise background and ambient so the sky reads navy;
  tint grade toward blue at night. Moon: a camera-facing disc + halo sprite placed along the moon
  direction found in the HDR (the existing brightest-texel search). Shooting stars: one short
  streak every 20–60 s, additive, night only.
- **Water ripples**: a small ripple simulation (height field on a render target, ~256² over ~60 m,
  following the player) stepped each frame; wading actors inject impulses scaled by speed. The marsh
  water material reads it for normals, plus scrolling wind normals. Splash particles when wading
  speed is high.
- **Depth-aware movement (`actor.ts`)**: `stepActor` takes a `terrainAt(x,z)` giving snow depth and
  water depth (from `regions.ts` biome weights and `MARSH_WATER`); max speed scales down with depth
  (snow up to ~45 % slower, water up to ~55 % before swimming). Pure function, unit tested.
- **Snow trails**: a trail render target like the ripples (decaying), sampled by the alpine ground
  to press the snow down and darken it; feet and hooves stamp into it.
- **Horse labour (`horseRig.ts`)**: `drive(speed, drag)`; drag shortens stride, lifts knees, adds head
  bob and slows the gait cycle.

## Left to the builder
Exact constants, ripple resolution, which objects the reflection pass keeps, splash look.
File ownership: `valley.ts` is shared with another session — coordinate before editing it.
