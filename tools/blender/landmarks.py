"""Render a prepped character with its rig landmarks as dots (front + side), to check char_specs.

blender -b --factory-startup -P tools/blender/landmarks.py -- CHAR_ID OUT_PREFIX
"""
import math
import sys
from pathlib import Path

import bpy
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).parent))
from char_specs import CHARS  # noqa: E402

cid, prefix = sys.argv[sys.argv.index("--") + 1:][:2]
root = Path(__file__).resolve().parents[2]
spec = CHARS[cid]
rig = spec["rig"]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(root / "assets" / "chars" / f"{cid}.static.glb"))
meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
for m in meshes:
    for s in m.material_slots:
        if s.material:
            s.material.blend_method = "OPAQUE" if hasattr(s.material, "blend_method") else None

dot = bpy.data.materials.new("dot")
dot.use_nodes = True
dot.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (1, 0.1, 0.1, 1)
dot.node_tree.nodes["Principled BSDF"].inputs["Emission Color"].default_value = (1, 0.1, 0.1, 1)
dot.node_tree.nodes["Principled BSDF"].inputs["Emission Strength"].default_value = 3
names = ["pelvis", "hip", "knee", "ankle", "shoulder", "elbow", "wrist", "hand_tip", "elbow_l", "wrist_l", "hand_tip_l"]
for n in names:
    v = rig.get(n)
    if not isinstance(v, tuple) or len(v) != 3:
        continue
    for side in ([1] if n == "pelvis" or n.endswith("_l") else [1, -1]):
        x = v[0] * side if not n.endswith("_l") else v[0]
        bpy.ops.mesh.primitive_uv_sphere_add(radius=0.025, location=(x, v[1], v[2]))
        bpy.context.object.data.materials.append(dot)
        bpy.context.object.show_in_front = True
if "neck_top" in rig:
    bpy.ops.mesh.primitive_uv_sphere_add(radius=0.025, location=(0, 0, rig["neck_top"]))
    bpy.context.object.data.materials.append(dot)

sc = bpy.context.scene
sc.render.engine = "BLENDER_EEVEE_NEXT" if "BLENDER_EEVEE_NEXT" in [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items] else "BLENDER_EEVEE"
sc.render.resolution_x, sc.render.resolution_y = 700, 900
sc.world = bpy.data.worlds.new("w")
sc.world.use_nodes = True
sc.world.node_tree.nodes["Background"].inputs[0].default_value = (0.35, 0.37, 0.45, 1)
sc.world.node_tree.nodes["Background"].inputs[1].default_value = 1.5
cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
sc.collection.objects.link(cam)
cam.data.type = "ORTHO"
h = spec["height"]
cam.data.ortho_scale = h * 1.25
sc.camera = cam
for tag, loc, rot in [("front", (0, -6, h / 2), (math.pi / 2, 0, 0)), ("side", (6, 0, h / 2), (math.pi / 2, 0, math.pi / 2))]:
    cam.location = loc
    cam.rotation_euler = rot
    sc.render.filepath = f"{prefix}_{tag}.png"
    bpy.ops.render.render(write_still=True)
print("LANDMARKS", cid)
