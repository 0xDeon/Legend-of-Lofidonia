"""Retarget Mixamo FBX animations onto the Universal Animation Library skeleton.

blender -b --factory-startup -P tools/blender/retarget_mixamo.py -- OUT.glb NAME=path.fbx [NAME=path.fbx ...]

Both rests are T-poses, so each mapped bone gets the Mixamo bone's world-space rotation delta
(pose * rest^-1) applied on top of its own rest; hips translation is scaled by hip height.
Unmapped UAL bones stay at rest. Output: GLB with one action per NAME on the UAL skeleton.
"""
import sys
from pathlib import Path

import bpy
from mathutils import Matrix, Quaternion, Vector

ROOT = Path(__file__).resolve().parents[2]
UAL = ROOT / "assets" / "quaternius" / "ual" / "UAL1_Standard.glb"

MAP = {
    "Hips": "pelvis", "Spine": "spine_01", "Spine1": "spine_02", "Spine2": "spine_03", "Neck": "neck_01", "Head": "Head",
}
for side, s in (("Left", "l"), ("Right", "r")):
    MAP.update({
        f"{side}Shoulder": f"clavicle_{s}", f"{side}Arm": f"upperarm_{s}", f"{side}ForeArm": f"lowerarm_{s}",
        f"{side}Hand": f"hand_{s}", f"{side}UpLeg": f"thigh_{s}", f"{side}Leg": f"calf_{s}", f"{side}Foot": f"foot_{s}",
        f"{side}ToeBase": f"ball_{s}",
    })
    for f_mx, f_ual in (("Thumb", "thumb"), ("Index", "index"), ("Middle", "middle"), ("Ring", "ring"), ("Pinky", "pinky")):
        for i in (1, 2, 3):
            MAP[f"{side}Hand{f_mx}{i}"] = f"{f_ual}_0{i}_{s}"


def strip(name):
    return name.split(":")[-1]


def load_ual():
    bpy.ops.import_scene.gltf(filepath=str(UAL))
    rig = next(o for o in bpy.context.scene.objects if o.type == "ARMATURE")
    rig.animation_data_clear()
    for a in list(bpy.data.actions):
        bpy.data.actions.remove(a)
    return rig


def load_mixamo(path):
    before = set(bpy.context.scene.objects)
    bpy.ops.import_scene.fbx(filepath=path)
    new = [o for o in bpy.context.scene.objects if o not in before]
    arm = next(o for o in new if o.type == "ARMATURE")
    for o in new:
        if o is not arm:
            bpy.data.objects.remove(o, do_unlink=True)
    return arm


def retarget(ual, mx, name):
    act_src = mx.animation_data.action
    f0, f1 = (int(round(x)) for x in act_src.frame_range)
    U = ual.matrix_world.to_quaternion()
    Uinv = U.inverted()
    mx_bones = {strip(b.name): b for b in mx.data.bones}
    mxw = mx.matrix_world
    rest_mx = {n: (mxw @ b.matrix_local).to_quaternion() for n, b in mx_bones.items()}
    ual_rest_world = {b.name: (ual.matrix_world @ b.matrix_local).to_quaternion() for b in ual.data.bones}
    ual_rest_arm = {b.name: b.matrix_local.to_quaternion() for b in ual.data.bones}
    inv_map = {v: k for k, v in MAP.items() if k in mx_bones}

    hips_rest = mxw @ mx_bones["Hips"].head_local
    pel = ual.data.bones["pelvis"]
    pel_rest_world = ual.matrix_world @ pel.head_local
    scale = pel_rest_world.z / max(hips_rest.z, 1e-6)

    act = bpy.data.actions.new(name)
    ual.animation_data_create()
    ual.animation_data.action = act
    order = [b for b in ual.data.bones]  # parents come before children in Blender's bone list
    for pb in ual.pose.bones:
        pb.rotation_mode = "QUATERNION"

    for f in range(f0, f1 + 1):
        bpy.context.scene.frame_set(f)
        R_arm = {}
        for b in order:
            src = inv_map.get(b.name)
            if src:
                pbm = mx.pose.bones[mx_bones[src].name]
                cur = (mxw @ pbm.matrix).to_quaternion()
                delta = cur @ rest_mx[src].inverted()
                R_arm[b.name] = Uinv @ delta @ ual_rest_world[b.name]
            else:
                parent_rot = R_arm[b.parent.name] if b.parent else Quaternion()
                rel = (b.parent.matrix_local.inverted() @ b.matrix_local).to_quaternion() if b.parent else ual_rest_arm[b.name]
                R_arm[b.name] = parent_rot @ rel
            p_rot = R_arm[b.parent.name] if b.parent else Quaternion()
            rel = (b.parent.matrix_local.inverted() @ b.matrix_local).to_quaternion() if b.parent else ual_rest_arm[b.name]
            q = rel.inverted() @ p_rot.inverted() @ R_arm[b.name]
            pb = ual.pose.bones[b.name]
            pb.rotation_quaternion = q
            pb.keyframe_insert("rotation_quaternion", frame=f - f0 + 1)
        # pelvis translation
        hips = mxw @ mx.pose.bones[mx_bones["Hips"].name].head
        d = (hips - hips_rest) * scale
        d.x = d.y = 0.0  # in place: keep only vertical motion (bounce, crouch, jumps)
        target_world = pel_rest_world + d
        target_arm = ual.matrix_world.inverted() @ target_world
        parent_head = pel.parent.head_local if pel.parent else Vector()
        rest_rel = (pel.parent.matrix_local.inverted() @ pel.matrix_local) if pel.parent else pel.matrix_local
        # pose location is expressed in the bone's rest frame
        local = rest_rel.to_quaternion().inverted() @ ((pel.parent.matrix_local.inverted() @ target_arm.to_4d()).to_3d()
                                                       - rest_rel.translation) if pel.parent else target_arm - pel.head_local
        ppb = ual.pose.bones["pelvis"]
        ppb.location = local
        ppb.keyframe_insert("location", frame=f - f0 + 1)
        _ = parent_head
    track = ual.animation_data.nla_tracks.new()
    track.name = name
    strip_ = track.strips.new(name, 1, act)
    strip_.name = name
    ual.animation_data.action = None
    for pb in ual.pose.bones:
        pb.rotation_quaternion = Quaternion()
        pb.location = Vector()
    print("RETARGETED", name, f1 - f0 + 1, "frames")


def main():
    argv = sys.argv[sys.argv.index("--") + 1:]
    out = argv[0]
    jobs = [a.split("=", 1) for a in argv[1:]]
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.render.fps = 30
    ual = load_ual()
    for name, path in jobs:
        mx = load_mixamo(path)
        retarget(ual, mx, name)
        bpy.data.objects.remove(mx, do_unlink=True)
    for o in list(bpy.context.scene.objects):
        if o.type == "MESH":
            bpy.data.objects.remove(o, do_unlink=True)
    bpy.ops.object.select_all(action="DESELECT")
    ual.select_set(True)
    bpy.ops.export_scene.gltf(filepath=out, export_format="GLB", use_selection=True, export_animations=True,
                              export_animation_mode="NLA_TRACKS", export_force_sampling=True)
    print("EXPORTED", out)


main()
