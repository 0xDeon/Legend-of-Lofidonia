"""Render a transparent head-and-shoulders portrait of a character GLB.

blender -b --factory-startup -P tools/blender/portrait.py -- IN.glb OUT.png [FRAME_FRACTION]
FRAME_FRACTION: how much of the body height (from the top) to frame, default 0.45.
"""
import math
import sys

import bpy
from mathutils import Vector

argv = sys.argv[sys.argv.index("--") + 1:]
inp, out = argv[0], argv[1]
frac = float(argv[2]) if len(argv) > 2 else 0.45
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=inp)
bpy.context.view_layer.update()
meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
dg = bpy.context.evaluated_depsgraph_get()
pts = []
for m in meshes:
    me = m.evaluated_get(dg).to_mesh()
    pts += [m.matrix_world @ v.co for v in me.vertices]
top = max(p.z for p in pts)
low = top - (top - min(p.z for p in pts)) * frac
band = [p for p in pts if p.z >= low]
cx = (max(p.x for p in band) + min(p.x for p in band)) / 2
front_y = min(p.y for p in band)
size = (top - low) * 1.12 if "tall" in argv else max(top - low, max(p.x for p in band) - min(p.x for p in band)) * 1.08

scn = bpy.context.scene
scn.render.engine = "BLENDER_EEVEE"
scn.render.resolution_x = scn.render.resolution_y = 512
scn.render.film_transparent = True
w = bpy.data.worlds.new("w")
w.use_nodes = True
w.node_tree.nodes["Background"].inputs[0].default_value = (0.75, 0.8, 0.95, 1)
w.node_tree.nodes["Background"].inputs[1].default_value = 1.1
scn.world = w
for rot, en in (((math.radians(50), 0, math.radians(30)), 3.5), ((math.radians(65), 0, math.radians(-150)), 2.0)):
    l = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
    l.data.energy = en
    l.rotation_euler = rot
    scn.collection.objects.link(l)
cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
cam.data.type = "ORTHO"
cam.data.ortho_scale = size
scn.collection.objects.link(cam)
scn.camera = cam
centre = Vector((cx, 0, (top + low) / 2 - size * 0.04))
cam.location = centre + Vector((size * 0.35, front_y - size * 3, size * 0.1))
cam.rotation_euler = (centre - cam.location).to_track_quat("-Z", "Y").to_euler()
scn.render.filepath = out
bpy.ops.render.render(write_still=True)
print("PORTRAIT", out)
