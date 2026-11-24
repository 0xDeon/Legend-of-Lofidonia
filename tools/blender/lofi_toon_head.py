"""Lofi head, cartoon style: blended (metaball) sculpt for the face and fur mane, separate eyes, lids, lips.

blender -b --factory-startup -P tools/blender/lofi_toon_head.py -- OUT.glb
Head centred at the origin, ~0.5 m wide with fur, facing -Y (glTF +Z). Each part has a flat colour material
named lofi_*; the game draws them with cel shading and a black outline.
"""
import math
import random
import sys

import bmesh
import bpy
from mathutils import Vector

out = sys.argv[sys.argv.index("--") + 1]
random.seed(3)
bpy.ops.wm.read_factory_settings(use_empty=True)


def srgb(h):
    h = h.lstrip("#")
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c]


MATS = {}


def mat(name, hexcol):
    if name not in MATS:
        m = bpy.data.materials.new(name)
        m.use_nodes = True
        b = m.node_tree.nodes["Principled BSDF"]
        b.inputs["Base Color"].default_value = (*srgb(hexcol), 1)
        b.inputs["Roughness"].default_value = 1
        MATS[name] = m
    return MATS[name]


BLUE = mat("lofi_blue", "#5b87cf")
BLUE_D = mat("lofi_blue_dark", "#3f69b4")
LID = mat("lofi_lid", "#4a76c2")
GREY = mat("lofi_grey", "#c3c7d1")
WHITE = mat("lofi_white", "#ffffff")
INK = mat("lofi_ink", "#12141c")
FUR = mat("lofi_furtoon", "#f2f5fb")
HORN = mat("lofi_horn", "#4d7cc8")

parts = []


def meta(name, elements, material, res=0.012, thresh=0.6, displace=0.0):
    mb = bpy.data.metaballs.new(name)
    mb.resolution = res
    mb.render_resolution = res
    mb.threshold = thresh
    for co, size, *rest in elements:
        e = mb.elements.new(type="ELLIPSOID")
        e.co = co
        e.radius = 1.0
        e.size_x, e.size_y, e.size_z = size
        e.stiffness = rest[0] if rest else 2.0
    o = bpy.data.objects.new(name, mb)
    bpy.context.collection.objects.link(o)
    bpy.context.view_layer.objects.active = o
    bpy.ops.object.select_all(action="DESELECT")
    o.select_set(True)
    bpy.ops.object.convert(target="MESH")
    o = bpy.context.object
    o.name = name
    if displace:
        tex = bpy.data.textures.new(name + "_n", "CLOUDS")
        tex.noise_scale = 0.025
        tex.noise_depth = 1
        d = o.modifiers.new("d", "DISPLACE")
        d.texture = tex
        d.strength = displace
        d.mid_level = 0.5
        bpy.ops.object.modifier_apply(modifier="d")
    bm = bmesh.new()
    bm.from_mesh(o.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(o.data)
    bm.free()
    o.data.materials.clear()
    o.data.materials.append(material)
    for f in o.data.polygons:
        f.use_smooth = True
    parts.append(o)
    return o


def ell(name, c, r, material, cut=None, seg=32):
    """Ellipsoid; cut=('above', z) keeps only the part above local z (lids)."""
    bpy.ops.mesh.primitive_uv_sphere_add(segments=seg, ring_count=seg // 2, radius=1)
    o = bpy.context.object
    o.name = name
    bm = bmesh.new()
    bm.from_mesh(o.data)
    if cut:
        bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=(0, 0, cut[1]), plane_no=(0, 0, 1),
                               clear_inner=cut[0] == "above", clear_outer=cut[0] == "below")
    bmesh.ops.scale(bm, vec=r, verts=bm.verts)
    bmesh.ops.translate(bm, vec=c, verts=bm.verts)
    bm.to_mesh(o.data)
    bm.free()
    for f in o.data.polygons:
        f.use_smooth = True
    o.data.materials.append(material)
    parts.append(o)
    return o


# ---- face sculpt (blue): eye domes, brow, cheeks, nose and muzzle blended into one surface ----
EX, EZ = 0.088, 0.05   # eye centre offset
ell("face", (0, -0.045, 0.005), (0.195, 0.07, 0.16), BLUE, seg=64)          # flat face plate
ell("brow", (0, -0.075, 0.095), (0.18, 0.04, 0.04), BLUE, seg=48)            # brow over the eyes
ell("muzzle", (0, -0.075, -0.085), (0.165, 0.05, 0.07), BLUE, seg=48)        # muzzle behind the lips
ell("nose", (0, -0.135, -0.015), (0.04, 0.024, 0.027), BLUE)
for sx in (-1, 1):
    ell("nostril", (sx * 0.017, -0.156, -0.02), (0.008, 0.004, 0.006), INK, seg=16)

# ---- eyes: wide whites set into the face, black pupils glancing to the side, heavy blue upper lids ----
for sx in (-1, 1):
    cx = sx * EX
    ell("eye", (cx, -0.105, EZ), (0.068, 0.028, 0.052), WHITE)
    ell("pupil", (cx + 0.016, -0.13, EZ - 0.01), (0.029, 0.006, 0.031), INK, seg=24)
    ell("glint", (cx + 0.027, -0.136, EZ + 0.004), (0.007, 0.002, 0.007), WHITE, seg=12)
    ell("lid", (cx, -0.104, EZ), (0.073, 0.032, 0.057), LID, cut=("above", 0.0))
    ell("lid_lo", (cx, -0.103, EZ), (0.071, 0.031, 0.055), LID, cut=("below", -0.72))

# ---- lips: wide and flat (thin slabs), lower lip a little fuller and darker; grey chin ----
ell("lip_up", (0, -0.13, -0.068), (0.155, 0.03, 0.026), BLUE)
ell("lip_lo", (0, -0.124, -0.104), (0.145, 0.034, 0.033), BLUE_D)
ell("chin", (0, -0.1, -0.148), (0.11, 0.04, 0.042), GREY)

# ---- ears and horns ----
for sx in (-1, 1):
    ell("ear", (sx * 0.215, -0.02, 0.02), (0.03, 0.045, 0.058), BLUE)
    ell("ear_in", (sx * 0.23, -0.04, 0.02), (0.016, 0.016, 0.036), BLUE_D, seg=20)
    bpy.ops.mesh.primitive_cone_add(vertices=16, radius1=0.028, radius2=0.004, depth=0.075)
    h = bpy.context.object
    h.location = (sx * 0.1, 0.0, 0.17)
    h.rotation_euler = (math.radians(-10), math.radians(sx * 22), 0)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=False)
    for f in h.data.polygons:
        f.use_smooth = True
    h.data.materials.append(HORN)
    parts.append(h)

# ---- fur mane (white, shaggy): crown and back, fringe over the brow, cheek ruffs, beard ----
els = []
for i in range(9):  # thin spiky fringe over the brow
    x = -0.18 + i * 0.045
    els.append(((x, -0.055 + abs(x) * 0.12, 0.13 + (0.012 if abs(x) > 0.06 else -0.004)), (0.035, 0.035, 0.04)))
for sx in (-1, 1):
    for k in range(6):  # cheek fringe down the sides of the face
        els.append(((sx * (0.19 - k * 0.012), -0.04 - k * 0.006, 0.06 - k * 0.045), (0.035, 0.04, 0.045)))
for i in range(9):  # beard under the chin
    x = -0.15 + i * 0.0375
    els.append(((x, -0.07, -0.19 - (0.02 if i % 2 else 0)), (0.032, 0.04, 0.045)))
meta("fur", els, FUR, res=0.007, displace=0.016)
crown = ell("crown", (0, 0.07, 0.01), (0.215, 0.15, 0.19), FUR, seg=96)
tex = bpy.data.textures.new("crown_n", "CLOUDS")
tex.noise_scale = 0.018
dm = crown.modifiers.new("d", "DISPLACE")
dm.texture = tex
dm.strength = 0.02
dm.mid_level = 0.5
bpy.context.view_layer.objects.active = crown
bpy.ops.object.modifier_apply(modifier="d")

bpy.ops.object.select_all(action="SELECT")
bpy.ops.export_scene.gltf(filepath=out, export_format="GLB", use_selection=True, export_animations=False)
print("TOONHEAD", out, len(parts))
