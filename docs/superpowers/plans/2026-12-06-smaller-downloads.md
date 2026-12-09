# Smaller Downloads Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cut the first download from 168.5 MB toward 80 MB, with no visible loss, as step 1 of the phone plan.

**Architecture:**
- Ship assets at the size they are drawn at.
- Compress glTF geometry and animation with meshopt; all loaders decode it through one shared loader.
- Choose sky photo size per tier.
- Loading regions only when the player nears them is the next plan.

**Tech Stack:** three r187 (GLTFLoader, MeshoptDecoder, DRACOLoader), @gltf-transform/cli (MIT, run through npx), Poly Haven CC0 API, vitest.

**Spec:** docs/superpowers/specs/2026-12-06-phones-design.md

## Global Constraints

- Everything free. No paid tools or services.
- No visible loss: before/after screenshots at the same spot and settings must match.
- Measure the first-load total with scratchpad juice/net.mjs (dev server :5180, `?play=1&sky=day&q=high&spawn=-72,20`) before and after each task.
- Do not touch the 5173 server or the main checkout. Stage only this plan's paths. Commit as 0xDeon.
- character.ts belongs to owner-70: only the loader line changes there, and owner-70 is told.

## Review Focus

1. A compressed model that fails to load must not leave a hole or crash the load. Nothing may stop at the loading screen.
2. Animations after resampling must not pop or slide feet. Compare the walk, gallop and attack clips side by side.
3. The ground's biome layers at 1k must look the same as before, since they were already drawn at 1024.
4. Low and medium skies at 2k must still line up with the sun direction: the brightest-texel search works on the smaller file.
5. Production (Vercel) serves the same files. No dev-only paths.

---

### Task 1: One shared glTF loader that decodes meshopt and Draco

**Files:**
- Create: `src/engine/gltf.ts`, `src/engine/gltf.test.ts`
- Modify: the `new GLTFLoader()` sites in src/characters/character.ts:119, src/game/horseRig.ts:64, src/realism/cover.ts:70, src/realism/rocks.ts:12, src/realism/underwater.ts:605, src/realism/valley.ts:460, src/world/props.ts:12

**Interfaces:**
- Produces: `gltfLoader(): GLTFLoader`, one instance with `setMeshoptDecoder(MeshoptDecoder)` and `setDRACOLoader(draco)` (decoder path `/draco/`).

- [ ] Write the test: `gltfLoader()` returns the same instance twice; its `meshoptDecoder` and `dracoLoader` are set.
- [ ] Run `npx vitest run src/engine/gltf.test.ts`. Expected: FAIL, module not found.
- [ ] Implement it, and replace each loader site with `gltfLoader()`.
- [ ] Run tsc and the full suite. Expected: green. The game loads and looks the same (screenshot).
- [ ] Commit.

### Task 2: Compress models and animations

**Files:**
- Create: `tools/compress_models.mjs`
- Modify (rewritten assets): public/models/animals/*, public/models/anim/*.glb, public/realism/*/ model .gltf/.bin

**Interfaces:**
- Consumes: Task 1's loader.

- [ ] Write the script. For each listed asset, run `npx @gltf-transform/cli`:
  - `meshopt` for geometry
  - `resample` for animations
  - texture resize to at most 1024 (2048 for hero characters)
  - The script keeps the original next to it as `.orig` until the compare passes, then deletes it.
  - It prints a before/after size table.
- [ ] Run it. Expected: the size table, every asset smaller.
- [ ] Compare in horse.html, the valley and the preview page: gallop, walk, attack, animals. Expected: same look, no foot slide.
- [ ] Measure the first load. Expected: lower by the table's total for files loaded at start.
- [ ] Commit the script and the assets.

### Task 3: Biome ground scans at the size they are drawn

**Files:**
- Modify: tools/fetch_realism.mjs (the TEXTURES map: litter, mud, sand, snow, rock, trail and shore sets go to `'1k'`; `forrest_ground_01` and `aerial_grass_rock` stay `'2k'`)
- Rewritten assets: those 7 folders in public/realism

- [ ] Re-fetch only those sets at 1k.
- [ ] Before/after screenshots in the desert, snow, marsh shore and trail. Expected: same look, since they are drawn into 1024 layers either way.
- [ ] Measure. Expected: about 40 MB less.
- [ ] Commit.

### Task 4: Smaller skies where the sky is shown at half size

**Files:**
- Modify: tools/fetch_realism.mjs (also fetch each HDRI at `'2k'` as `<id>_2k.hdr`), src/realism/skycycle.ts (load `<sky>_2k` when `bgScale === 2`, then background at f=1 and lighting at f=2)
- Test: src/realism/daycycle.test.ts is unchanged; add a skycycle unit test only if the pick is factored out as `skyFile(name, bgScale)`.

- [ ] Write the test: `skyFile('x', 2) === 'x_2k'` and `skyFile('x', 1) === 'x'`. Run it. Expected: FAIL.
- [ ] Implement it, fetch the 2k files, run the test. Expected: PASS.
- [ ] Low-tier screenshots at day, golden and night. Expected: the sun or moon is in the same place and the shadows agree.
- [ ] Measure on `q=low`. Expected: about 15 MB less on low and medium.
- [ ] Commit.

### Task 5: Measure and report

- [ ] Measure the first load on high and on low. Report the before/after table, frame time, draw calls and triangles.
