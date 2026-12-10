"""A base body on another character's skeleton: the base's rig moved to that character's joints, the body left as the
base made it with the base's inverse bind matrices, so each bone carries it to the new joints (as the game carries
outfit pieces), the base's clips kept.

blender -b --factory-startup -P tools/blender/rebase_body.py -- BASE.glb SKELETON_SOURCE OUT.glb [--skeleton mixamo]

SKELETON_SOURCE: any rigged file on the same skeleton (.fbx or .glb); only its joint positions are used. Outfit pieces
fitted to BASE.glb then sit on OUT.glb as they sit on the base: the game carries them by the same bone transforms
(outfitManager.bindToBody), so the body and its pieces keep their fit.
"""
import json
import os
import struct
import sys

import bpy

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import body_regions  # noqa: E402

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from fit_outfit import at_rest, import_any, opts  # noqa: E402


def joints(arm, skel):
    aw = arm.matrix_world
    return {body_regions.canonical(b.name, skel): (aw @ b.head_local, aw @ b.tail_local) for b in arm.data.bones}


def glb(path):
    with open(path, "rb") as f:
        b = f.read()
    n = struct.unpack_from("<I", b, 12)[0]
    return b, json.loads(b[20:20 + n]), 20 + n + 8


def keep_binds(base, out):
    """The base's inverse bind matrices, by joint name, over the ones written for the moved rig: the body stays as
    the base made it and each bone carries it from the base's rest to this one, as it carries a piece."""
    b, j, at = glb(base)
    src = {}
    for sk in j["skins"]:
        a = j["accessors"][sk["inverseBindMatrices"]]
        v = j["bufferViews"][a["bufferView"]]
        o = at + v.get("byteOffset", 0) + a.get("byteOffset", 0)
        for k, n in enumerate(sk["joints"]):
            src[j["nodes"][n]["name"]] = b[o + 64 * k:o + 64 * k + 64]
    b, j, at = glb(out)
    b = bytearray(b)
    done = 0
    for sk in j["skins"]:
        a = j["accessors"][sk["inverseBindMatrices"]]
        v = j["bufferViews"][a["bufferView"]]
        o = at + v.get("byteOffset", 0) + a.get("byteOffset", 0)
        for k, n in enumerate(sk["joints"]):
            m = src.get(j["nodes"][n]["name"])
            if m:
                b[o + 64 * k:o + 64 * k + 64] = m
                done += 1
    with open(out, "wb") as f:
        f.write(b)
    return done


def main():
    (base, source, out), kw = opts(sys.argv[sys.argv.index("--") + 1:])
    skel = kw.get("skeleton", "mixamo")
    bpy.ops.wm.read_factory_settings(use_empty=True)
    arm, meshes = import_any(base)
    at_rest(arm)
    src, src_meshes = import_any(source)
    at_rest(src)
    target = joints(src, skel)
    for o in [src, *src_meshes]:
        bpy.data.objects.remove(o, do_unlink=True)

    inv = arm.matrix_world.inverted()
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="EDIT")
    eb = arm.data.edit_bones
    for b in eb:
        b.use_connect = False
    moved = 0
    for b in eb:
        t = target.get(body_regions.canonical(b.name, skel))
        if not t:
            continue
        head, tail = inv @ t[0], inv @ t[1]
        # keep the base's bone axes: only the direction swings, the roll stays with it
        b.head, b.tail = head, head + (tail - head).normalized() * b.length
        moved += 1
    bpy.ops.object.mode_set(mode="OBJECT")
    print("REBASE bones", moved, "of", len(arm.data.bones))
    if arm.animation_data:
        for t in arm.animation_data.nla_tracks:
            t.mute = False

    bpy.ops.object.select_all(action="DESELECT")
    arm.select_set(True)
    for o in meshes:
        o.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=out, export_format="GLB", use_selection=True, export_animations=True, export_animation_mode="NLA_TRACKS",
        export_image_format="JPEG", export_jpeg_quality=90, export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=6, export_vertex_color="ACTIVE",
    )
    print("WROTE", out, "inverse binds from the base:", keep_binds(base, out))


if __name__ == "__main__":
    main()
