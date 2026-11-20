"""Turn a raw AI-generated mesh into a game-ready, textured, rigged, animated GLB.

blender -b --factory-startup -P tools/blender/finish_model.py -- IN.glb REF.png OUT.glb [--height 1.9] [--blend OUT.blend]

1. Import mesh, join, clean, decimate to ~40k tris, normalize: feet at 0, facing -Y (Blender front).
2. Texture: project REF.png from the front onto front-facing surfaces; back surfaces get
   fur colour sampled from the image body, the back of the head never shows the face. Baked to 2K.
3. Rig: biped skeleton fitted to the mesh bounds, automatic weights, Idle/Walk/Run/Attack.
"""
import argparse
import sys
from pathlib import Path

import bpy
from mathutils import Vector

sys.path.append(str(Path(__file__).parent))
import make_creatures as mc  # noqa: E402


def args():
    argv = sys.argv[sys.argv.index("--") + 1:]
    ap = argparse.ArgumentParser()
    ap.add_argument("inp")
    ap.add_argument("ref")
    ap.add_argument("out")
    ap.add_argument("--height", type=float, default=1.9)
    ap.add_argument("--tris", type=int, default=40000)
    ap.add_argument("--blend")
    ap.add_argument("--fur", default="#eef1f8", help="fallback colour for back surfaces")
    ap.add_argument("--face-top", type=float, default=0.78, help="fraction of height where the head starts")
    a = ap.parse_args(argv)
    for k in ("inp", "ref", "out", "blend"):
        if getattr(a, k):
            setattr(a, k, str(Path(getattr(a, k)).resolve()))
    return a


def import_mesh(path, height, tris):
    bpy.ops.import_scene.gltf(filepath=path)
    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    for o in bpy.context.scene.objects:
        if o.type == "ARMATURE":
            for m in meshes:
                for mod in list(m.modifiers):
                    if mod.type == "ARMATURE":
                        m.modifiers.remove(mod)
    bpy.ops.object.select_all(action="DESELECT")
    for m in meshes:
        m.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    if len(meshes) > 1:
        bpy.ops.object.join()
    body = bpy.context.active_object
    bpy.ops.object.parent_clear(type="CLEAR_KEEP_TRANSFORM")
    for o in list(bpy.context.scene.objects):
        if o != body:
            bpy.data.objects.remove(o, do_unlink=True)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    body.data.materials.clear()

    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.remove_doubles(threshold=0.0001)
    bpy.ops.mesh.normals_make_consistent(inside=False)
    bpy.ops.object.mode_set(mode="OBJECT")

    bb = [body.matrix_world @ Vector(c) for c in body.bound_box]
    mn = Vector((min(v.x for v in bb), min(v.y for v in bb), min(v.z for v in bb)))
    mx = Vector((max(v.x for v in bb), max(v.y for v in bb), max(v.z for v in bb)))
    s = height / (mx.z - mn.z)
    body.location = (-(mn.x + mx.x) / 2 * s, -(mn.y + mx.y) / 2 * s, -mn.z * s)
    body.scale = (s, s, s)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    # AI meshes are often non-manifold; voxel remesh makes them watertight so decimation works
    rem = body.modifiers.new("remesh", "REMESH")
    rem.mode = "VOXEL"
    rem.voxel_size = height / 200
    bpy.ops.object.modifier_apply(modifier=rem.name)
    faces = len(body.data.polygons)
    if faces > tris:
        dec = body.modifiers.new("dec", "DECIMATE")
        dec.ratio = tris / faces
        bpy.ops.object.modifier_apply(modifier=dec.name)
    bpy.ops.object.shade_smooth()
    body.name = "body"
    return body


def image_bounds(img):
    """Bounding box (u0, v0, u1, v1) of pixels that differ from the corner background colour."""
    w, h = img.size
    px = list(img.pixels)
    bg = px[0:3]

    has_alpha = img.channels == 4 and min(px[3::4][:: max(1, len(px) // 4 // 5000)]) < 0.5

    def far(i):
        if has_alpha:
            return px[i + 3] > 0.5
        return abs(px[i] - bg[0]) + abs(px[i + 1] - bg[1]) + abs(px[i + 2] - bg[2]) > 0.15

    xs, ys = [], []
    for y in range(0, h, 4):
        for x in range(0, w, 4):
            if far((y * w + x) * 4):
                xs.append(x)
                ys.append(y)
    return min(xs) / w, min(ys) / h, max(xs) / w, max(ys) / h


def texture(body, ref_path, fur_hex, face_top):
    img = bpy.data.images.load(ref_path)
    u0, v0, u1, v1 = image_bounds(img)
    bb = [Vector(c) for c in body.bound_box]
    xmin, xmax = min(v.x for v in bb), max(v.x for v in bb)
    zmax = max(v.z for v in bb)

    bpy.context.view_layer.objects.active = body
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=1.15, island_margin=0.003)
    bpy.ops.object.mode_set(mode="OBJECT")

    mat = bpy.data.materials.new("body")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    N = nt.nodes.new
    L = nt.links.new
    out = N("ShaderNodeOutputMaterial")
    emit = N("ShaderNodeEmission")
    tex = N("ShaderNodeTexCoord")
    sep = N("ShaderNodeSeparateXYZ")
    L(tex.outputs["Object"], sep.inputs[0])

    def lin(src, a, b, c, d):
        m = N("ShaderNodeMapRange")
        m.inputs[1].default_value = a
        m.inputs[2].default_value = b
        m.inputs[3].default_value = c
        m.inputs[4].default_value = d
        m.clamp = False
        L(src, m.inputs[0])
        return m.outputs[0]

    # front view: image u follows +X (character's left on screen-right is -X in Blender front view)
    u = lin(sep.outputs["X"], xmin, xmax, u0, u1)
    v = lin(sep.outputs["Z"], 0, zmax, v0, v1)
    comb = N("ShaderNodeCombineXYZ")
    L(u, comb.inputs[0])
    L(v, comb.inputs[1])
    proj = N("ShaderNodeTexImage")
    proj.image = img
    proj.extension = "EXTEND"
    L(comb.outputs[0], proj.inputs[0])

    # front factor from normal: Blender front is -Y
    geo = N("ShaderNodeNewGeometry")
    nsep = N("ShaderNodeSeparateXYZ")
    L(geo.outputs["Normal"], nsep.inputs[0])
    front = lin(nsep.outputs["Y"], 0.15, -0.35, 0, 1)
    clampf = N("ShaderNodeClamp")
    L(front, clampf.inputs[0])

    # behind the head: never show the face; elsewhere the back reuses the projection (limbs, fur)
    head = lin(sep.outputs["Z"], zmax * face_top, zmax * face_top + 0.05, 0, 1)
    headc = N("ShaderNodeClamp")
    L(head, headc.inputs[0])
    fur = N("ShaderNodeRGB")
    c = tuple(int(fur_hex[i:i + 2], 16) / 255 for i in (1, 3, 5))
    fur.outputs[0].default_value = (*[x ** 2.2 for x in c], 1)
    back_mix = N("ShaderNodeMix")
    back_mix.data_type = "RGBA"
    L(headc.outputs[0], back_mix.inputs["Factor"])
    L(proj.outputs["Color"], back_mix.inputs[6])
    L(fur.outputs[0], back_mix.inputs[7])
    final = N("ShaderNodeMix")
    final.data_type = "RGBA"
    L(clampf.outputs[0], final.inputs["Factor"])
    L(back_mix.outputs[2], final.inputs[6])
    L(proj.outputs["Color"], final.inputs[7])
    # outside the cut-out silhouette: fur colour
    alpha_mix = N("ShaderNodeMix")
    alpha_mix.data_type = "RGBA"
    L(proj.outputs["Alpha"], alpha_mix.inputs["Factor"])
    L(fur.outputs[0], alpha_mix.inputs[6])
    L(final.outputs[2], alpha_mix.inputs[7])
    L(alpha_mix.outputs[2], emit.inputs["Color"])
    L(emit.outputs[0], out.inputs[0])

    bake_img = bpy.data.images.new("body_albedo", 2048, 2048)
    target = N("ShaderNodeTexImage")
    target.image = bake_img
    nt.nodes.active = target
    body.data.materials.append(mat)

    scn = bpy.context.scene
    scn.render.engine = "CYCLES"
    scn.cycles.device = "CPU"
    scn.cycles.samples = 1
    scn.render.bake.margin = 8
    body.select_set(True)
    bpy.ops.object.bake(type="EMIT")

    nt.nodes.clear()
    out = N("ShaderNodeOutputMaterial")
    bsdf = N("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = 0.82
    t = N("ShaderNodeTexImage")
    t.image = bake_img
    L(t.outputs["Color"], bsdf.inputs["Base Color"])
    L(bsdf.outputs[0], out.inputs[0])
    bake_img.pack()


def fit_joints(body, height):
    """Place biped joints from the mesh itself: hands = outermost points above the hips,
    feet = lowest points per side, head = top. Falls back to template proportions per joint."""
    joints = mc.biped(mc.SPECS["lofi"])
    zs = [p[2] + r * 0.8 for p, r in joints.values()]
    scale = height / max(zs)
    vs = [v.co.copy() for v in body.data.vertices]
    half_w = max(abs(v.x) for v in vs)
    spec_half_w = max(abs(p[0]) + r for p, r in joints.values())
    sx = half_w / spec_half_w * 0.92
    J = {k: Vector((p[0] * sx, p[1] * scale, p[2] * scale)) for k, (p, r) in joints.items()}

    hip_z = J["hips"].z
    chest_z = J["chest"].z
    top = max(v.z for v in vs)
    J["head_top"].z = top - height * 0.02
    J["head"].z = min(J["head"].z, top - height * 0.09)
    J["neck"].z = min(J["neck"].z, J["head"].z - height * 0.06)
    J["chest"].z = min(chest_z, J["neck"].z - height * 0.05)
    for side, sgn in (("L", 1), ("R", -1)):
        upper = [v for v in vs if v.x * sgn > 0 and v.z > hip_z * 0.9]
        if upper:
            hand = max(upper, key=lambda v: abs(v.x))
            sh = Vector((sgn * min(abs(hand.x) * 0.45, half_w * 0.45), 0, J["chest"].z - height * 0.01))
            J[f"shoulder_{side}"] = sh
            J[f"hand_{side}"] = Vector((hand.x * 0.92, hand.y * 0.5, hand.z))
            J[f"hand_end_{side}"] = Vector((hand.x, hand.y * 0.5, hand.z + (hand.z - sh.z) * 0.12))
            mid = (sh + J[f"hand_{side}"]) / 2
            J[f"elbow_{side}"] = Vector((mid.x + sgn * height * 0.02, mid.y + height * 0.015, mid.z))
        low = [v for v in vs if v.x * sgn > height * 0.01 and v.z < height * 0.07]
        if low:
            fx = sum(v.x for v in low) / len(low)
            fy = sum(v.y for v in low) / len(low)
            J[f"ankle_{side}"] = Vector((fx, fy + height * 0.02, height * 0.06))
            J[f"toe_{side}"] = Vector((fx, min(v.y for v in low) * 0.8, height * 0.03))
            J[f"hip_{side}"] = Vector((fx * 0.8, 0, hip_z - height * 0.02))
            J[f"knee_{side}"] = Vector((fx * 0.9, -height * 0.01, (hip_z + height * 0.06) / 2))
    return {k: (tuple(v), 0) for k, v in J.items()}


def rig(body, height):
    fitted = fit_joints(body, height)

    arm_data = bpy.data.armatures.new("rig")
    rig_obj = bpy.data.objects.new("rig", arm_data)
    bpy.context.collection.objects.link(rig_obj)
    bpy.context.view_layer.objects.active = rig_obj
    bpy.ops.object.mode_set(mode="EDIT")
    for b, (h, t, _) in mc.BONES.items():
        eb = arm_data.edit_bones.new(b)
        eb.head = fitted[h][0]
        eb.tail = fitted[t][0]
    for b, (_, _, parent) in mc.BONES.items():
        if parent:
            arm_data.edit_bones[b].parent = arm_data.edit_bones[parent]
    bpy.ops.object.mode_set(mode="OBJECT")

    bpy.ops.object.select_all(action="DESELECT")
    body.select_set(True)
    rig_obj.select_set(True)
    bpy.context.view_layer.objects.active = rig_obj
    bpy.ops.object.parent_set(type="ARMATURE_AUTO")
    if not any(len(v.groups) for v in body.data.vertices[:200]):
        bpy.ops.object.parent_set(type="ARMATURE_ENVELOPE")
    mc.animate(rig_obj)
    return rig_obj


def main():
    a = args()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.render.fps = mc.FPS
    body = import_mesh(a.inp, a.height, a.tris)
    texture(body, a.ref, a.fur, a.face_top)
    rig_obj = rig(body, a.height)
    mc.export(rig_obj, body, a.out)
    if a.blend:
        bpy.ops.wm.save_as_mainfile(filepath=a.blend)
    print("FINISHED", a.out, "tris", len(body.data.polygons))


main()
