# Lophidonia: Game Design

Entry for the Lofi Sui hackathon, game track. Browser game, Three.js.

## Intent
A cozy-but-tense lofi action-adventure. The player leads the last hope of the Lofi species, recruits companions from other species, and uncovers who killed the Lofi princess. The hackathon entry needs a playable, polished vertical slice, not a full game.

## Story (draft, open to polish)
- Lophidonia: Lofi creatures are the top species, living in harmony with others.
- A disguised entity kills the Lofi princess. Nobody knows if the killer is a Lofi or from another species. Kingdom falls into chaos, species turn on each other, Lofi face extinction.
- A mystic energy source is split into shards. One brave Lofi (the player) can claim it.
- Each companion recruited carries or unlocks a shard. Every companion is also a possible suspect.
- Finale: the killer is revealed, the team (led by the player) defeats them, balance is restored.

## Goals
- Playable vertical slice: character picker, one hub area, one explorable zone, combat, a couple of puzzles, one recruited companion, a boss stub.
- Cohesive lofi look: pastel palette, soft light, chill mood.
- Easy to add species and skins (data-driven).

## Non-goals
- Full campaign, multiplayer, imported 3D models, mobile controls.
- Sui integration in the first build.

## Anti-goals
- Generic hack-and-slash with no story pull.
- Visual noise that fights the lofi mood.

## Constraints
- Web, Three.js, runs from localhost via Vite.
- Hackathon timeline: scope stays small, ship incrementally.

## Approaches considered
- **A. Angled top-down camera, procedural low-poly characters (chosen).** Clear combat and puzzle readability, fast to add content, consistent look.
- B. Free-roam third-person camera: more immersive, but camera and targeting risk too high.
- C. Imported GLB models: prettier, but asset sourcing and rigging block iteration. Can be swapped in later.

## Revision (2026-11-20): real models
Procedural primitives did not read as the Lofi yeti or as real creatures. Switched to AI-generated (Meshy) rigged GLB models, one per species, rendered with toon shading and outlines. Skins are tints. Picker restyled after the Lofi arcade-console reference (pixel type, `[LOFI]`, `STAMINA:[99.9]`). Model pipeline in `docs/models.md`; missing models fall back to a placeholder.

## Decisions
- Vite + Three.js, plain JS or TypeScript (builder's call, TypeScript preferred).
- Characters built from primitives in code. A character is data: species, body shape, palette, accessory, stats, ability. Skins are palette and accessory variants.
- Camera: fixed angled follow-cam above and behind the player.
- Controls: WASD move, mouse/click or key attack, one ability key, one interact key.
- Game loop modules: input, camera, world, entities, combat, puzzles, dialogue, UI.
- Build order: (1) character picker, (2) movement and hub area, (3) combat, (4) puzzles and exploration zone, (5) companion recruitment and story beats, (6) boss stub, (7) Sui wallet/skin NFTs if time.

## Character picker (first milestone)
- Full-screen scene with a rotating 3D preview on a pedestal, soft lofi lighting.
- Select species (Lofi first, plus 2-3 others), then skin, then confirm.
- Shows name, short lore line, and stats/ability.
- Selection stored and passed into the game scene.
- Initial roster is placeholder content: names, stats and lore are my calls, easy to edit in one data file.

## Left to the builder
- Exact species list, stats, palettes, and lore text.
- Physics/collision approach (simple custom AABB/circle collision is enough).
- Audio (lofi loop) if time.
- Sui integration shape (skins as NFTs, wallet connect) once core game works.
