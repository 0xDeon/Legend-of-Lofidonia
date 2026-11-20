# Character Picker Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Scaffold the Lophidonia web game and ship milestone 1: a 3D character picker (species + skin) that hands the selection to a stub game scene.

**Architecture:** Vite + TypeScript + Three.js. Characters are pure data (`src/data/roster.ts`) turned into `THREE.Group`s by one builder from primitives. Picker logic is a pure state module (unit tested); rendering and DOM overlay sit on top. A tiny scene manager swaps picker -> game stub.

**Tech Stack:** Vite 5, TypeScript 5, three 0.170, vitest 2.

**Spec:** `docs/superpowers/specs/2026-11-20-lophidonia-design.md`

## Global Constraints

- Runs in browser from `npm run dev` (localhost).
- Lofi look: pastel palette, soft lighting, background `#f3e9e2` (light dusk) to `#2b2540` gradient feel; no harsh pure-black or pure-white surfaces.
- Characters built from primitives only, no imported models.
- Roster is data-driven: adding a species or skin = editing `src/data/roster.ts` only.
- Controls in picker: Left/Right (or A/D) = species, Up/Down (or W/S) = skin, Enter = confirm; clickable buttons do the same.
- Commits: author `0xDeon`, no Co-Authored-By lines.

## Review Focus

1. Stale saved selection (species/skin id removed from roster) -> load falls back to first species/first skin, no crash.
2. `localStorage` unavailable or throwing (private mode) -> picker still works, save silently skipped.
3. Navigation wraps at both ends of species and skin lists.
4. Changing species resets skin index to 0 (no out-of-range skin).
5. Window resize -> renderer and camera aspect update, no stretching.

---

### Task 1: Project scaffold + roster data

**Files:**
- Create: `package.json`, `tsconfig.json`, `vite.config.ts`, `index.html`, `src/style.css`, `.gitignore`
- Create: `src/data/types.ts`, `src/data/roster.ts`
- Test: `src/data/roster.test.ts`

**Interfaces:**
- Produces (`src/data/types.ts`):
  ```ts
  export type Stats = { hp: number; atk: number; def: number; spd: number }; // each 1..10
  export type Accessory = 'none' | 'headphones' | 'scarf' | 'crown' | 'leaf' | 'horns';
  export type BodyShape = 'round' | 'tiny' | 'long' | 'tall';
  export type Palette = { body: string; belly: string; accent: string; eye: string }; // hex '#rrggbb'
  export type Skin = { id: string; name: string; palette: Palette; accessory: Accessory };
  export type Species = { id: string; name: string; lore: string; body: BodyShape; stats: Stats; ability: { name: string; description: string }; skins: Skin[] };
  export type Selection = { speciesId: string; skinId: string };
  ```
- Produces (`src/data/roster.ts`): `export const ROSTER: Species[]`
  - `lofi` (round): skins `classic` (headphones), `dusk` (scarf), `royal` (crown). Ability "Resonance Pulse". Lore references the last Lofi heir to the energy shards.
  - `mossling` (tiny): skins `fern` (leaf), `autumn` (leaf). Ability "Root Bind".
  - `embertail` (long): skins `cinder` (scarf), `ash` (none). Ability "Flare Dash".
  - `glimmerhorn` (tall): skins `moon` (horns), `dawn` (horns). Ability "Starlight Ward".
  - Exact names, lore lines, stats, colors: implementer's call, pastel palette.

- [ ] **Step 1:** `git init` in `C:\Users\owner\Projects\lophidonia`; create scaffold files. `package.json` scripts: `dev: vite`, `build: tsc --noEmit && vite build`, `test: vitest run`. Deps: `three`; devDeps: `vite`, `typescript`, `vitest`, `@types/three`. `tsconfig` strict. `npm install`.
- [ ] **Step 2: Write failing test** `roster.test.ts`:
  ```ts
  test('roster has lofi first', () => expect(ROSTER[0].id).toBe('lofi'));
  test('species ids unique', ...)            // Set size === length
  test('every species has >=1 skin, skin ids unique within species', ...)
  test('stats within 1..10', ...)
  test('palette colors are #rrggbb', ...)    // /^#[0-9a-f]{6}$/i
  ```
- [ ] **Step 3:** `npm test` -> FAIL (module missing).
- [ ] **Step 4:** Write `types.ts`, `roster.ts`.
- [ ] **Step 5:** `npm test` -> PASS. `npm run build` -> exit 0.
- [ ] **Step 6:** Commit `feat: scaffold project and character roster`.

### Task 2: Picker state + selection persistence

**Files:**
- Create: `src/picker/pickerState.ts`, `src/game/selection.ts`
- Test: `src/picker/pickerState.test.ts`, `src/game/selection.test.ts`

**Interfaces:**
- Consumes: `ROSTER`, `Species`, `Skin`, `Selection`.
- Produces (`pickerState.ts`):
  ```ts
  export type PickerState = { speciesIndex: number; skinIndex: number };
  export function initialState(roster: Species[], saved?: Selection | null): PickerState;
  export function nextSpecies(s: PickerState, roster: Species[], dir: 1 | -1): PickerState; // wraps, skinIndex -> 0
  export function nextSkin(s: PickerState, roster: Species[], dir: 1 | -1): PickerState;    // wraps within species
  export function current(s: PickerState, roster: Species[]): { species: Species; skin: Skin };
  export function toSelection(s: PickerState, roster: Species[]): Selection;
  ```
- Produces (`selection.ts`):
  ```ts
  export function saveSelection(sel: Selection, storage?: Storage): void;    // try/catch, silent fail
  export function loadSelection(storage?: Storage): Selection | null;        // null on missing/invalid JSON/throw
  ```
  Key: `'lophidonia.selection'`. `storage` defaults to `globalThis.localStorage` inside try.

- [ ] **Step 1: Write failing tests:**
  ```ts
  // pickerState
  test('initial with no saved -> 0,0')
  test('initial with saved valid -> matching indices')       // {speciesId:'embertail', skinId:'ash'} -> {2,1}
  test('initial with saved unknown species -> 0,0')
  test('initial with saved unknown skin -> species idx, skin 0')
  test('nextSpecies wraps both directions')                   // last +1 -> 0, 0 -1 -> last
  test('nextSpecies resets skinIndex to 0')
  test('nextSkin wraps within species')
  test('toSelection returns ids')
  // selection
  test('save then load roundtrips')        // fake Storage object
  test('load returns null on bad JSON')
  test('load returns null on missing fields')
  test('save/load do not throw when storage throws')
  ```
- [ ] **Step 2:** `npm test` -> FAIL.
- [ ] **Step 3:** Implement both modules.
- [ ] **Step 4:** `npm test` -> PASS.
- [ ] **Step 5:** Commit `feat: picker state and selection persistence`.

### Task 3: Character builder

**Files:**
- Create: `src/characters/buildCharacter.ts`
- Test: `src/characters/buildCharacter.test.ts`

**Interfaces:**
- Consumes: `Species`, `Skin`.
- Produces:
  ```ts
  export function buildCharacter(species: Species, skin: Skin): THREE.Group;
  // group.name === `${species.id}:${skin.id}`
  // child named 'body' (main mesh), child named 'accessory' when skin.accessory !== 'none'
  // group.userData.bobPhase: number  (idle bob offset)
  export function animateIdle(group: THREE.Group, t: number): void; // gentle bob + sway, mutates position.y / rotation.z
  export function disposeCharacter(group: THREE.Group): void;     // dispose geometries + materials
  ```
- Shape per `BodyShape`: round = big sphere body + belly + small ears; tiny = small sphere + leaf sprout; long = stretched capsule + tail cone; tall = tall capsule + long legs. All get two eyes (`palette.eye`) with tiny white highlight. Materials: `MeshToonMaterial` or `MeshStandardMaterial` roughness ~0.8 for soft look. Height normalized to ~1.2 units, feet at y=0.

- [ ] **Step 1: Write failing tests** (three runs in node, no renderer needed):
  ```ts
  test('builds every roster species/skin without throwing, name matches')
  test('has body child; accessory child iff accessory !== none')
  test('bounding box min.y ~ 0 (±0.05) and height between 0.8 and 1.8')
  test('animateIdle changes position.y over time')
  ```
- [ ] **Step 2:** `npm test` -> FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `npm test` -> PASS.
- [ ] **Step 5:** Commit `feat: procedural character builder`.

### Task 4: Picker scene, UI overlay, game stub, wiring

**Files:**
- Create: `src/engine/renderer.ts`, `src/engine/sceneManager.ts`, `src/picker/PickerScene.ts`, `src/picker/pickerUI.ts`, `src/game/GameScene.ts`, `src/main.ts`
- Modify: `index.html`, `src/style.css`

**Interfaces:**
- Consumes: Task 2 + Task 3 exports, `ROSTER`.
- Produces:
  ```ts
  // engine/sceneManager.ts
  export interface GameView { scene: THREE.Scene; camera: THREE.PerspectiveCamera; update(dt: number, t: number): void; dispose(): void; }
  export function createApp(container: HTMLElement): { setView(v: GameView): void };
  // owns WebGLRenderer, rAF loop, resize handler (updates size + camera.aspect of active view)
  // shows a plain message in container if WebGL init throws
  // picker/PickerScene.ts
  export function createPickerView(onConfirm: (sel: Selection) => void): GameView;
  // game/GameScene.ts
  export function createGameView(sel: Selection): GameView;
  ```
- PickerScene: pastel gradient background, hemisphere + soft directional light with shadows, round pedestal, slow turntable rotation of the current character, swap character on state change (dispose old). Light floating particles (small points drifting) for lofi mood.
- pickerUI: DOM overlay in `#ui` — title "Lophidonia", species name, lore line, 4 stat bars, ability name + description, skin name with `< >` buttons, species `< >` buttons, "Begin Journey" button. Keyboard per Global Constraints. Removed on dispose.
- GameScene stub: flat grass-toned ground, chosen character standing, angled top-down camera (pos ~ (0, 8, 8) looking at origin), text "Journey begins..." overlay. Placeholder for milestone 2.
- main.ts: `createApp`, start picker with `initialState(ROSTER, loadSelection())`; on confirm `saveSelection` then `setView(createGameView(sel))`.

- [ ] **Step 1:** Implement files above.
- [ ] **Step 2:** `npm test` -> all PASS; `npm run build` -> exit 0.
- [ ] **Step 3:** `npm run dev`, open localhost, verify: character renders and rotates; arrows/WASD and buttons change species and skin; info panel updates; Enter/"Begin Journey" switches to game stub with same character; reload restores last pick; resize keeps proportions; no console errors.
- [ ] **Step 4:** Commit `feat: 3D character picker and game stub`.
