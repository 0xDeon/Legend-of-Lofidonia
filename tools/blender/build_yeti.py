"""Build a stylized yeti hero on the CC0 Quaternius Universal Base Character.

blender -b --factory-startup -P tools/blender/build_yeti.py -- HERO_ID OUT.glb [--blend OUT.blend] [--clumps N]

The skeleton is never modified, so every Universal Animation Library clip plays on the result.
Fur clumps and gear copy skin weights from the body, so they deform with it instead of stretching.
"""
import math
import random
import sys
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

sys.path.append(str(Path(__file__).parent))
from yeti_specs import HEROES  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
BASE = ROOT / "assets" / "quaternius" / "ubc" / "Superhero_Male_FullBody.gltf"

HAND_BONES = ("hand_", "index_", "middle_", "pinky_", "ring_", "thumb_")
FOOT_BONES = ("foot_", "ball_")


# ------------------------------------------------------------------ colour helpers
def lin(h):
    c = [int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c]


def material(name, hex_color, rough=0.6, metal=0.0, emit=0.0, vcol=False):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    b = nt.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*lin(hex_color), 1)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    if emit:
        b.inputs["Emission Color"].default_value = (*lin(hex_color), 1)
        b.inputs["Emission Strength"].default_value = emit
    if vcol:
        attr = nt.nodes.new("ShaderNodeVertexColor")
        attr.layer_name = "Col"
        mix = nt.nodes.new("ShaderNodeMix")
        mix.data_type = "RGBA"
        mix.blend_type = "MULTIPLY"
        mix.inputs["Factor"].default_value = 1.0
        mix.inputs[6].default_value = (*lin(hex_color), 1)
        nt.links.new(attr.outputs["Color"], mix.inputs[7])
        nt.links.new(mix.outputs[2], b.inputs["Base Color"])
    return m


# ------------------------------------------------------------------ base
def load():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.render.fps = 30
    bpy.ops.import_scene.gltf(filepath=str(BASE))
    rig = next(o for o in bpy.context.scene.objects if o.type == "ARMATURE")
    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    body = max(meshes, key=lambda o: len(o.data.vertices))
    return rig, body, [m for m in meshes if m is not body]


def weights_of(body):
    names = {g.index: g.name for g in body.vertex_groups}
    out = []
    for v in body.data.vertices:
        out.append({names[g.group]: g.weight for g in v.groups if g.weight > 0.001})
    return out


def main_bone(w):
    return max(w, key=w.get) if w else ""


def tint_skin(body, hex_color):
    """Recolour the bare skin texture to the yeti skin colour, keeping its painted shading."""
    for slot in body.material_slots:
        m = slot.material
        if not m or not m.use_nodes:
            continue
        for n in m.node_tree.nodes:
            if n.type == "TEX_IMAGE" and n.image and "BaseColor" not in n.image.name and "Normal" not in n.image.name \
                    and "Roughness" not in n.image.name and n.image.colorspace_settings.name == "sRGB":
                img = n.image
                px = list(img.pixels)
                tr, tg, tb = [int(hex_color[i:i + 2], 16) / 255 for i in (1, 3, 5)]
                for i in range(0, len(px), 4):
                    lum = 0.3 * px[i] + 0.59 * px[i + 1] + 0.11 * px[i + 2]
                    k = 0.55 + lum * 0.9
                    px[i], px[i + 1], px[i + 2] = min(1, tr * k), min(1, tg * k), min(1, tb * k)
                img.pixels = px
                img.pack()


def bulk(body, rig, amount):
    """Push upper-body skin outward from its bone axis: broader chest, shoulders and arms."""
    if amount <= 1.0:
        return
    w_all = weights_of(body)
    bones = {b.name: (rig.matrix_world @ b.head_local, rig.matrix_world @ b.tail_local) for b in rig.data.bones}
    targets = ("spine_02", "spine_03", "clavicle_", "upperarm_", "lowerarm_", "neck_01")
    inv = body.matrix_world.inverted()
    for v, w in zip(body.data.vertices, w_all):
        mb = main_bone(w)
        if not mb.startswith(targets):
            continue
        p = body.matrix_world @ v.co
        h, t = bones[mb]
        ax = t - h
        k = max(0.0, min(1.0, (p - h).dot(ax) / max(ax.length_squared, 1e-9)))
        c = h + ax * k
        v.co = inv @ (c + (p - c) * amount)


# ------------------------------------------------------------------ face
# Landmarks of the Universal Base Character head in its T-pose (metres, world space).
NOSE = Vector((0.0, -0.115, 1.657))
BROW_Z = 1.725
MOUTH_Z = 1.62
CHIN_Z = 1.59


def _fall(d, r):
    return max(0.0, 1.0 - (d / r) ** 2) ** 1.5


def yeti_face(body, rig, extras):
    """Sculpt the human head into a yeti face: heavy brow, jutting muzzle, broad flat nose, wide mouth."""
    w = weights_of(body)
    mw = body.matrix_world
    inv = mw.inverted()
    for i, v in enumerate(body.data.vertices):
        if main_bone(w[i]) not in ("Head", "neck_01"):
            continue
        p = mw @ v.co
        if p.y > -0.02:
            continue
        q = p.copy()
        # brow ridge
        f = _fall(abs(p.z - BROW_Z), 0.022) * _fall(abs(p.x), 0.08)
        q.y -= 0.02 * f
        q.z -= 0.004 * f
        # muzzle
        d = Vector((p.x / 0.058, (p.y + 0.09) / 0.06, (p.z - (MOUTH_Z + 0.015)) / 0.045)).length
        f = _fall(d, 1.0)
        q.y -= 0.024 * f
        q.x *= 1 + 0.22 * f
        # broad flat nose
        f = _fall((p - NOSE).length, 0.032)
        q.y += 0.01 * f
        q.x *= 1 + 0.55 * f
        q.z -= 0.004 * f
        # wide flat lips
        f = _fall(abs(p.z - MOUTH_Z), 0.016) * _fall(abs(p.x), 0.06)
        q.x *= 1 + 0.3 * f
        # wider jaw
        if p.z < MOUTH_Z:
            f = _fall(abs(p.z - CHIN_Z), 0.04)
            q.x *= 1 + 0.12 * f
            q.y -= 0.006 * f
        v.co = inv @ q
    for e in list(extras):
        bpy.data.objects.remove(e, do_unlink=True)


def face_bare(co_world):
    """The yeti 'mask': eyes, nose and muzzle stay bare; the rest of the head is furred."""
    if co_world.y > -0.05:
        return False
    if not (CHIN_Z + 0.008 < co_world.z < BROW_Z + 0.004):
        return False
    d = Vector((co_world.x / 0.088, (co_world.y + 0.072) / 0.075, (co_world.z - 1.668) / 0.098)).length
    return d < 1.0 or (co_world.y < -0.06 and abs(co_world.x) < 0.07 and CHIN_Z < co_world.z < BROW_Z)


def _ellipsoid(name, mat_, loc, scale, segs=24, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=segs, ring_count=segs // 2, radius=1, location=loc, rotation=rot)
    o = bpy.context.active_object
    o.name = name
    o.scale = scale
    o.data.materials.append(mat_)
    o.modifiers.new("smooth", "SUBSURF").levels = 2
    return o


def cartoon_face(body, rig, spec):
    """Stylized yeti face (Lofi-inspired) built from clean shapes, rigid to the head bone."""
    pal = spec["palette"]
    skin = material("face_skin", pal["skin"], 0.55)
    light = material("muzzle", pal.get("muzzle", pal["skin"]), 0.5)
    dark = material("nose", pal.get("nose", "#1f2a44"), 0.55)
    brow = material("brow", pal.get("fur_tip", pal["fur"]), 0.9)
    white = material("eye_white", "#f4f6fb", 0.2)
    iris = material("iris", pal.get("eyes", "#3a6fd8"), 0.15, 0.0, 0.3)
    pupil = material("pupil", "#0b0f1c", 0.1)
    lid = material("eyelid", pal["skin"], 0.55)
    parts = [
        _ellipsoid("face_plate", skin, (0, -0.072, 1.668), (0.082, 0.06, 0.09)),
        _ellipsoid("muzzle", light, (0, -0.112, 1.626), (0.066, 0.046, 0.04)),
        _ellipsoid("nose", dark, (0, -0.15, 1.652), (0.025, 0.016, 0.014)),
        _ellipsoid("mouth", dark, (0, -0.148, 1.611), (0.04, 0.007, 0.0045)),
        _ellipsoid("forehead", brow, (0, -0.06, 1.745), (0.085, 0.06, 0.045)),
    ]
    for sgn in (1, -1):
        parts.append(_ellipsoid("brow", brow, (sgn * 0.036, -0.112, 1.716), (0.04, 0.026, 0.017),
                                rot=(math.radians(-10), 0, sgn * math.radians(-12))))
    for sgn in (1, -1):
        x = sgn * 0.033
        parts.append(_ellipsoid("eye", white, (x, -0.118, 1.69), (0.02, 0.014, 0.019), 24))
        parts.append(_ellipsoid("iris", iris, (x, -0.13, 1.688), (0.011, 0.005, 0.011), 16))
        parts.append(_ellipsoid("pupil", pupil, (x, -0.1345, 1.688), (0.0055, 0.002, 0.0055), 12))
        lid_o = _ellipsoid("lid", lid, (x, -0.119, 1.694), (0.0225, 0.0165, 0.0165), 24)
        bpy.context.view_layer.objects.active = lid_o
        bpy.ops.object.mode_set(mode="EDIT")
        bm = bmesh.from_edit_mesh(lid_o.data)
        bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.co.z < -0.15], context="VERTS")
        bmesh.update_edit_mesh(lid_o.data)
        bpy.ops.object.mode_set(mode="OBJECT")
        parts.append(lid_o)
    for o in parts:
        gear_done(o, body, rig, "Head")


# ------------------------------------------------------------------ fur
def fur(body, rig, spec, n_clumps):
    w_all = weights_of(body)
    head = bpy.data.objects  # noqa: F841
    fur_col = spec["palette"]["fur"]
    tip_col = spec["palette"].get("fur_tip", fur_col)

    def bare(i, co_world):
        mb = main_bone(w_all[i])
        if mb.startswith(HAND_BONES) or mb.startswith(FOOT_BONES):
            return True
        if mb in ("Head", "neck_01"):
            return face_bare(co_world)
        return False

    # undercoat: inflated copy of the body minus bare parts
    under = body.copy()
    under.data = body.data.copy()
    under.name = "fur_undercoat"
    bpy.context.collection.objects.link(under)
    under.data.materials.clear()
    under.data.materials.append(material("fur_under", fur_col, 0.95, vcol=False))
    bm = bmesh.new()
    bm.from_mesh(under.data)
    bm.verts.ensure_lookup_table()
    mw = under.matrix_world
    kill = [v for v in bm.verts if bare(v.index, mw @ v.co)]
    for v in bm.verts:
        v.co += v.normal * 0.02
    bmesh.ops.delete(bm, geom=kill, context="VERTS")
    bm.to_mesh(under.data)
    bm.free()
    for p in under.data.polygons:
        p.use_smooth = True

    # clumps
    eval_body = body
    tri = bmesh.new()
    tri.from_mesh(eval_body.data)
    bmesh.ops.triangulate(tri, faces=tri.faces[:])
    tri.faces.ensure_lookup_table()
    tri.verts.ensure_lookup_table()
    faces = [f for f in tri.faces if not any(bare(v.index, mw @ v.co) for v in f.verts)]
    areas = [f.calc_area() for f in faces]
    total = sum(areas)
    rnd = random.Random(7)
    clump = bmesh.new()
    col_layer = clump.loops.layers.color.new("Col")
    groups = {}
    vg_names = [g.name for g in body.vertex_groups]
    cum = []
    acc = 0.0
    for a in areas:
        acc += a
        cum.append(acc)
    import bisect

    root_c = Vector((*lin(fur_col), 1.0))
    tip_c = Vector((*lin(tip_col), 1.0))
    dark = 0.55
    for _ in range(n_clumps):
        f = faces[min(len(faces) - 1, bisect.bisect_left(cum, rnd.random() * total))]
        a, b, c = (v.co for v in f.verts)
        r1, r2 = rnd.random(), rnd.random()
        if r1 + r2 > 1:
            r1, r2 = 1 - r1, 1 - r2
        p = a + (b - a) * r1 + (c - a) * r2
        n = f.normal.copy()
        pw = mw @ p
        nw = (mw.to_3x3() @ n).normalized()
        down = Vector((0, 0, -1))
        hb = rig.data.bones["Head"]
        on_head = main_bone({g: wv for g, wv in w_all[f.verts[0].index].items()}) in ("Head",)
        if on_head:
            down = Vector((0, 0.85, -0.25)).normalized()
        flow = (down - nw * down.dot(nw))
        if flow.length < 1e-3:
            flow = Vector((0, -1, 0))
        flow.normalize()
        mb0 = main_bone(w_all[f.verts[0].index])
        heavy = mb0.startswith(("spine_03", "clavicle_", "upperarm_", "neck_01"))
        length = rnd.uniform(0.11, 0.17) * spec.get("fur_length", 1.0) * (0.38 if on_head else 1.35 if heavy else 1.0)
        radius = rnd.uniform(0.036, 0.052) * (0.62 if on_head else 1.25 if heavy else 1.0)
        side = nw.cross(flow).normalized()
        up = nw
        segs = 7
        rings = []
        # teardrop: base ring sunk into the undercoat, fat middle, rounded tip
        for t, rad, lift in ((0.0, 0.8, -0.01), (0.3, 1.0, 0.004), (0.62, 0.72, 0.016), (0.88, 0.32, 0.03)):
            ring = []
            centre = pw + flow * length * t + up * (lift + length * 0.18 * t)
            for i in range(segs):
                ang = i / segs * math.tau
                off = (side * math.cos(ang) * 1.05 + up * math.sin(ang) * 0.85) * radius * rad
                ring.append(clump.verts.new(centre + off))
            rings.append(ring)
        tip = clump.verts.new(pw + flow * length * 1.02 + up * (length * 0.32))
        new_faces = []
        for ra, rb in zip(rings, rings[1:]):
            for i in range(segs):
                new_faces.append(clump.faces.new((ra[i], ra[(i + 1) % segs], rb[(i + 1) % segs], rb[i])))
        for i in range(segs):
            new_faces.append(clump.faces.new((rings[-1][i], rings[-1][(i + 1) % segs], tip)))
        base_verts = [v for r in rings for v in r]
        # weights from the source triangle (barycentric)
        wa, wb, wc = (w_all[v.index] for v in f.verts)
        bw = {}
        for wd, k in ((wa, 1 - r1 - r2), (wb, r1), (wc, r2)):
            for gname, val in wd.items():
                bw[gname] = bw.get(gname, 0) + val * k
        vids = [v for v in base_verts] + [tip]
        for v in vids:
            groups.setdefault(id(v), (v, bw))
        shade = rnd.uniform(0.85, 1.08)
        for fc in new_faces:
            for loop in fc.loops:
                k = 1.0 if loop.vert is tip else next((ri / 3 for ri, r in enumerate(rings) if loop.vert in r), 0)
                col = (root_c * dark).lerp(tip_c, k) * shade
                col.w = 1.0
                loop[col_layer] = col
    tri.free()
    me = bpy.data.meshes.new("fur_clumps")
    clump.to_mesh(me)
    clumps = bpy.data.objects.new("fur_clumps", me)
    bpy.context.collection.objects.link(clumps)
    me.materials.append(material("fur", "#ffffff", 0.9, vcol=True))
    for p in me.polygons:
        p.use_smooth = True
    vg = {nme: clumps.vertex_groups.new(name=nme) for nme in vg_names}
    clump.verts.ensure_lookup_table()
    for idx, (v, bw) in enumerate(groups.values()):
        pass
    # bmesh verts were created in order: assign by rebuilding the mapping via index
    order = list(groups.values())
    for i, (v, bw) in enumerate(order):
        for gname, val in bw.items():
            if val > 0.01:
                vg[gname].add([i], val, "REPLACE")
    clump.free()
    for o in (under, clumps):
        skin_to(o, rig)
    return under, clumps


def skin_to(obj, rig):
    obj.parent = rig
    obj.matrix_parent_inverse = rig.matrix_world.inverted()
    for m in [m for m in obj.modifiers if m.type == "ARMATURE"]:
        obj.modifiers.remove(m)
    mod = obj.modifiers.new("Armature", "ARMATURE")
    mod.object = rig


def transfer_weights(obj, body):
    """Give a gear mesh the body's skin weights (nearest surface) so it bends with the body."""
    for g in body.vertex_groups:
        if g.name not in obj.vertex_groups:
            obj.vertex_groups.new(name=g.name)
    dt = obj.modifiers.new("dt", "DATA_TRANSFER")
    dt.object = body
    dt.use_vert_data = True
    dt.data_types_verts = {"VGROUP_WEIGHTS"}
    dt.vert_mapping = "POLYINTERP_NEAREST"
    dt.layers_vgroup_select_src = "ALL"
    dt.layers_vgroup_select_dst = "NAME"
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.datalayout_transfer(modifier=dt.name)
    bpy.ops.object.modifier_apply(modifier=dt.name)


# ------------------------------------------------------------------ gear
_bvh = {}


def body_bvh(body):
    if body.name not in _bvh:
        dg = bpy.context.evaluated_depsgraph_get()
        bm = bmesh.new()
        bm.from_object(body, dg)
        bm.transform(body.matrix_world)
        _bvh[body.name] = BVHTree.FromBMesh(bm)
        bm.free()
    return _bvh[body.name]


def surface_loop(body, centre, u, v, offset, n=64, reach=0.5):
    """Points around the body surface in the plane (u, v) through centre, pushed out by offset."""
    bvh = body_bvh(body)
    pts = []
    for i in range(n):
        ang = i / n * math.tau
        d = (u * math.cos(ang) + v * math.sin(ang)).normalized()
        hit = bvh.ray_cast(centre + d * reach, -d, reach * 2)
        if hit[0] is None:
            continue
        pts.append(hit[0] + d * offset)
    return pts


def ribbon(points, width, thick, mat_, closed=True, name="ribbon"):
    cu = bpy.data.curves.new(name, "CURVE")
    cu.dimensions = "3D"
    sp = cu.splines.new("POLY")
    sp.points.add(len(points) - 1)
    for p, q in zip(sp.points, points):
        p.co = (q.x, q.y, q.z, 1)
    sp.use_cyclic_u = closed
    cu.extrude = width / 2
    cu.bevel_depth = thick / 2
    cu.bevel_resolution = 2
    cu.twist_mode = "MINIMUM"
    o = bpy.data.objects.new(name, cu)
    bpy.context.collection.objects.link(o)
    bpy.ops.object.select_all(action="DESELECT")
    o.select_set(True)
    bpy.context.view_layer.objects.active = o
    bpy.ops.object.convert(target="MESH")
    o = bpy.context.active_object
    o.data.materials.append(mat_)
    return o


def bone_pos(rig, name, t=0.0):
    b = rig.data.bones[name]
    return (rig.matrix_world @ b.head_local).lerp(rig.matrix_world @ b.tail_local, t)


def add(kind, mat_, body, rig, **kw):
    getattr(bpy.ops.mesh, f"primitive_{kind}_add")(**kw)
    o = bpy.context.active_object
    o.data.materials.append(mat_)
    return o


def apply_mods(o, smooth=True):
    bpy.context.view_layer.objects.active = o
    for m in list(o.modifiers):
        bpy.ops.object.modifier_apply(modifier=m.name)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    if smooth:
        bpy.ops.object.shade_smooth()


def gear_done(o, body, rig, rigid_bone=None):
    apply_mods(o, smooth=not o.name.startswith(("Cone", "Ico")))
    if rigid_bone:
        for g in body.vertex_groups:
            o.vertex_groups.new(name=g.name)
        o.vertex_groups[rigid_bone].add(list(range(len(o.data.vertices))), 1.0, "REPLACE")
    else:
        transfer_weights(o, body)
    skin_to(o, rig)
    return o


def scarf(body, rig, color, **_):
    m = material("scarf", color, 0.85)
    c = bone_pos(rig, "neck_01", 0.15)
    bvh = body_bvh(body)
    hit = bvh.ray_cast(c + Vector((0, -0.3, 0)), Vector((0, 1, 0)), 0.6)[0]
    r = max(0.07, (c.y - hit.y) + 0.035) if hit else 0.09
    for i, (dz, rr, tube) in enumerate(((0.0, 1.0, 0.032), (-0.028, 1.06, 0.03))):
        ring = add("torus", m, body, rig, major_radius=r * rr, minor_radius=tube, major_segments=48, minor_segments=16,
                   location=(c.x, c.y + 0.008, c.z + dz))
        ring.scale = (1.12, 1.0, 0.85)
        ring.rotation_euler = (math.radians(8 if i else -4), 0, 0)
        ring.modifiers.new("s", "SUBSURF").levels = 1
        gear_done(ring, body, rig, "neck_01")
    knot = add("uv_sphere", m, body, rig, segments=24, ring_count=12, radius=0.034,
               location=(c.x + 0.045, c.y - r - 0.01, c.z - 0.02))
    knot.scale = (1.1, 0.8, 0.9)
    gear_done(knot, body, rig, "neck_01")
    for k, (dx, ln, rot) in enumerate(((0.05, 0.2, -6), (0.085, 0.15, -18))):
        tail = add("cube", m, body, rig, size=1, location=(c.x + dx, c.y - r - 0.015, c.z - 0.03 - ln / 2))
        tail.scale = (0.05, 0.016, ln)
        tail.rotation_euler = (math.radians(-6), 0, math.radians(rot))
        bv = tail.modifiers.new("b", "BEVEL")
        bv.width, bv.segments = 0.009, 3
        tail.modifiers.new("s", "SUBSURF").levels = 1
        gear_done(tail, body, rig)


def strap(body, rig, color, buckle, **_):
    m = material("leather", color, 0.65)
    top = bone_pos(rig, "clavicle_l", 0.7)
    bot = bone_pos(rig, "pelvis", 0.0) + Vector((-0.13, 0, 0.06))
    centre = (top + bot) / 2
    axis = (top - bot).normalized()
    u = Vector((0, 1, 0)).cross(axis).normalized()
    pts = surface_loop(body, centre, u, Vector((0, 1, 0)), 0.075, n=96, reach=0.45)
    r = ribbon(pts, 0.05, 0.012, m, name="strap")
    gear_done(r, body, rig)
    hit = body_bvh(body).ray_cast(centre + Vector((0, -0.5, 0.06)), Vector((0, 1, 0)), 1.0)[0]
    if hit:
        bk = add("cylinder", material("metal", buckle, 0.25, 1.0), body, rig, vertices=24, radius=0.03, depth=0.012,
                 location=hit + Vector((0, -0.088, 0)), rotation=(math.radians(90), 0, 0))
        bv = bk.modifiers.new("b", "BEVEL")
        bv.width, bv.segments = 0.004, 2
        gear_done(bk, body, rig, "spine_02")


def belt(body, rig, color, buckle, **_):
    m = material("leather", color, 0.65)
    c = bone_pos(rig, "pelvis", 0.0) + Vector((0, 0, 0.07))
    pts = surface_loop(body, c, Vector((1, 0, 0)), Vector((0, 1, 0)), 0.07, n=80, reach=0.4)
    gear_done(ribbon(pts, 0.07, 0.016, m, name="belt"), body, rig)
    front = min(pts, key=lambda p: p.y)
    bk = add("cube", material("metal", buckle, 0.25, 1.0), body, rig, size=1, location=front + Vector((0, -0.012, 0)))
    bk.scale = (0.075, 0.016, 0.065)
    bv = bk.modifiers.new("b", "BEVEL")
    bv.width, bv.segments = 0.007, 2
    gear_done(bk, body, rig, "pelvis")


def pauldron(body, rig, side, color, trim, crystal=None, **_):
    s = side.lower()
    h = bone_pos(rig, f"upperarm_{s}", 0.05)
    sgn = 1 if h.x > 0 else -1
    sh = add("uv_sphere", material("plate", color, 0.3, 0.7), body, rig, segments=40, ring_count=20, radius=0.11,
             location=(h.x, h.y, h.z + 0.03))
    bpy.context.view_layer.objects.active = sh
    bpy.ops.object.mode_set(mode="EDIT")
    bme = bmesh.from_edit_mesh(sh.data)
    bmesh.ops.delete(bme, geom=[v for v in bme.verts if v.co.z < -0.02], context="VERTS")
    bmesh.update_edit_mesh(sh.data)
    bpy.ops.object.mode_set(mode="OBJECT")
    sh.scale = (1.15, 1.05, 0.8)
    sol = sh.modifiers.new("sol", "SOLIDIFY")
    sol.thickness = 0.012
    sh.modifiers.new("sub", "SUBSURF").levels = 1
    gear_done(sh, body, rig, f"upperarm_{s}")
    rim = add("torus", material("metal", trim, 0.25, 1.0), body, rig, major_radius=0.11 * 1.12, minor_radius=0.008,
              location=(h.x, h.y, h.z + 0.012), major_segments=40)
    rim.scale = (1.1, 1.0, 1.0)
    gear_done(rim, body, rig, f"upperarm_{s}")
    if crystal:
        cm = material("crystal", crystal, 0.08, 0.0, 1.8)
        for i, (dx, dz, sc, tilt) in enumerate(((0.0, 0.1, 1.0, 10), (0.05, 0.075, 0.7, 35), (-0.045, 0.08, 0.6, -25))):
            cr = add("cone", cm, body, rig, vertices=6, radius1=0.024 * sc, depth=0.11 * sc,
                     location=(h.x + sgn * dx, h.y, h.z + dz + 0.05 * sc))
            cr.rotation_euler = (0, math.radians(tilt) * sgn, 0)
            gear_done(cr, body, rig, f"upperarm_{s}")


def bracer(body, rig, side, color, trim="#c9d3e0", **_):
    s = side.lower()
    a = bone_pos(rig, f"lowerarm_{s}", 0.35)
    b = bone_pos(rig, f"lowerarm_{s}", 0.95)
    ax = (b - a)
    hit = body_bvh(body).ray_cast((a + b) / 2 + Vector((0, -0.4, 0)), Vector((0, 1, 0)), 0.8)[0]
    rad = max(0.035, ((a + b) / 2 - hit).length + 0.03) if hit else 0.06
    cyl = add("cylinder", material("leather", color, 0.65), body, rig, vertices=32, radius=rad, depth=ax.length,
              location=(a + b) / 2)
    cyl.rotation_mode = "QUATERNION"
    cyl.rotation_quaternion = Vector((0, 0, 1)).rotation_difference(ax.normalized())
    bv = cyl.modifiers.new("b", "BEVEL")
    bv.width, bv.segments = 0.006, 3
    gear_done(cyl, body, rig, f"lowerarm_{s}")
    for t in (0.0, 1.0):
        p = a.lerp(b, t)
        rg = add("torus", material("metal", trim, 0.25, 1.0), body, rig, major_radius=rad + 0.004, minor_radius=0.006, location=p)
        rg.rotation_mode = "QUATERNION"
        rg.rotation_quaternion = Vector((0, 0, 1)).rotation_difference(ax.normalized())
        gear_done(rg, body, rig, f"lowerarm_{s}")


def chest_emblem(body, rig, color, gem, **_):
    c = bone_pos(rig, "spine_03", 0.4)
    disc = add("cylinder", material("metal", color, 0.25, 1.0), body, rig, vertices=6, radius=0.05, depth=0.014,
               location=(c.x, c.y - 0.16, c.z), rotation=(math.radians(90), 0, 0))
    bv = disc.modifiers.new("b", "BEVEL")
    bv.width, bv.segments = 0.006, 2
    gear_done(disc, body, rig, "spine_03")
    g = add("ico_sphere", material("gem", gem, 0.05, 0.0, 2.5), body, rig, subdivisions=1, radius=0.022,
            location=(c.x, c.y - 0.175, c.z))
    g.scale = (1, 0.6, 1)
    gear_done(g, body, rig, "spine_03")


GEAR = {"scarf": scarf, "strap": strap, "belt": belt, "pauldron": pauldron, "bracer": bracer, "chest_emblem": chest_emblem}


# ------------------------------------------------------------------ build
def build(hero_id, out, blend=None, clumps=1150):
    spec = HEROES[hero_id]
    rig, body, extras = load()
    yeti_face(body, rig, extras)
    bulk(body, rig, spec.get("bulk", 1.1))
    tint_skin(body, spec["palette"]["skin"])
    fur(body, rig, spec, clumps)
    cartoon_face(body, rig, spec)
    for name, kwargs in spec["gear"]:
        GEAR[name](body, rig, **kwargs)
    bpy.ops.object.select_all(action="DESELECT")
    rig.select_set(True)
    for c in rig.children_recursive:
        c.select_set(True)
    bpy.ops.export_scene.gltf(filepath=str(out), export_format="GLB", use_selection=True, export_animations=False,
                              export_apply=False)
    if blend:
        bpy.ops.wm.save_as_mainfile(filepath=str(blend))
    print("BUILT", hero_id, out)


if __name__ == "__main__":
    argv = sys.argv[sys.argv.index("--") + 1:]
    blend = argv[argv.index("--blend") + 1] if "--blend" in argv else None
    n = int(argv[argv.index("--clumps") + 1]) if "--clumps" in argv else 1150
    build(argv[0], argv[1], blend, n)
