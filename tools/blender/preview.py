"""Render front/back/side previews of a GLB: blender -b -P preview.py -- IN.glb OUT_PREFIX"""
import math
import os
import sys

import bpy
from mathutils import Vector

argv = sys.argv[sys.argv.index("--") + 1:]
inp, prefix = argv[:2]
pose = argv[2:4]  # optional: ACTION FRAME
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=inp)
meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
if pose:
    arm = next(o for o in bpy.context.scene.objects if o.type == "ARMATURE")
    act = next(a for a in bpy.data.actions if pose[0].lower() in a.name.lower())
    arm.animation_data_create()
    for t in list(arm.animation_data.nla_tracks):
        t.mute = True
    arm.animation_data.action = act
    if hasattr(arm.animation_data, "action_slot") and act.slots:
        arm.animation_data.action_slot = act.slots[0]
    bpy.context.scene.frame_set(int(pose[1]))
pts = [o.matrix_world @ Vector(c) for o in meshes for c in o.bound_box]
top = max(p.z for p in pts)
mid = Vector((0, 0, top / 2))

scn = bpy.context.scene
import os
scn.render.engine = os.environ.get("PREVIEW_ENGINE") or "BLENDER_EEVEE_NEXT" if "BLENDER_EEVEE_NEXT" in {e.identifier for e in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items} else "BLENDER_EEVEE"
if os.environ.get("PREVIEW_ENGINE"):
    scn.render.engine = os.environ["PREVIEW_ENGINE"]
    scn.display.shading.color_type = "TEXTURE"
    scn.display.shading.light = "STUDIO"
scn.render.resolution_x = int(os.environ.get("PREVIEW_RES", "640"))
scn.render.resolution_y = int(int(os.environ.get("PREVIEW_RES", "640")) * 1.25)
world = bpy.data.worlds.new("w")
world.use_nodes = True
world.node_tree.nodes["Background"].inputs[0].default_value = (0.08, 0.1, 0.2, 1)
world.node_tree.nodes["Background"].inputs[1].default_value = 1.2
scn.world = world
sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
sun.data.energy = 3.5
sun.rotation_euler = (math.radians(50), 0, math.radians(30))
scn.collection.objects.link(sun)

cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
cam.data.lens = 50
scn.collection.objects.link(cam)
scn.camera = cam
dist = top * 2.6
for name, ang in (("front", 0), ("side", 90), ("back", 180)):
    a = math.radians(ang)
    cam.location = mid + Vector((math.sin(a) * dist, -math.cos(a) * dist, top * 0.15))
    d = mid - cam.location
    cam.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()
    scn.render.filepath = f"{prefix}_{name}.png"
    bpy.ops.render.render(write_still=True)
print("PREVIEWS", prefix)
