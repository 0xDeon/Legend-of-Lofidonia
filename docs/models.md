# Character models

Each species is one rigged, animated GLB at `public/models/<species-id>.glb`.
Missing files fall back to `public/models/placeholder.glb` (three.js RobotExpressive, MIT).

Skins are tints applied in code, so one model per species is enough.

## Pipeline (Meshy)

1. Generate the model:
   - Lofi: **Image to 3D** with `assets/source/lofi-yeti-ref.png`.
   - Others: **Text to 3D** with the prompt below.
   - Settings: art style "cartoon", target ~30k polys, texture on, A-pose or T-pose.
2. **Rig** (humanoid for Lofi; quadruped where offered for Embertail).
3. **Animate**: add `Idle`, `Walk`, `Run`, `Attack` (any punch/swipe), `Hit`.
4. Download as **GLB** with animations, save as `public/models/<species-id>.glb`.
5. Reload the game. Clip names containing idle/walk/run/attack are picked up automatically.

## Prompts

**lofi** (image to 3D) — White furry yeti with a pale blue face, blue hands and blue feet, big tired droopy eyes, wide flat lips, standing upright, chunky cartoon proportions, thick shaggy fur, stylized cartoon, clean shapes.

**mossling** — Small round forest creature covered in soft green moss, a single big leaf sprouting from its head, short stubby legs, big round dark eyes, tiny arms, stylized cartoon, cute, chunky shapes, standing pose.

**embertail** — Slim fox-like creature with orange-red fur, long fluffy tail whose tip glows like an ember, pointed ears, cream chest, alert pose on four legs, stylized cartoon, chunky shapes.

**glimmerhorn** — Tall gentle deer-like creature standing on two legs, pale lavender fur, crystal antlers that glow softly blue, long ears, calm wise eyes, stylized cartoon, chunky shapes, standing pose.
