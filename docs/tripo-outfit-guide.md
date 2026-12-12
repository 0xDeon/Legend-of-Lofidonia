# Tripo outfit guide

How to turn a Tripo-generated garment into an outfit piece for the base bodies (`eve_base`, `exo_base`) with
`tools/fit_outfit.py --garment`. One garment per generation, one slot per run.

## The ideal input

- **One garment, nothing else.** A jacket, a pair of trousers, a pair of boots, gloves, a hat. No body, head,
  hands or mannequin inside it, no stand or ground plane. Prompt for "garment only, empty, no person".
- **T-pose shape.** Sleeves straight out to the sides, level with the shoulders; trouser legs straight down, feet
  slightly apart. A-pose sleeves (angled down) still fit, but they hang off the arms at rest.
- **Facing front.** Front of the garment toward the camera in Tripo's preview (glTF +Z). A garment facing away
  needs `--turn 180`.
- **Closed and single-sided is fine; thin shells are better than solid blocks.** Tripo meshes are watertight shells,
  which is what the fit expects. Avoid prompts that give thick padded volumes (puffer jackets): their inside wall
  ends up on the body.
- **Textures baked in.** Use the textured GLB export (PBR, base colour at least). 1024 px textures are enough; larger
  ones are scaled down to `--max-px`.
- **Any triangle count.** Pieces are decimated to 15k triangles; less is better for low-end phones (aim for 3-8k).
- **No rig needed.** Skin weights come from the base body. Do not run Tripo's auto-rig for garments.

## Running it

```
blender -b -P tools/fit_outfit.py -- jacket.glb public/models/chars/exo_base.glb public/models/outfits/tripo_jacket tripo_jacket --garment torso
```

Slots and the anchors used to scale and place the garment (one uniform scale, no stretching):

| slot  | scale from | placed at |
|-------|------------|-----------|
| torso | chest width at chest height (times `--ease`, 1.06) | top at the shoulders |
| legs  | waist (hips + 6 cm) to hem (halfway ankle to ground; `--hem knee` for shorts) | waistband on the hips |
| feet  | length of the base feet (+10%) | soles on the ground |
| hands | span of the base hands | centred on them |
| head, hair | width of the base head (+15% for hair) | top on top of the head |

Then the garment is shrinkwrapped out of the body (4 mm clearance; long faces that still cut into the body are split
and wrapped again), takes skin weights from the base body, is decimated, and is exported with `hides` (regions it
covers fully) and `covers` (regions it covers in part, which the game sinks 1.2 cm under it on bodies without
morph targets, such as `exo_base`; `eve_base` keeps its shape). `fit_report.json`
lists coverage per region and any warnings; the `PLACE` line in the log gives the scale and move used.

To correct a placement: `--scale 1.05` (bigger), `--offset 0,0,0.02` (2 cm up; -Y is forward), `--turn 90`.

Check the result with `tools/blender/preview_kit.py`, then in the dev preview
(`/preview.html?kit=exo_base&m=chars/exo_base&kits=<your kit>`) with idle, walk, run, jump and arms up.

## Known failure cases

- **Body or mannequin inside the garment.** The inner body is fitted too and covers the base body: everything comes
  out as one solid piece. Regenerate garment-only, or delete the body in Blender first.
- **Wrong slot or two garments in one model** (jacket and trousers together). Anchors for one slot misplace the other.
  Split the mesh in Blender into one file per garment.
- **Loose or long garments** (coats, robes, dresses, capes). Weights come from the body under the cloth, so skirts and
  coat tails bend with the legs; long coats stretch when walking. Keep hems above the knee for now.
- **Very baggy or very tight fits.** The torso is scaled by chest width with a fixed ease: an oversized hoodie comes out
  too small (sleeves short), a tight top too big. Use `--ease` (1.15 baggy, 1.0 tight) or `--scale`.
- **Shorts, capri trousers, ankle boots vs knee boots.** Trousers assume full length: shorts need `--hem knee`. Boots
  are scaled by foot length, so their shaft height is whatever Tripo made.
- **Sleeves not level (A-pose, bent arms).** Sleeves sit where they are, off the base arms at rest, and twist when the
  arms move. Regenerate in T-pose.
- **Garment facing backwards or lying down.** Placement assumes Z up and front toward -Y after import; use `--turn`,
  or rotate it in Blender.
- **Thick solid shells** (puffer jackets, armour plates modelled solid). The inside wall is pushed onto the body and
  can show at the cuffs and collar; the outside looks right.
- **Holes and open necklines.** Coverage under 90% leaves the region drawn; on `exo_base` the body is sunk under it; on
  `eve_base` it is not, so a tight garment there can show skin in extreme poses.
- **Text and logos** come out mirrored or smeared if Tripo's texture is; nothing here fixes textures.
- **Units.** Tripo exports about one unit tall; the anchors rescale it. A warning is written if the scale is outside
  0.2-5 (likely the wrong slot or a scene with extra objects).

Tested without Tripo credits on MakeHuman CC0 garments, normalized to a Tripo-like unit box and placed by the anchors
alone: shoes land within 0.9 cm of their true place, trousers 2 cm, a tight T-shirt 3.5 cm (11% large at the default
ease).
