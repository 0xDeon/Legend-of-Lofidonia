"""Generate rigged, animated cartoon creatures as GLB.

Run headless:
  blender -b --factory-startup -P tools/blender/make_creatures.py -- public/models [name ...]
"""
import math
import sys
from pathlib import Path

import bmesh
import bpy
from mathutils import Quaternion, Vector

FPS = 24


# ---------------------------------------------------------------- creature specs
def biped(s):
    """Return joints {name: (pos, radius)} for a biped, scaled by spec proportions."""
    leg = s["leg"]
    torso = s["torso"]
    hip_z = leg
    chest_z = hip_z + torso
    neck_z = chest_z + s["neck"]
    head_z = neck_z + s["head_r"] * 0.9
    sw = s["shoulder_w"]
    arm = s["arm"]
    hw = s["hip_w"]
    j = {
        "hips": ((0, 0, hip_z), s["hip_r"]),
        "spine": ((0, 0, hip_z + torso * 0.5), s["belly_r"]),
        "chest": ((0, 0, chest_z), s["chest_r"]),
        "neck": ((0, 0, neck_z), s["neck_r"]),
        "head": ((0, s.get("head_fwd", 0), head_z), s["head_r"]),
        "head_top": ((0, s.get("head_fwd", 0), head_z + s["head_r"] * 0.8), s["head_r"] * 0.7),
    }
    for side, sx in (("L", 1), ("R", -1)):
        j[f"shoulder_{side}"] = ((sx * sw, 0, chest_z - 0.02), s["arm_r"] * 1.25)
        j[f"elbow_{side}"] = ((sx * (sw + arm * 0.25), 0, chest_z - arm * 0.5), s["arm_r"])
        j[f"hand_{side}"] = ((sx * (sw + arm * 0.32), -0.02, chest_z - arm * 0.95), s["hand_r"])
        j[f"hand_end_{side}"] = ((sx * (sw + arm * 0.34), -0.03, chest_z - arm * 1.12), s["hand_r"] * 0.8)
        j[f"hip_{side}"] = ((sx * hw, 0, hip_z - 0.05), s["leg_r"] * 1.2)
        j[f"knee_{side}"] = ((sx * hw * 1.1, -0.02, leg * 0.52), s["leg_r"])
        j[f"ankle_{side}"] = ((sx * hw * 1.15, 0, s["foot_r"]), s["foot_r"])
        j[f"toe_{side}"] = ((sx * hw * 1.2, -s["foot_len"], s["foot_r"] * 0.7), s["foot_r"] * 0.85)
    return j


EDGES = [
    ("hips", "spine"), ("spine", "chest"), ("chest", "neck"), ("neck", "head"), ("head", "head_top"),
]
for _s in ("L", "R"):
    EDGES += [
        ("chest", f"shoulder_{_s}"), (f"shoulder_{_s}", f"elbow_{_s}"), (f"elbow_{_s}", f"hand_{_s}"),
        (f"hand_{_s}", f"hand_end_{_s}"),
        ("hips", f"hip_{_s}"), (f"hip_{_s}", f"knee_{_s}"), (f"knee_{_s}", f"ankle_{_s}"), (f"ankle_{_s}", f"toe_{_s}"),
    ]

# bone name: (head joint, tail joint, parent)
BONES = {
    "hips": ("hips", "spine", None),
    "spine": ("spine", "chest", "hips"),
    "chest": ("chest", "neck", "spine"),
    "head": ("neck", "head_top", "chest"),
}
for _s in ("L", "R"):
    BONES.update({
        f"upperarm.{_s}": (f"shoulder_{_s}", f"elbow_{_s}", "chest"),
        f"forearm.{_s}": (f"elbow_{_s}", f"hand_{_s}", f"upperarm.{_s}"),
        f"hand.{_s}": (f"hand_{_s}", f"hand_end_{_s}", f"forearm.{_s}"),
        f"thigh.{_s}": (f"hip_{_s}", f"knee_{_s}", "hips"),
        f"shin.{_s}": (f"knee_{_s}", f"ankle_{_s}", f"thigh.{_s}"),
        f"foot.{_s}": (f"ankle_{_s}", f"toe_{_s}", f"shin.{_s}"),
    })

SPECS = {
    "lofi": dict(
        leg=0.95, torso=0.75, neck=0.22, head_r=0.34, head_fwd=-0.02,
        hip_r=0.36, belly_r=0.4, chest_r=0.44, neck_r=0.28, shoulder_w=0.42, arm=1.0, arm_r=0.17, hand_r=0.15,
        hip_w=0.2, leg_r=0.2, foot_r=0.13, foot_len=0.24,
        body="#f2f4fb", accent="#7aa2e3", shag=0.05,
        accent_bones=["hand.L", "hand.R", "foot.L", "foot.R"], face_mask=True,
        eyes=dict(r=0.085, spread=0.13, up=0.06, lid="#5f86cc", droop=0.55, pupil="#141a2e"),
        lips=dict(color="#5f86cc", w=0.17, y=-0.13),
        ears=dict(r=0.08, color="#7aa2e3"),
    ),
    "mossling": dict(
        leg=0.32, torso=0.38, neck=0.05, head_r=0.36, head_fwd=-0.03,
        hip_r=0.36, belly_r=0.42, chest_r=0.4, neck_r=0.32, shoulder_w=0.34, arm=0.36, arm_r=0.08, hand_r=0.08,
        hip_w=0.17, leg_r=0.11, foot_r=0.09, foot_len=0.13,
        body="#7fcf86", accent="#3f8f55", shag=0.025,
        accent_bones=["hand.L", "hand.R", "foot.L", "foot.R"], face_mask=False,
        eyes=dict(r=0.1, spread=0.15, up=0.04, lid=None, droop=0, pupil="#1b2a20"),
        leaf=dict(color="#4fae5e", size=0.32),
    ),
    "glimmerhorn": dict(
        leg=1.0, torso=0.6, neck=0.38, head_r=0.25, head_fwd=-0.08,
        hip_r=0.26, belly_r=0.28, chest_r=0.32, neck_r=0.13, shoulder_w=0.3, arm=0.85, arm_r=0.1, hand_r=0.09,
        hip_w=0.15, leg_r=0.12, foot_r=0.1, foot_len=0.14,
        body="#c9c3ee", accent="#7c74b8", shag=0.0,
        accent_bones=["hand.L", "hand.R", "foot.L", "foot.R"], face_mask=False,
        eyes=dict(r=0.06, spread=0.12, up=0.05, lid="#a79fdc", droop=0.25, pupil="#1d1b33"),
        snout=dict(color="#e9e5ff", len=0.2),
        ears=dict(r=0.07, color="#a79fdc", long=True),
        antlers=dict(color="#8fd8ff"),
    ),
}


# ---------------------------------------------------------------- helpers
def mat(name, hex_color, emissive=0.0):
    m = bpy.data.materials.new(name)
    c = tuple(int(hex_color[i:i + 2], 16) / 255 for i in (1, 3, 5))
    lin = tuple(x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*lin, 1)
    bsdf.inputs["Roughness"].default_value = 0.8
    if emissive:
        bsdf.inputs["Emission Color"].default_value = (*lin, 1)
        bsdf.inputs["Emission Strength"].default_value = emissive
    return m


def seg_dist(p, a, b):
    ab = b - a
    t = max(0.0, min(1.0, (p - a).dot(ab) / max(ab.length_squared, 1e-9)))
    return (p - (a + ab * t)).length


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.render.fps = FPS


def apply_all(obj):
    bpy.context.view_layer.objects.active = obj
    for m in list(obj.modifiers):
        bpy.ops.object.modifier_apply(modifier=m.name)


def add_part(prim, name, loc, scale=(1, 1, 1), rot=(0, 0, 0), material=None, **kw):
    getattr(bpy.ops.mesh, f"primitive_{prim}_add")(location=loc, rotation=rot, **kw)
    o = bpy.context.active_object
    o.name = name
    o.scale = scale
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    if material:
        o.data.materials.append(material)
    for p in o.data.polygons:
        p.use_smooth = True
    return o


# ---------------------------------------------------------------- build
def build(name, spec):
    reset()
    joints = biped(spec)
    names = list(joints)
    idx = {n: i for i, n in enumerate(names)}

    me = bpy.data.meshes.new(f"{name}_skel")
    me.from_pydata([joints[n][0] for n in names], [(idx[a], idx[b]) for a, b in EDGES], [])
    body = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(body)
    skin = body.modifiers.new("skin", "SKIN")
    skin.use_smooth_shade = True
    for i, n in enumerate(names):
        r = joints[n][1]
        me.skin_vertices[0].data[i].radius = (r, r)
        me.skin_vertices[0].data[i].use_root = n == "hips"
    body.modifiers.new("sub", "SUBSURF").levels = 2
    if spec["shag"]:
        tex = bpy.data.textures.new(f"{name}_shag", "CLOUDS")
        tex.noise_scale = 0.06
        disp = body.modifiers.new("shag", "DISPLACE")
        disp.texture = tex
        disp.strength = spec["shag"]
        disp.mid_level = 0.5
    apply_all(body)

    body_mat = mat(f"{name}_body", spec["body"])
    acc_mat = mat(f"{name}_accent", spec["accent"])
    me = body.data
    me.materials.append(body_mat)
    me.materials.append(acc_mat)

    bone_segs = {b: (Vector(joints[h][0]), Vector(joints[t][0])) for b, (h, t, _) in BONES.items()}
    head_c = Vector(joints["head"][0])
    head_r = joints["head"][1]
    for p in me.polygons:
        c = p.center
        nearest = min(bone_segs, key=lambda b: seg_dist(c, *bone_segs[b]))
        accent = nearest in spec["accent_bones"]
        if spec["face_mask"] and nearest == "head":
            d = c - head_c
            if d.y < -head_r * 0.45 and -head_r * 0.75 < d.z < head_r * 0.55 and abs(d.x) < head_r * 0.8:
                accent = True
        p.material_index = 1 if accent else 0
        p.use_smooth = not spec["shag"]

    # weights: inverse-distance to 3 nearest bones
    groups = {b: body.vertex_groups.new(name=b) for b in BONES}
    for v in me.vertices:
        ds = sorted(((seg_dist(v.co, *bone_segs[b]), b) for b in BONES))[:3]
        ws = [(1.0 / max(d, 1e-4) ** 4, b) for d, b in ds]
        tot = sum(w for w, _ in ws)
        for w, b in ws:
            groups[b].add([v.index], w / tot, "REPLACE")

    # rigid head parts
    parts = []
    e = spec.get("eyes")
    hz = head_c.z
    hy = head_c.y - head_r
    if e:
        white = mat(f"{name}_eye", "#fbfbff")
        pupil = mat(f"{name}_pupil", e["pupil"])
        lid = mat(f"{name}_lid", e["lid"]) if e["lid"] else None
        for sx in (1, -1):
            x = sx * e["spread"]
            z = hz + e["up"]
            parts.append(add_part("uv_sphere", "eye", (x, hy + e["r"] * 0.6, z), (1, 0.6, 1), material=white, radius=e["r"], segments=16, ring_count=10))
            parts.append(add_part("uv_sphere", "pupil", (x * 1.02, hy + e["r"] * 0.15, z - e["r"] * 0.15), (1, 0.4, 1), material=pupil, radius=e["r"] * 0.55, segments=12, ring_count=8))
            if lid:
                lid_obj = add_part("uv_sphere", "lid", (x, hy + e["r"] * 0.55, z + e["r"] * 0.05), (1.08, 0.66, 1.08), material=lid, radius=e["r"], segments=16, ring_count=10)
                bm = bmesh.new()
                bm.from_mesh(lid_obj.data)
                cut = e["r"] * (1 - 2 * e["droop"])
                bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.co.z < cut], context="VERTS")
                bm.to_mesh(lid_obj.data)
                bm.free()
                parts.append(lid_obj)
    if spec.get("lips"):
        l = spec["lips"]
        parts.append(add_part("uv_sphere", "lips", (0, hy + 0.02, hz + l["y"]), (1, 0.45, 0.32), material=mat(f"{name}_lips", l["color"]), radius=l["w"], segments=20, ring_count=10))
    if spec.get("ears"):
        er = spec["ears"]
        em = mat(f"{name}_ear", er["color"])
        for sx in (1, -1):
            if er.get("long"):
                parts.append(add_part("uv_sphere", "ear", (sx * head_r * 1.05, head_c.y + 0.02, hz + 0.12), (2.2, 0.5, 0.8), (0, sx * 0.5, 0), material=em, radius=er["r"], segments=12, ring_count=8))
            else:
                parts.append(add_part("uv_sphere", "ear", (sx * head_r * 0.98, head_c.y, hz + 0.02), (0.6, 1, 1), material=em, radius=er["r"], segments=12, ring_count=8))
    if spec.get("snout"):
        sn = spec["snout"]
        parts.append(add_part("uv_sphere", "snout", (0, hy - sn["len"] * 0.3, hz - 0.07), (0.75, 1.3, 0.65), material=mat(f"{name}_snout", sn["color"]), radius=sn["len"] * 0.6, segments=16, ring_count=10))
        parts.append(add_part("uv_sphere", "nose", (0, hy - sn["len"] * 0.95, hz - 0.03), material=mat(f"{name}_nose", "#2a2440"), radius=0.035, segments=10, ring_count=6))
    if spec.get("antlers"):
        am = mat(f"{name}_crystal", spec["antlers"]["color"], emissive=2.0)
        for sx in (1, -1):
            base = Vector((sx * head_r * 0.45, head_c.y, hz + head_r * 0.75))
            parts.append(add_part("cone", "antler", base + Vector((sx * 0.06, 0, 0.16)), rot=(0, sx * 0.35, 0), material=am, radius1=0.045, depth=0.36, vertices=6))
            parts.append(add_part("cone", "tine", base + Vector((sx * 0.16, -0.02, 0.2)), rot=(0, sx * 1.0, 0), material=am, radius1=0.03, depth=0.2, vertices=6))
            parts.append(add_part("cone", "tine", base + Vector((sx * 0.05, 0.05, 0.3)), rot=(-0.4, sx * 0.1, 0), material=am, radius1=0.025, depth=0.16, vertices=6))
    if spec.get("leaf"):
        lf = spec["leaf"]
        lm = mat(f"{name}_leaf", lf["color"])
        top = Vector((0, head_c.y, hz + head_r * 0.95))
        parts.append(add_part("cylinder", "stem", top + Vector((0, 0, 0.06)), material=lm, radius=0.025, depth=0.14, vertices=8))
        parts.append(add_part("uv_sphere", "leaf", top + Vector((0.12, 0, 0.17)), (1.4, 0.7, 0.18), (0, -0.5, 0.3), material=lm, radius=lf["size"] * 0.5, segments=16, ring_count=8))

    for p in parts:
        vg = p.vertex_groups.new(name="head")
        vg.add(list(range(len(p.data.vertices))), 1.0, "REPLACE")
    if parts:
        bpy.ops.object.select_all(action="DESELECT")
        for p in parts:
            p.select_set(True)
        body.select_set(True)
        bpy.context.view_layer.objects.active = body
        bpy.ops.object.join()

    # armature
    arm_data = bpy.data.armatures.new(f"{name}_rig")
    rig = bpy.data.objects.new(f"{name}_rig", arm_data)
    bpy.context.collection.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode="EDIT")
    for b, (h, t, _) in BONES.items():
        eb = arm_data.edit_bones.new(b)
        eb.head = joints[h][0]
        eb.tail = joints[t][0]
        eb.roll = 0
    for b, (_, _, parent) in BONES.items():
        if parent:
            arm_data.edit_bones[b].parent = arm_data.edit_bones[parent]
    bpy.ops.object.mode_set(mode="OBJECT")

    body.parent = rig
    mod = body.modifiers.new("rig", "ARMATURE")
    mod.object = rig

    animate(rig)
    return rig, body


# ---------------------------------------------------------------- animation
def world_rot(rig, bone, axis, angle):
    """Rotation about a world axis, expressed in the bone's rest space."""
    rest = rig.data.bones[bone].matrix_local.to_quaternion()
    q = Quaternion(Vector(axis), angle)
    return rest.inverted() @ q @ rest


def key_pose(rig, frame, pose, hips_z=0.0, hips_y=0.0, hips_x=0.0):
    for pb in rig.pose.bones:
        pb.rotation_mode = "QUATERNION"
        q = Quaternion()
        for axis, angle in pose.get(pb.name, []):
            q = world_rot(rig, pb.name, axis, angle) @ q
        pb.rotation_quaternion = q
        pb.keyframe_insert("rotation_quaternion", frame=frame)
    hp = rig.pose.bones["hips"]
    hp.location = (0, 0, 0)
    rest = rig.data.bones["hips"].matrix_local.to_quaternion()
    hp.location = rest.inverted() @ Vector((hips_x, hips_y, hips_z))
    hp.keyframe_insert("location", frame=frame)


X, Y, Z = (1, 0, 0), (0, 1, 0), (0, 0, 1)
R = math.radians


def gait(rig, frames, swing, knee, arm_swing, bob, lean):
    n = 8
    for i in range(n + 1):
        f = 1 + frames * i / n
        ph = 2 * math.pi * i / n
        s = math.sin(ph)
        pose = {
            "thigh.L": [(X, -R(swing) * s)],
            "thigh.R": [(X, R(swing) * s)],
            "shin.L": [(X, R(knee) * max(0, math.sin(ph + 1.2)))],
            "shin.R": [(X, R(knee) * max(0, math.sin(ph + 1.2 + math.pi)))],
            "upperarm.L": [(X, R(arm_swing) * s)],
            "upperarm.R": [(X, -R(arm_swing) * s)],
            "forearm.L": [(X, -R(arm_swing * 0.6))],
            "forearm.R": [(X, -R(arm_swing * 0.6))],
            "spine": [(X, -R(lean)), (Z, R(4) * s)],
            "head": [(X, R(lean * 0.6))],
        }
        key_pose(rig, f, pose, hips_z=-bob * abs(math.cos(ph)))


def make_action(rig, name, fn):
    act = bpy.data.actions.new(name)
    act.use_fake_user = True
    rig.animation_data_create()
    rig.animation_data.action = act
    fn()
    track = rig.animation_data.nla_tracks.new()
    track.name = name
    strip = track.strips.new(name, int(act.frame_range[0]), act)
    strip.name = name
    rig.animation_data.action = None


def animate(rig):
    def idle():
        for i in range(5):
            f = 1 + 12 * i
            s = math.sin(i * math.pi / 2)
            key_pose(rig, f, {
                "chest": [(X, R(-3) * s)],
                "head": [(Y, R(3) * s), (X, R(2) * s)],
                "upperarm.L": [(Y, R(-6) + R(3) * s)],
                "upperarm.R": [(Y, R(6) - R(3) * s)],
            }, hips_z=-0.012 * (1 + s))

    def attack():
        poses = [
            (1, {}),
            (8, {"chest": [(Z, R(-25))], "upperarm.R": [(X, R(60)), (Y, R(40))], "forearm.R": [(X, R(-50))]}),
            (13, {"chest": [(Z, R(30)), (X, R(-10))], "upperarm.R": [(X, R(-85))], "forearm.R": [(X, R(-10))]}),
            (20, {"chest": [(Z, R(10))], "upperarm.R": [(X, R(-30))]}),
            (26, {}),
        ]
        for f, p in poses:
            key_pose(rig, f, p, hips_z=-0.04 if 8 <= f <= 13 else 0)

    make_action(rig, "Idle", idle)
    make_action(rig, "Walk", lambda: gait(rig, 32, 28, 40, 22, 0.04, 4))
    make_action(rig, "Run", lambda: gait(rig, 18, 45, 70, 45, 0.08, 14))
    make_action(rig, "Attack", attack)
    for name, fn in EMOTES.items():
        make_action(rig, f"Emote_{name}", lambda fn=fn: fn(rig))


# ---------------------------------------------------------------- emotes
# Axis cheat sheet (world space, character faces -Y):
#   arms hang along -Z. Forward raise: X negative. Sideways raise: left (+x) Y negative, right Y positive.
#   lean back / look up: X negative. Knee bend: thigh X negative, shin X positive.
def seq(rig, keys):
    for f, pose, *hips in keys:
        hz, hx = (hips + [0, 0])[:2]
        key_pose(rig, f, pose, hips_z=hz, hips_x=hx)


def arms_out(a):
    return {"upperarm.L": [(Y, R(-a))], "upperarm.R": [(Y, R(a))]}


# Emotes keep the arms in front of / close to the body: AI-sculpted yetis wear fur coats fused to
# their arms, so big sideways or overhead arm swings stretch the coat. Hips, legs, chest and head
# carry the energy instead.
def emote_flex(rig):
    flex = {"upperarm.L": [(Y, R(-40)), (X, R(-25))], "upperarm.R": [(Y, R(40)), (X, R(-25))],
            "forearm.L": [(X, R(-110))], "forearm.R": [(X, R(-110))], "chest": [(X, R(-10))], "head": [(X, R(-12))]}
    seq(rig, [(1, {}), (8, flex, -0.06), (14, flex, 0.02), (20, flex, -0.06), (26, flex, 0.02), (32, flex, -0.06), (44, flex), (54, {})])


def emote_chestbeat(rig):
    def beat(l_hit):
        return {
            "upperarm.L": [(X, R(-60 if l_hit else -35)), (Z, R(-20))],
            "upperarm.R": [(X, R(-35 if l_hit else -60)), (Z, R(20))],
            "forearm.L": [(X, R(-70)), (Z, R(-40))],
            "forearm.R": [(X, R(-70)), (Z, R(40))],
            "chest": [(X, R(-6))],
        }
    keys = [(1, {})] + [(5 + i * 5, beat(i % 2 == 0), -0.04 if i % 2 else 0) for i in range(8)]
    roar = {"chest": [(X, R(-18))], "head": [(X, R(-30))], "upperarm.L": [(X, R(-30))], "upperarm.R": [(X, R(-30))]}
    seq(rig, keys + [(50, roar), (58, roar), (68, {})])


def emote_dab(rig):
    dab = {
        "upperarm.L": [(X, R(-55)), (Z, R(-15))],
        "forearm.L": [(Z, R(-60)), (X, R(-30))],
        "upperarm.R": [(Y, R(45)), (X, R(-25))],
        "head": [(X, R(15)), (Z, R(-15))],
        "chest": [(Z, R(-15)), (X, R(10))],
    }
    seq(rig, [(1, {}), (6, dab, -0.06), (30, dab, -0.06), (40, {})])


def emote_victory(rig):
    up = {"upperarm.R": [(X, R(-75))], "forearm.R": [(X, R(-70))], "head": [(X, R(-15))], "chest": [(X, R(-8))]}
    pump = {"upperarm.R": [(X, R(-55))], "forearm.R": [(X, R(-100))]}
    keys = [(1, {})]
    for i in range(3):
        keys += [(6 + i * 12, up, 0.16), (12 + i * 12, pump, 0.0)]
    seq(rig, keys + [(46, up, 0.1), (56, {})])


def emote_wave(rig):
    base = {"upperarm.R": [(X, R(-70)), (Y, R(30))], "head": [(Z, R(10))]}
    keys = [(1, {})]
    for i in range(6):
        keys.append((6 + i * 6, {**base, "forearm.R": [(X, R(-60)), (Z, R(30 if i % 2 else -25))]}))
    seq(rig, keys + [(48, {})])


def emote_spin(rig):
    hug = {"upperarm.L": [(X, R(-30))], "upperarm.R": [(X, R(-30))], "forearm.L": [(X, R(-60))], "forearm.R": [(X, R(-60))]}
    keys = [(1, {}), (5, hug, -0.08)]
    for i in range(1, 5):
        keys.append((5 + i * 5, {**hug, "hips": [(Z, R(90 * i))]}, 0.2 if i in (2, 3) else 0.05))
    pose = {"upperarm.R": [(X, R(-60))], "forearm.R": [(X, R(-50))], "chest": [(X, R(-8))], "head": [(X, R(-12))]}
    seq(rig, keys + [(30, pose, -0.06), (42, pose), (50, {})])


def emote_roar(rig):
    roar = {"chest": [(X, R(-22))], "head": [(X, R(-30))], "upperarm.L": [(X, R(-35)), (Y, R(-25))],
            "upperarm.R": [(X, R(-35)), (Y, R(25))], "forearm.L": [(X, R(-50))], "forearm.R": [(X, R(-50))]}
    keys = [(1, {}), (8, roar, -0.06)]
    for i in range(6):
        keys.append((12 + i * 4, {**roar, "head": [(X, R(-30)), (Z, R(7 if i % 2 else -7))]}, -0.06))
    seq(rig, keys + [(44, roar), (54, {})])


def emote_floss(rig):
    def pose(side):
        return {
            "upperarm.L": [(Y, R(18 * side)), (X, R(-22 * side))],
            "upperarm.R": [(Y, R(18 * side)), (X, R(22 * side))],
            "hips": [(Z, R(-10 * side))],
            "chest": [(Z, R(6 * side))],
        }
    keys = [(1, {})] + [(4 + i * 5, pose(1 if i % 2 else -1), 0, 0.07 * (-1 if i % 2 else 1)) for i in range(10)]
    seq(rig, keys + [(60, {})])


def emote_salute(rig):
    salute = {"upperarm.R": [(X, R(-55)), (Y, R(35))], "forearm.R": [(X, R(-100)), (Z, R(40))], "chest": [(X, R(-6))], "head": [(X, R(-6))]}
    seq(rig, [(1, {}), (6, salute, 0.03), (30, salute), (34, {"upperarm.R": [(X, R(-20))]}), (42, {})])


def emote_groove(rig):
    def bounce(i):
        down = i % 2 == 0
        side = 1 if (i // 2) % 2 else -1
        return {
            "thigh.L": [(X, R(-22 if down else -5))], "thigh.R": [(X, R(-22 if down else -5))],
            "shin.L": [(X, R(40 if down else 8))], "shin.R": [(X, R(40 if down else 8))],
            "upperarm.L": [(X, R(-30 * side))], "upperarm.R": [(X, R(30 * side))],
            "forearm.L": [(X, R(-80))], "forearm.R": [(X, R(-80))],
            "head": [(Z, R(8 * side)), (X, R(6 if down else -4))],
            "chest": [(Z, R(6 * side))],
        }
    keys = [(1, {})] + [(4 + i * 5, bounce(i), -0.1 if i % 2 == 0 else 0) for i in range(10)]
    seq(rig, keys + [(60, {})])


EMOTES = {
    "Flex": emote_flex,
    "ChestBeat": emote_chestbeat,
    "Dab": emote_dab,
    "Victory": emote_victory,
    "Wave": emote_wave,
    "Spin": emote_spin,
    "Roar": emote_roar,
    "Floss": emote_floss,
    "Salute": emote_salute,
    "Groove": emote_groove,
}


def export(rig, body, path):
    bpy.ops.object.select_all(action="DESELECT")
    rig.select_set(True)
    body.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=str(path),
        export_format="GLB",
        use_selection=True,
        export_animations=True,
        export_animation_mode="NLA_TRACKS",
        export_apply=False,
    )


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    out = Path(argv[0] if argv else "public/models")
    out.mkdir(parents=True, exist_ok=True)
    names = argv[1:] or list(SPECS)
    for n in names:
        rig, body = build(n, SPECS[n])
        export(rig, body, out / f"{n}.glb")
        print(f"EXPORTED {n} verts={len(body.data.vertices)}")


if __name__ == "__main__" and "make_creatures" in " ".join(sys.argv):
    main()
