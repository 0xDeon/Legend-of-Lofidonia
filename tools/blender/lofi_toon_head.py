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
EX, EZ = 0.074, 0.045   # eye centre offset
ell("face", (0, -0.045, 0.005), (0.195, 0.07, 0.16), BLUE, seg=64)          # flat face plate
ell("muzzle", (0, -0.075, -0.085), (0.165, 0.05, 0.07), BLUE, seg=48)        # muzzle behind the lips
ell("bridge", (0, -0.1, 0.02), (0.022, 0.025, 0.05), BLUE)                      # snout bridge between the eyes
ell("nose", (0, -0.13, -0.025), (0.046, 0.032, 0.03), BLUE)
for sx in (-1, 1):
    ell("nostril", (sx * 0.019, -0.159, -0.032), (0.009, 0.005, 0.007), INK, seg=16)

# ---- eyes: wide whites set into the face, black pupils glancing to the side, heavy blue upper lids ----
for sx in (-1, 1):
    cx = sx * EX
    ell("eye", (cx, -0.105, EZ), (0.072, 0.03, 0.058), WHITE)
    ell("pupil", (cx + 0.012, -0.132, EZ - 0.012), (0.037, 0.006, 0.037), INK, seg=24)
    ell("glint", (cx + 0.026, -0.138, EZ - 0.002), (0.008, 0.002, 0.008), WHITE, seg=12)
    ell("lid", (cx, -0.104, EZ), (0.077, 0.034, 0.063), LID, cut=("above", -0.12))
    ell("lid_lo", (cx, -0.103, EZ), (0.075, 0.033, 0.061), LID, cut=("below", -0.78))

def ink_arc(points, thick=0.0035):
    cu = bpy.data.curves.new("arc", "CURVE")
    cu.dimensions = "3D"
    cu.bevel_depth = thick
    cu.bevel_resolution = 2
    sp = cu.splines.new("BEZIER")
    sp.bezier_points.add(len(points) - 1)
    for bp, co in zip(sp.bezier_points, points):
        bp.co = co
        bp.handle_left_type = bp.handle_right_type = "AUTO"
    o = bpy.data.objects.new("arc", cu)
    bpy.context.collection.objects.link(o)
    bpy.context.view_layer.objects.active = o
    bpy.ops.object.select_all(action="DESELECT")
    o.select_set(True)
    bpy.ops.object.convert(target="MESH")
    o = bpy.context.object
    o.data.materials.append(INK)
    parts.append(o)


for sx in (-1, 1):
    cx = sx * EX
    for k, lift in enumerate((0.008, 0.02)):   # folds hugging the top of the lid
        w = 0.074 - k * 0.012
        ink_arc([(cx - w, -0.112, EZ + 0.028 + lift), (cx - w * 0.45, -0.122, EZ + 0.06 + lift), (cx + w * 0.45, -0.122, EZ + 0.062 + lift), (cx + w, -0.112, EZ + 0.03 + lift)])
    for k, drop in enumerate((0.0, 0.014)):     # bags under the eye
        w = 0.055 - k * 0.012
        ink_arc([(cx - w, -0.112, EZ - 0.064 - drop), (cx, -0.12, EZ - 0.076 - drop), (cx + w, -0.112, EZ - 0.062 - drop)], 0.003)

# ---- lips: wide and flat (thin slabs), lower lip a little fuller and darker; grey chin ----
# Pepe lips: long thin upper lip, big droopy lower lip, wider than the face
ell("lip_up", (0, -0.135, -0.075), (0.15, 0.03, 0.017), BLUE)
ell("lip_lo", (0, -0.128, -0.102), (0.135, 0.036, 0.029), BLUE_D)
ink_arc([(-0.14, -0.15, -0.089), (-0.075, -0.162, -0.091), (0.0, -0.165, -0.092), (0.075, -0.162, -0.091), (0.14, -0.15, -0.088)], 0.004)
ell("chin", (0, -0.085, -0.15), (0.12, 0.04, 0.04), GREY)

# ---- ears and horns ----
for sx in (-1, 1):
    ell("ear", (sx * 0.215, -0.02, 0.02), (0.03, 0.045, 0.058), BLUE)
    ell("ear_in", (sx * 0.23, -0.04, 0.02), (0.016, 0.016, 0.036), BLUE_D, seg=20)
    bpy.ops.mesh.primitive_cone_add(vertices=16, radius1=0.028, radius2=0.004, depth=0.075)
    h = bpy.context.object
    h.location = (sx * 0.115, -0.02, 0.205)
    h.rotation_euler = (math.radians(-10), math.radians(sx * 22), 0)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=False)
    for f in h.data.polygons:
        f.use_smooth = True
    h.data.materials.append(HORN)
    parts.append(h)

# ---- fur mane (white, shaggy): crown and back, fringe over the brow, cheek ruffs, beard ----
def tuft(base, direction, length, width, depth, material=FUR):
    """Flat teardrop tuft pointing along `direction` (in the XZ plane, slightly forward)."""
    bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=10, radius=1)
    o = bpy.context.object
    d = Vector(direction).normalized()
    side = d.cross(Vector((0, 1, 0))).normalized()
    fwd = side.cross(d).normalized()
    for v in o.data.vertices:
        t = (v.co.z + 1) / 2                      # 0 at base, 1 at tip
        taper = (1 - t) ** 0.8
        v.co = Vector(base) + d * (t * length) + side * (v.co.x * width * taper) + fwd * (v.co.y * depth * taper)
    bm_ = bmesh.new()
    bm_.from_mesh(o.data)
    bmesh.ops.recalc_face_normals(bm_, faces=bm_.faces)
    bm_.to_mesh(o.data)
    bm_.free()
    for f in o.data.polygons:
        f.use_smooth = True
    o.data.materials.append(material)
    parts.append(o)
    return o


ring = []
n = 40
for i in range(n):
    a = 2 * math.pi * i / n
    c, s_ = math.cos(a), math.sin(a)
    bottom = max(0.0, -s_)
    rx, rz = 0.175, 0.15 + bottom * 0.06             # beard sits lower
    base = (c * rx, -0.035 - bottom * 0.03, 0.005 + s_ * rz)
    length = 0.045 + bottom * 0.04 + random.uniform(0, 0.02)
    tilt = Vector((c, 0, s_ - 0.25 * bottom - 0.15 * abs(c)))
    tuft(base, tilt, length, 0.042 + random.uniform(0, 0.01), 0.022)
# fringe over the brow: tufts pointing up and slightly forward, dip in the middle
for i in range(7):
    x = -0.15 + i * 0.05
    tuft((x, -0.06, 0.12 - (0.01 if abs(x) < 0.03 else 0)), (x * 0.8, -0.2, 1), 0.04 + random.uniform(0, 0.015), 0.038, 0.02)

# ---- skull: lumpy and uneven, not an oval. Flat back, squarish top, wide jaw, one side fuller ----
crown = ell("crown", (0, 0.05, 0.0), (1, 1, 1), FUR, seg=64)
for v in crown.data.vertices:
    x, y, z = v.co.x - 0, v.co.y - 0.05, v.co.z
    # unit sphere coords -> squarish block: push toward a superellipse
    def sq(c):
        return math.copysign(abs(c) ** 0.6, c)
    x, y, z = sq(x), sq(y), sq(z)
    w = 0.19 + 0.025 * max(0, -z)                    # wider toward the jaw
    w += 0.012 if x > 0 else 0                        # uneven sides
    d = 0.13 if y > 0 else 0.1                        # back flattened, less deep than wide
    h = 0.17 - 0.02 * max(0, y)                       # crown slopes down toward the back
    nx = x * w
    ny = y * d * (0.8 if y > 0 and z > 0.2 else 1.0)  # flat-ish back of the head
    nz = z * h - 0.015 * abs(x)                       # top dips toward the sides
    v.co = Vector((nx, 0.05 + ny, nz))
tex = bpy.data.textures.new("crown_n", "CLOUDS")
tex.noise_scale = 0.06
dm = crown.modifiers.new("d", "DISPLACE")
dm.texture = tex
dm.strength = 0.03
dm.mid_level = 0.5
bpy.context.view_layer.objects.active = crown
bpy.ops.object.modifier_apply(modifier="d")

# scribbly zig-zag fur all over the skull so the silhouette is jagged from every angle
bmc = bmesh.new()
bmc.from_mesh(crown.data)
bmc.faces.ensure_lookup_table()
faces = list(bmc.faces)
random.shuffle(faces)
made = 0
for f in faces:
    c = f.calc_center_median()
    nrm = f.normal
    if nrm.y < -0.4 and c.z > -0.12:                  # leave the face front alone
        continue
    if made >= 110:
        break
    direction = nrm * 1.4 + Vector((0, 0.1, -0.35))   # stick out, drooping slightly
    tuft(tuple(c - nrm * 0.005), tuple(direction), 0.03 + random.uniform(0, 0.035), 0.03 + random.uniform(0, 0.012), 0.012)
    made += 1
bmc.free()
bpy.ops.object.select_all(action="SELECT")
bpy.ops.export_scene.gltf(filepath=out, export_format="GLB", use_selection=True, export_animations=False)
print("TOONHEAD", out, len(parts))
