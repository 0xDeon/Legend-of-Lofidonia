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
    dm = spec.get("drop_materials", [])
    if dm:
        import bmesh
        for m in meshes:
            idx = {i for i, sl in enumerate(m.material_slots) if sl.material and any(k.lower() in sl.material.name.lower() for k in dm)}
            if not idx:
                continue
            bm = bmesh.new()
            bm.from_mesh(m.data)
            kill = [f for f in bm.faces if f.material_index in idx]
            bmesh.ops.delete(bm, geom=kill, context="FACES")
            bm.to_mesh(m.data)
            bm.free()
            print("DROPPED material faces", m.name, len(kill))
    drop_bones = spec.get("drop_bones", [])
    if drop_bones:
        import bmesh
        for m in meshes:
            names = {g.index: g.name for g in m.vertex_groups}
            bm = bmesh.new()
            bm.from_mesh(m.data)
            dl = bm.verts.layers.deform.active
            if dl is None:
                bm.free()
                continue
            kill = []
            for v in bm.verts:
                d = v[dl]
                if d:
                    w = sum(val for gi, val in d.items() if any(k in names.get(gi, "") for k in drop_bones))
                    if w > 0.2:
                        kill.append(v)
            bmesh.ops.delete(bm, geom=kill, context="VERTS")
            bm.to_mesh(m.data)
            bm.free()
            print("DROPPED weapon verts", m.name, len(kill))
    if spec.get("rest_pose"):
        for arm in [o for o in bpy.context.scene.objects if o.type == "ARMATURE"]:
            arm.animation_data_clear()
            bpy.context.view_layer.objects.active = arm
            bpy.ops.object.mode_set(mode="POSE")
            bpy.ops.pose.select_all(action="SELECT")
            bpy.ops.pose.transforms_clear()
            bpy.ops.object.mode_set(mode="OBJECT")
        bpy.context.view_layer.update()
        print("REST pose")
    st = spec.get("straighten")
    if st:
        import math as _m
        from mathutils import Matrix, Quaternion
        arm = next(o for o in bpy.context.scene.objects if o.type == "ARMATURE")
        inv = arm.matrix_world.inverted().to_3x3()
        bpy.context.view_layer.objects.active = arm
        bpy.ops.object.mode_set(mode="POSE")

        def aim(name, world_dir):
            pb = arm.pose.bones[name]
            cur = (pb.tail - pb.head).normalized()
            q = cur.rotation_difference((inv @ world_dir).normalized())
            h = pb.head.copy()
            pb.matrix = Matrix.Translation(h) @ q.to_matrix().to_4x4() @ Matrix.Translation(-h) @ pb.matrix
            bpy.context.view_layer.update()

        def yaw_to_x(bone, left, right):
            pl_, pr_ = (arm.matrix_world @ arm.pose.bones[n].head for n in (left, right))
            d_ = pl_ - pr_
            ang = _m.atan2(d_.y, d_.x)
            pb_ = arm.pose.bones[bone]
            h_ = pb_.head.copy()
            rz_ = (inv @ Vector((0, 0, 1))).normalized()
            pb_.matrix = Matrix.Translation(h_) @ Quaternion(rz_, -ang).to_matrix().to_4x4() @ Matrix.Translation(-h_) @ pb_.matrix
            bpy.context.view_layer.update()
            return ang

        if st.get("pelvis"):
            ya = yaw_to_x(st["pelvis"], st["legs"][0][0], st["legs"][1][0])
            print("PELVIS yaw", round(_m.degrees(ya), 1))
        for n in st["spine"]:
            aim(n, Vector((0, 0, 1)))
        # yaw the chest so the shoulder line runs along X
        pl, pr = (arm.matrix_world @ arm.pose.bones[n].head for n in st["shoulders"])
        d = pl - pr
        yaw = _m.atan2(d.y, d.x)
        pb = arm.pose.bones[st["chest"]]
        h = pb.head.copy()
        rz = (inv @ Vector((0, 0, 1))).normalized()
        pb.matrix = Matrix.Translation(h) @ Quaternion(rz, -yaw).to_matrix().to_4x4() @ Matrix.Translation(-h) @ pb.matrix
        bpy.context.view_layer.update()
        for n in st["spine"][st["spine"].index(st["chest"]) + 1:]:
            aim(n, Vector((0, 0, 1)))
        for chain in st["legs"]:
            side = 1 if "_L" in chain[0] else -1
            for n in chain:
                aim(n, Vector((side * 0.13, 0, -1)))
        bpy.ops.object.mode_set(mode="OBJECT")
        print("STRAIGHTENED yaw", round(_m.degrees(yaw), 1))
    tpose = spec.get("tpose")
    if tpose:
        from mathutils import Matrix
        arm = next(o for o in bpy.context.scene.objects if o.type == "ARMATURE")
        bpy.context.view_layer.objects.active = arm
        bpy.ops.object.mode_set(mode="POSE")
        for side, sgn in (("L", 1), ("R", -1)):
            for key in ("upper", "lower", "hand"):
                pb = arm.pose.bones[tpose[f"{key}_{side}"]]
                cur = (pb.tail - pb.head).normalized()
                want = arm.matrix_world.inverted().to_3x3() @ Vector((sgn, 0, -0.08)).normalized()
                q = cur.rotation_difference(want)
                head = pb.head.copy()
                pb.matrix = Matrix.Translation(head) @ q.to_matrix().to_4x4() @ Matrix.Translation(-head) @ pb.matrix
                bpy.context.view_layer.update()
        bpy.ops.object.mode_set(mode="OBJECT")
        print("TPOSED arms")
    if spec.get("opaque"):
        for mat in bpy.data.materials:
            hairy = any(k in mat.name.lower() for k in spec.get("alpha_clip", []))
            if hasattr(mat, "surface_render_method"):
                mat.surface_render_method = "DITHERED"
            mat.blend_method = "CLIP" if hairy else "OPAQUE"
            if not hairy and mat.use_nodes:
                b = mat.node_tree.nodes.get("Principled BSDF")
                if b:
                    for l in list(b.inputs["Alpha"].links):
                        mat.node_tree.links.remove(l)
                    b.inputs["Alpha"].default_value = 1.0
        print("OPAQUE materials", [m.name for m in bpy.data.materials])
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
    bpy.ops.export_scene.gltf(filepath=str(out), export_format="GLB", export_image_format="AUTO")
    print("PREPPED", out)


main()
