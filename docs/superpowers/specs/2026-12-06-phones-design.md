# Phones and weak PCs: design

## Why

The owner wants Lophidonia reachable by as many people as possible, phones included, without it looking poor. Strong phones (the class that runs Call of Duty Mobile) should look close to the PC game. Every graphics feature from now on also has to run well on weak PCs.

## Goals

- Play in a phone browser on mid-range and flagship phones from 2021 on (6 GB+ memory): Android Chrome and iPhone Safari.
- First download small enough for mobile data. Today it is 168.5 MB measured in dev (423 MB in public/).
- Weak PCs gain from every saving too.

## Non-goals

- Cheap or old phones (under 4 GB memory, pre-2020 graphics chips).
- A separate phone build or app store release.
- Cloud streaming (it costs money, so it is ruled out).

## Anti-goals

- Phones that look blurry or cheap. Resolution only drops on phones, with a high floor, and effects are cut before resolution.
- Lower resolution on desktop. The owner's rule: never drop desktop resolution to save frame rate.

## Approaches

1. **One game with a Phone setting (chosen).** The same build auto-picks a phone preset, and every saving also helps weak PCs.
2. A separate lite build. Rejected: twice the upkeep, and the two would drift apart.
3. Cloud streaming. Rejected: it costs money.

## The work, in order

1. **Smaller downloads.**
   - Biome ground scans fetched at the size they are drawn at (1k, not 2k).
   - glTF models and animations compressed (meshopt geometry, resampled animation, smaller textures).
   - Smaller sky photos on the tiers that show a half-size sky.
   - Load each region's assets when the player nears it.
   - Target: first load under 80 MB.
2. **Faster loading.** Fewer, cheaper shader builds, using owner-70's measurements. The grass and ground builds are the worst.
3. **Phone preset.**
   - Picked automatically from touch, memory and graphics chip.
   - Steps down automatically when the frame rate drops.
   - Cuts in order: mirror, beams, shadow detail, grass density, then resolution.
   - Resolution floor about 0.8 on strong phones and 0.67 at worst, with a sharpening pass.
4. **Touch controls.**
   - Left thumbstick to move, right-side drag for the camera.
   - Buttons: attack, jump, ride, weapon swap, emotes.
5. **Testing.** Android Chrome and iPhone Safari (WebGPU), plus the WebGL2 fallback. The owner tries it on a real phone.

## Desktop low tier

The PC low preset currently renders at 0.75 resolution, against the owner's rule. My proposal: full resolution on PCs, with the speed made up by cutting effects. Pending the owner's answer.

## Constraints

- Everything free: three.js loaders, gltf-transform (MIT), sharp (Apache-2.0), Poly Haven CC0 assets.
- Measure on low and high every time, and report frame time, draw calls and triangles.

## Left to the builder

The exact compression settings per asset, as long as the result looks the same side by side.
