"""Normalize a downloaded Sketchfab character into a single static mesh GLB.

blender -b --factory-startup -P tools/blender/prep_char.py -- CHAR_ID
-> assets/chars/<id>.static.glb  (feet on z=0, centred, facing -Y, scaled to spec height, decimated)
Prints mesh names and a slice profile used to pick rig landmarks.
"""
import math
import sys
from pathlib import Path

import bpy
from mathutils import Vector

sys.path.append(str(Path(__file__).parent))
from char_specs import CHARS  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]


def main():
    cid = sys.argv[sys.argv.index("--") + 1]
    spec = CHARS[cid]
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(ROOT / "assets" / "chars" / spec["dir"] / "scene.gltf"))
    bpy.context.view_layer.update()
    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    for m in meshes:
        print("MESH", m.name, len(m.data.polygons))
    for m in list(meshes):
        if any(s.lower() in m.name.lower() for s in spec["drop"]):
            bpy.data.objects.remove(m, do_unlink=True)
            meshes.remove(m)
    # bake current pose/transforms into each mesh, then drop rigs
    dg = bpy.context.evaluated_depsgraph_get()
    baked = []
    for m in meshes:
        me = bpy.data.meshes.new_from_object(m.evaluated_get(dg), preserve_all_data_layers=True, depsgraph=dg)
        o = bpy.data.objects.new(m.name + "_b", me)
        o.matrix_world = m.matrix_world.copy()
        bpy.context.collection.objects.link(o)
        baked.append(o)
    for o in list(bpy.context.scene.objects):
        if o not in baked:
            bpy.data.objects.remove(o, do_unlink=True)
    bpy.ops.object.select_all(action="DESELECT")
    for o in baked:
        o.select_set(True)
    bpy.context.view_layer.objects.active = baked[0]
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    if len(baked) > 1:
        bpy.ops.object.join()
    body = bpy.context.active_object
    body.name = cid
    body.rotation_euler = (0, 0, math.radians(spec["turn"]))
    bpy.ops.object.transform_apply(rotation=True)
    bb = [Vector(c) for c in body.bound_box]
    mn = Vector([min(v[i] for v in bb) for i in range(3)])
    mx = Vector([max(v[i] for v in bb) for i in range(3)])
    s = spec["height"] / (mx.z - mn.z)
    body.scale = (s, s, s)
    body.location = (-(mn.x + mx.x) / 2 * s, -(mn.y + mx.y) / 2 * s, -mn.z * s)
    bpy.ops.object.transform_apply(location=True, scale=True)
    faces = len(body.data.polygons)
    if faces > spec["faces"]:
        dec = body.modifiers.new("dec", "DECIMATE")
        dec.ratio = spec["faces"] / faces
        bpy.ops.object.modifier_apply(modifier=dec.name)
    print("STATS faces", faces, "->", len(body.data.polygons), "dims", tuple(round(d, 2) for d in body.dimensions))
    vs = [v.co for v in body.data.vertices]
    top = max(v.z for v in vs)
    for k in range(21):
        z = top * k / 20
        sl = [v for v in vs if abs(v.z - z) < top * 0.015]
        if not sl:
            continue
        xs = sorted(v.x for v in sl)
        segs, cur = [], [xs[0], xs[0]]
        for x in xs[1:]:
            if x - cur[1] > 0.035:
                segs.append((round(cur[0], 2), round(cur[1], 2)))
                cur = [x, x]
            else:
                cur[1] = x
        segs.append((round(cur[0], 2), round(cur[1], 2)))
        print("SLICE z=%.2f" % z, segs)
    out = ROOT / "assets" / "chars" / f"{cid}.static.glb"
    bpy.ops.export_scene.gltf(filepath=str(out), export_format="GLB", export_image_format="JPEG", export_jpeg_quality=88)
    print("PREPPED", out)


main()
