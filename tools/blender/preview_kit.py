"""Preview renders of an outfit kit: the base body bare, then with each set of pieces, front and back.

blender -b -P tools/blender/preview_kit.py -- KIT_DIR[,KIT_DIR...] OUT_PREFIX [piece ids ...|all|none] [--x-ray]

The base body is the first kit's outfit.json "base" (a /models/... URL is read from public/); pieces come from every kit.

Renders with EEVEE on the GPU, T-pose (rest). One PNG per view: OUT_PREFIX_<front|back|side>.png
"""
import glob
import json
import math
import os
import sys

import bpy

a = sys.argv[sys.argv.index("--") + 1:]
kits, out = a[0].split(","), a[1]
want = [x for x in a[2:] if not x.startswith("--")] or ["all"]
xray = "--x-ray" in a

bpy.ops.wm.read_factory_settings(use_empty=True)
with open(os.path.join(kits[0], "outfit.json")) as f:
    base = json.load(f)["base"]
public = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "public")
bpy.ops.import_scene.gltf(filepath=os.path.join(public, base.lstrip("/")) if base.startswith("/") else os.path.join(kits[0], base))
for o in bpy.context.scene.objects:
    if o.animation_data:
        o.animation_data.action = None
        for t in o.animation_data.nla_tracks:
            t.mute = True
body = next(o for o in bpy.context.scene.objects if o.type == "MESH")
hidden = set()
pieces = sorted(p for k in kits for p in glob.glob(os.path.join(k, "pieces", "*.glb")))
for p in pieces:
    pid = os.path.basename(p)[:-4]
    if "all" in want or pid in want:
        with open(p[:-4] + ".json") as f:
            hidden |= set(json.load(f)["hides"])
        keys = body.data.shape_keys
        if keys and "fit_" + pid in keys.key_blocks:
            keys.key_blocks["fit_" + pid].value = 1.0
        before = set(bpy.context.scene.objects)
        bpy.ops.import_scene.gltf(filepath=p)
        for o in set(bpy.context.scene.objects) - before:
            if o.type == "ARMATURE":
                o.hide_render = True
            if o.type == "MESH" and xray:
                o.hide_render = True

# the regions the worn pieces hide, as the game does
import bmesh  # noqa: E402
if not body.data.shape_keys:
    body.shape_key_add(name="Basis")
body.shape_key_add(name="worn", from_mix=True)
for k in list(body.data.shape_keys.key_blocks)[1:-1] if body.data.shape_keys else []:
    body.shape_key_remove(k)
body.shape_key_remove(body.data.shape_keys.key_blocks[0])
body.shape_key_remove(body.data.shape_keys.key_blocks[0])
b = bmesh.new()
b.from_mesh(body.data)
mats = [m.name for m in body.data.materials]
bmesh.ops.delete(b, geom=[f for f in b.faces if mats[f.material_index].removeprefix("region_") in hidden], context="FACES")
b.to_mesh(body.data)
b.free()
print("HIDDEN", sorted(hidden))
for o in bpy.context.scene.objects:
    if o.type == "ARMATURE":  # rest pose, not a clip frame
        for pb in o.pose.bones:
            pb.matrix_basis.identity()
sc = bpy.context.scene
sc.render.engine = "BLENDER_EEVEE"
sc.render.resolution_x, sc.render.resolution_y = 600, 1000
sc.world = bpy.data.worlds.new("w")
sc.world.color = (0.35, 0.37, 0.4)
sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
sc.collection.objects.link(sun)
sun.rotation_euler = (math.radians(50), 0, math.radians(25))
sun.data.energy = 3.5
cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
sc.collection.objects.link(cam)
sc.camera = cam
cam.data.type = "ORTHO"
cam.data.ortho_scale = 2.0
for name, yaw in (("front", 0), ("back", 180), ("side", 90)):
    r = math.radians(yaw)
    cam.location = (5 * math.sin(r), -5 * math.cos(r), 0.9)
    cam.rotation_euler = (math.radians(90), 0, r)
    sc.render.filepath = f"{out}_{name}.png"
    bpy.ops.render.render(write_still=True)
