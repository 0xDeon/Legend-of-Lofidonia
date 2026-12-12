"""Mixamo Eve + her Mixamo clips -> one skinned GLB with every clip inside, in metres.

blender -b --factory-startup -P tools/blender/build_eve.py -- OUT.glb CHAR.fbx NAME=clip.fbx [NAME=clip.fbx ...]

Bone names stay Mixamo's ("mixamorig:..."). Clip FBX meshes, if any, are thrown away: only the action is kept,
and only when its bones match Eve's. Clips named in IN_PLACE lose the hips' steady travel (the game moves the body).
"""
import sys

import bpy

IN_PLACE = {"Walk", "Walk_Alt", "Sneak_Walk", "Run", "Run_Alt", "Strafe_L", "Strafe_R", "Strafe_Walk_L", "Strafe_Walk_R"}
MAX_PX = 1024
FPS = 30

argv = sys.argv[sys.argv.index("--") + 1:]
# --kit DIR: instead of eve.glb, write the outfit kit (base body + slot pieces, tools/blender/eve_kit.py) to DIR
kit = None
if "--kit" in argv:
    i = argv.index("--kit")
    kit = argv[i + 1]
    del argv[i:i + 2]
out, char_path, clip_args = argv[0], argv[1], argv[2:]


def fcurves(act):
    out = []
    for layer in act.layers:
        for strip in layer.strips:
            for bag in strip.channelbags:
                out.extend(bag.fcurves)
    return out


def import_fbx(path):
    before = set(bpy.context.scene.objects)
    bpy.ops.import_scene.fbx(filepath=path)
    return [o for o in bpy.context.scene.objects if o not in before]


bpy.ops.wm.read_factory_settings(use_empty=True)
new = import_fbx(char_path)
eve = next(o for o in new if o.type == "ARMATURE")
bodies = [o for o in new if o.type == "MESH"]
for o in new:
    if o is not eve and o not in bodies:
        bpy.data.objects.remove(o, do_unlink=True)
eve.animation_data_clear()
for a in list(bpy.data.actions):
    bpy.data.actions.remove(a)
bones = {b.name for b in eve.data.bones}

clips = []
for arg in clip_args:
    name, path = arg.split("=", 1)
    new = import_fbx(path)
    arm = next(o for o in new if o.type == "ARMATURE")
    meshes = [o.name for o in new if o.type == "MESH"]
    act = arm.animation_data.action
    theirs = {b.name for b in arm.data.bones}
    for o in new:
        bpy.data.objects.remove(o, do_unlink=True)
    if theirs != bones:
        print("SKIP", name, "bones differ:", sorted(theirs ^ bones)[:6])
        bpy.data.actions.remove(act)
        continue
    act.name = name
    act.use_fake_user = True
    # every clip on one 30 fps timeline (some Mixamo downloads come at 60)
    fps = bpy.context.scene.render.fps / bpy.context.scene.render.fps_base
    if fps != FPS:
        r = FPS / fps
        for fc in fcurves(act):
            for p in fc.keyframe_points:
                for v in (p.co, p.handle_left, p.handle_right):
                    v[0] = 1 + (v[0] - 1) * r
    if name in IN_PLACE:
        for fc in fcurves(act):
            if fc.data_path == 'pose.bones["mixamorig:Hips"].location' and len(fc.keyframe_points) > 1:
                k = fc.keyframe_points
                t0, v0 = k[0].co
                t1, v1 = k[-1].co
                for p in k:
                    d = (v1 - v0) * (p.co[0] - t0) / (t1 - t0)
                    p.co[1] -= d
                    p.handle_left[1] -= d
                    p.handle_right[1] -= d
    clips.append(act)
    print("CLIP", name, "frames", tuple(act.frame_range), "mesh in file:" if meshes else "no mesh", *meshes)

# centimetres -> metres: bake the armature's 0.01 scale and the FBX axis turn into the rest pose,
# and scale every pose translation by the same 0.01
k = eve.scale[0]
bpy.ops.object.select_all(action="DESELECT")
eve.select_set(True)
for b in bodies:
    b.select_set(True)
bpy.context.view_layer.objects.active = eve
bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
for act in clips:
    for fc in fcurves(act):
        if fc.data_path.endswith(".location"):
            for p in fc.keyframe_points:
                p.co[1] *= k
                p.handle_left[1] *= k
                p.handle_right[1] *= k

eve.animation_data_create()
for act in clips:
    tr = eve.animation_data.nla_tracks.new()
    tr.name = act.name
    st = tr.strips.new(act.name, int(act.frame_range[0]), act)
    st.action_slot = act.slots[0]
    tr.mute = True

for img in bpy.data.images:
    w, h = img.size
    print("TEX", img.name, w, h)
    if max(w, h) > MAX_PX:
        s = MAX_PX / max(w, h)
        img.scale(int(w * s), int(h * s))
        img.pack()

tris = sum(sum(len(p.vertices) - 2 for p in b.data.polygons) for b in bodies)
print("TRIS", tris)
bpy.context.scene.frame_set(1)
dg = bpy.context.evaluated_depsgraph_get()
zs = []
for b in bodies:
    me = b.evaluated_get(dg).to_mesh()
    zs += [(b.matrix_world @ v.co).z for v in me.vertices]
print("HEIGHT", round(max(zs) - min(zs), 3))

bpy.context.scene.render.fps = FPS
bpy.context.scene.render.fps_base = 1
if kit:
    import os
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import eve_kit
    eve_kit.build(eve, bodies, kit, MAX_PX)
    print("FINISHED", kit)
    sys.exit(0)
bpy.ops.object.select_all(action="SELECT")
bpy.ops.export_scene.gltf(
    filepath=out, export_format="GLB", use_selection=True, export_animations=True,
    export_animation_mode="NLA_TRACKS", export_image_format="JPEG", export_jpeg_quality=90,
    export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=6,
)
print("FINISHED", out)
