"""Open every rigged hero side by side in Blender, playing a shared animation, for inspection.

blender -b -P tools/blender/lineup.py -- CLIP OUT.blend   then open OUT.blend in Blender
"""
import sys
from pathlib import Path

import bpy

root = Path(__file__).resolve().parents[2]
argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
clip = argv[0] if argv else "Loco_RunA"
out = argv[1] if len(argv) > 1 else None
heroes = ["yeti_warrior", "frosty_yeti", "kelvin", "paladin", "goblin", "bulky_knight", "draconic_sorceress"]

bpy.ops.wm.read_factory_settings(use_empty=True)
for lib in ("ual", "moves", "emotes"):
    bpy.ops.import_scene.gltf(filepath=str(root / "public" / "models" / "anim" / f"{lib}.glb"))
    for o in list(bpy.context.selected_objects):
        bpy.data.objects.remove(o, do_unlink=True)
action = bpy.data.actions.get(clip) or next((a for a in bpy.data.actions if a.name.startswith(clip)), None)

for i, h in enumerate(heroes):
    before = set(bpy.context.scene.objects)
    bpy.ops.import_scene.gltf(filepath=str(root / "assets" / "chars" / "rigged" / f"{h}.glb"))
    new = [o for o in bpy.context.scene.objects if o not in before]
    arm = next((o for o in new if o.type == "ARMATURE"), None)
    top = [o for o in new if o.parent is None]
    for o in top:
        o.location.x += (i - len(heroes) / 2) * 2.4
    if arm:
        arm.name = h
        if action:
            arm.animation_data_create()
            arm.animation_data.action = action
            if hasattr(arm.animation_data, "action_slot") and action.slots:
                arm.animation_data.action_slot = action.slots[0]

if action:
    bpy.context.scene.frame_end = int(action.frame_range[1])
bpy.ops.mesh.primitive_plane_add(size=40)
for area in bpy.context.screen.areas if bpy.context.screen else []:
    if area.type == "VIEW_3D":
        area.spaces[0].shading.type = "MATERIAL"
bpy.ops.file.pack_all()
if out:
    bpy.ops.wm.save_as_mainfile(filepath=out)
print("LINEUP", clip, "action found" if action else "action missing", out)
