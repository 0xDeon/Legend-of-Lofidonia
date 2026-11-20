"""Build a clean stylized yeti hero from the CC0 Quaternius yeti base + modelled gear.

blender -b --factory-startup -P tools/blender/build_hero.py -- HERO_ID OUT.glb [--blend OUT.blend]
Hero looks are defined in tools/blender/hero_specs.py.
"""
import math
import sys
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix, Vector

sys.path.append(str(Path(__file__).parent))
from hero_specs import HEROES  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
BASE = ROOT / "assets" / "quaternius" / "ceRHrn8HHE.glb"


# ------------------------------------------------------------------ materials
def srgb_to_linear(h):
    c = [int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c]


_mats = {}


def mat(name, hex_color, rough=0.6, metal=0.0, emit=0.0):
    key = (name, hex_color, rough, metal, emit)
    if key in _mats:
        return _mats[key]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*srgb_to_linear(hex_color), 1)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    if emit:
        b.inputs["Emission Color"].default_value = (*srgb_to_linear(hex_color), 1)
        b.inputs["Emission Strength"].default_value = emit
    _mats[key] = m
    return m


def set_color(material, hex_color, rough=None):
    b = material.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*srgb_to_linear(hex_color), 1)
    if rough is not None:
        b.inputs["Roughness"].default_value = rough


# ------------------------------------------------------------------ base
def load_base():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.render.fps = 24
    bpy.ops.import_scene.gltf(filepath=str(BASE))
    for o in list(bpy.context.scene.objects):
        if o.type == "MESH" and o.name.startswith("Icosphere"):
            bpy.data.objects.remove(o, do_unlink=True)
    rig = next(o for o in bpy.context.scene.objects if o.type == "ARMATURE")
    body = next(o for o in bpy.context.scene.objects if o.type == "MESH")
    return rig, body


def bone_world(rig, name):
    b = rig.data.bones[name]
    return rig.matrix_world @ b.head_local, rig.matrix_world @ b.tail_local


def region(body, rig, bone, min_w=0.3):
    """World-space bbox of vertices mostly weighted to a bone."""
    gi = body.vertex_groups[bone].index
    pts = []
    for v in body.data.vertices:
        for g in v.groups:
            if g.group == gi and g.weight >= min_w:
                pts.append(body.matrix_world @ v.co)
                break
    if not pts:
        h, t = bone_world(rig, bone)
        return h, t
    mn = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    mx = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    return mn, mx


def attach(obj, rig, bone):
    """Parent a rigid gear mesh to a bone, keeping its world transform."""
    mw = obj.matrix_world.copy()
    obj.parent = rig
    obj.parent_type = "BONE"
    obj.parent_bone = bone
    bpy.context.view_layer.update()
    obj.matrix_world = mw
    return obj


def finish(obj, material, bevel=0.0, subdiv=0, smooth=True):
    obj.data.materials.clear()
    obj.data.materials.append(material)
    if bevel:
        m = obj.modifiers.new("bevel", "BEVEL")
        m.width = bevel
        m.segments = 2
    if subdiv:
        obj.modifiers.new("sub", "SUBSURF").levels = subdiv
    bpy.context.view_layer.objects.active = obj
    for mod in list(obj.modifiers):
        bpy.ops.object.modifier_apply(modifier=mod.name)
    if smooth:
        bpy.ops.object.shade_smooth()
    return obj


def prim(kind, **kw):
    getattr(bpy.ops.mesh, f"primitive_{kind}_add")(**kw)
    return bpy.context.active_object


# ------------------------------------------------------------------ gear pieces
def scarf(rig, body, color):
    mn, mx = region(body, rig, "Neck", 0.2)
    c = (mn + mx) / 2
    r = max(mx.x - mn.x, mx.y - mn.y) / 2 * 1.05
    ring = prim("torus", location=(c.x, c.y, mn.z + (mx.z - mn.z) * 0.35), major_radius=r, minor_radius=r * 0.28,
                major_segments=32, minor_segments=12)
    ring.scale = (1, 0.92, 0.75)
    finish(ring, mat("scarf", color, 0.85), subdiv=1)
    tail = prim("cube", location=(c.x + r * 0.45, mn.y - r * 0.15, mn.z - r * 0.55), size=1)
    tail.scale = (r * 0.42, r * 0.12, r * 1.1)
    tail.rotation_euler = (math.radians(-8), 0, math.radians(-10))
    finish(tail, mat("scarf", color, 0.85), bevel=r * 0.08, subdiv=1)
    for o in (ring, tail):
        attach(o, rig, "Neck" if o is ring else "Torso")


def harness(rig, body, color, buckle):
    mn, mx = region(body, rig, "Torso", 0.4)
    c = (mn + mx) / 2
    h = mx.z - mn.z
    w = mx.x - mn.x
    d = mx.y - mn.y
    strap = prim("cylinder", vertices=48, location=c, radius=1, depth=1)
    strap.scale = (w * 0.53, d * 0.55, h * 0.07)
    strap.rotation_euler = (0, math.radians(32), 0)
    bpy.context.view_layer.update()
    finish(strap, mat("leather", color, 0.7))
    # hollow it: keep only the outer band
    bpy.context.view_layer.objects.active = strap
    bpy.ops.object.mode_set(mode="EDIT")
    bm = bmesh.from_edit_mesh(strap.data)
    caps = [f for f in bm.faces if len(f.verts) > 4]
    bmesh.ops.delete(bm, geom=caps, context="FACES")
    bmesh.update_edit_mesh(strap.data)
    bpy.ops.object.mode_set(mode="OBJECT")
    sol = strap.modifiers.new("solid", "SOLIDIFY")
    sol.thickness = w * 0.02
    bpy.ops.object.modifier_apply(modifier=sol.name)
    attach(strap, rig, "Torso")
    b = prim("cylinder", vertices=24, location=(c.x - w * 0.12, mn.y - d * 0.02, c.z + h * 0.08), radius=w * 0.09, depth=w * 0.04,
             rotation=(math.radians(90), 0, 0))
    finish(b, mat("metal", buckle, 0.3, 0.9), bevel=w * 0.01)
    attach(b, rig, "Torso")


def belt(rig, body, color, buckle):
    mn, mx = region(body, rig, "Hips", 0.4)
    c = (mn + mx) / 2
    w = (mx.x - mn.x) / 2
    d = (mx.y - mn.y) / 2
    band = prim("cylinder", vertices=48, location=(c.x, c.y, mn.z + (mx.z - mn.z) * 0.75), radius=1, depth=1)
    band.scale = (w * 1.04, d * 1.06, (mx.z - mn.z) * 0.18)
    finish(band, mat("leather", color, 0.7), bevel=w * 0.03)
    attach(band, rig, "Hips")
    b = prim("cube", size=1, location=(c.x, mn.y - d * 0.04, band.location.z))
    b.scale = (w * 0.32, w * 0.06, (mx.z - mn.z) * 0.22)
    finish(b, mat("metal", buckle, 0.3, 0.9), bevel=w * 0.03)
    attach(b, rig, "Hips")


def pauldron(rig, body, side, color, trim, crystal=None):
    bone = f"Shoulder.{side}"
    up = f"UpperArm.{side}"
    h, t = bone_world(rig, up)
    mn, mx = region(body, rig, up, 0.4)
    r = max(mx.x - mn.x, mx.y - mn.y) * 0.62
    p = prim("uv_sphere", segments=32, ring_count=16, radius=r, location=(h.x, h.y, h.z + r * 0.15))
    bpy.context.view_layer.objects.active = p
    bpy.ops.object.mode_set(mode="EDIT")
    bm = bmesh.from_edit_mesh(p.data)
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.co.z < -r * 0.15], context="VERTS")
    bmesh.update_edit_mesh(p.data)
    bpy.ops.object.mode_set(mode="OBJECT")
    p.scale = (1.15, 1.0, 0.75)
    sol = p.modifiers.new("solid", "SOLIDIFY")
    sol.thickness = r * 0.12
    finish(p, mat("plate", color, 0.35, 0.6), subdiv=1)
    attach(p, rig, bone)
    rim = prim("torus", major_radius=r * 1.0, minor_radius=r * 0.08, location=(h.x, h.y, h.z + r * 0.02))
    rim.scale = (1.15, 1.0, 1.0)
    finish(rim, mat("metal", trim, 0.3, 0.9))
    attach(rim, rig, bone)
    if crystal:
        sgn = 1 if side == "L" else -1
        for i, (dx, dz, s) in enumerate(((0.0, 0.55, 1.0), (0.35, 0.35, 0.7), (-0.3, 0.4, 0.6))):
            cr = prim("cone", vertices=6, radius1=r * 0.22 * s, depth=r * 0.9 * s,
                      location=(h.x + sgn * r * dx, h.y, h.z + r * dz + r * 0.3 * s))
            cr.rotation_euler = (0, sgn * math.radians(-18 * (i + 1) + 20), 0)
            finish(cr, mat("crystal", crystal, 0.1, 0.0, 1.6), smooth=False)
            attach(cr, rig, bone)


def bracer(rig, body, side, color):
    bone = f"LowerArm.{side}"
    h, t = bone_world(rig, bone)
    mn, mx = region(body, rig, bone, 0.5)
    r = max(mx.x - mn.x, mx.y - mn.y) * 0.56
    mid = h.lerp(t, 0.55)
    axis = (t - h).normalized()
    cyl = prim("cylinder", vertices=24, radius=r, depth=(t - h).length * 0.45, location=mid)
    cyl.rotation_mode = "QUATERNION"
    cyl.rotation_quaternion = Vector((0, 0, 1)).rotation_difference(axis)
    finish(cyl, mat("leather", color, 0.7), bevel=r * 0.1)
    attach(cyl, rig, bone)


def horns(rig, body, color):
    mn, mx = region(body, rig, "Head", 0.5)
    c = (mn + mx) / 2
    w = (mx.x - mn.x) / 2
    for sgn in (1, -1):
        curve = bpy.data.curves.new("horn", "CURVE")
        curve.dimensions = "3D"
        sp = curve.splines.new("BEZIER")
        sp.bezier_points.add(2)
        pts = [Vector((sgn * w * 0.55, c.y, mx.z - w * 0.15)), Vector((sgn * w * 1.0, c.y + w * 0.1, mx.z + w * 0.25)),
               Vector((sgn * w * 1.25, c.y - w * 0.25, mx.z + w * 0.05))]
        for bp, p in zip(sp.bezier_points, pts):
            bp.co = p
            bp.handle_left_type = bp.handle_right_type = "AUTO"
        curve.bevel_depth = w * 0.13
        curve.bevel_resolution = 4
        sp.bezier_points[2].radius = 0.15
        sp.bezier_points[1].radius = 0.75
        o = bpy.data.objects.new("horn", curve)
        bpy.context.collection.objects.link(o)
        bpy.context.view_layer.objects.active = o
        o.select_set(True)
        bpy.ops.object.convert(target="MESH")
        o = bpy.context.active_object
        finish(o, mat("horn", color, 0.5))
        attach(o, rig, "Head")


def goggles(rig, body, frame, lens):
    mn, mx = region(body, rig, "Head", 0.5)
    c = (mn + mx) / 2
    w = (mx.x - mn.x) / 2
    z = mn.z + (mx.z - mn.z) * 0.78
    band = prim("torus", major_radius=w * 1.02, minor_radius=w * 0.07, location=(c.x, c.y, z))
    band.scale = (1, (mx.y - mn.y) / (mx.x - mn.x) * 1.05, 1)
    finish(band, mat("leather", frame, 0.7))
    attach(band, rig, "Head")
    for sgn in (1, -1):
        g = prim("cylinder", vertices=24, radius=w * 0.28, depth=w * 0.18, location=(c.x + sgn * w * 0.36, mn.y - w * 0.02, z + w * 0.06),
                 rotation=(math.radians(90), 0, 0))
        finish(g, mat("metal", "#8a8f99", 0.3, 0.9), bevel=w * 0.03)
        attach(g, rig, "Head")
        le = prim("uv_sphere", radius=w * 0.22, location=(c.x + sgn * w * 0.36, mn.y - w * 0.08, z + w * 0.06))
        le.scale = (1, 0.45, 1)
        finish(le, mat("lens", lens, 0.05, 0.0, 1.2))
        attach(le, rig, "Head")


def mask(rig, body, color, trim):
    mn, mx = region(body, rig, "Head", 0.5)
    c = (mn + mx) / 2
    w = (mx.x - mn.x) / 2
    m = prim("uv_sphere", segments=32, ring_count=16, radius=w * 0.95, location=(c.x, mn.y + w * 0.55, mn.z + (mx.z - mn.z) * 0.72))
    bpy.context.view_layer.objects.active = m
    bpy.ops.object.mode_set(mode="EDIT")
    bm = bmesh.from_edit_mesh(m.data)
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.co.y > -w * 0.25], context="VERTS")
    bmesh.update_edit_mesh(m.data)
    bpy.ops.object.mode_set(mode="OBJECT")
    m.scale = (1.05, 1, 0.55)
    sol = m.modifiers.new("solid", "SOLIDIFY")
    sol.thickness = w * 0.08
    finish(m, mat("wood", color, 0.8), subdiv=1)
    attach(m, rig, "Head")
    for sgn in (1, -1):
        mark = prim("cube", size=1, location=(c.x + sgn * w * 0.4, mn.y - w * 0.05, m.location.z + w * 0.12))
        mark.scale = (w * 0.3, w * 0.05, w * 0.08)
        mark.rotation_euler = (0, sgn * math.radians(15), 0)
        finish(mark, mat("paint", trim, 0.6, 0, 0.6), bevel=w * 0.02)
        attach(mark, rig, "Head")


def chest_plate(rig, body, color, trim, emblem=None):
    mn, mx = region(body, rig, "Torso", 0.4)
    c = (mn + mx) / 2
    w, d, h = mx.x - mn.x, mx.y - mn.y, mx.z - mn.z
    p = prim("uv_sphere", segments=32, ring_count=16, radius=1, location=(c.x, c.y, c.z + h * 0.05))
    bpy.context.view_layer.objects.active = p
    bpy.ops.object.mode_set(mode="EDIT")
    bm = bmesh.from_edit_mesh(p.data)
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.co.y > -0.2], context="VERTS")
    bmesh.update_edit_mesh(p.data)
    bpy.ops.object.mode_set(mode="OBJECT")
    p.scale = (w * 0.5, d * 0.56, h * 0.5)
    sol = p.modifiers.new("solid", "SOLIDIFY")
    sol.thickness = 0.08
    finish(p, mat("plate", color, 0.35, 0.65), subdiv=1)
    attach(p, rig, "Torso")
    if emblem:
        e = prim("cylinder", vertices=6, radius=w * 0.11, depth=w * 0.05, location=(c.x, mn.y - d * 0.06, c.z + h * 0.1),
                 rotation=(math.radians(90), 0, 0))
        finish(e, mat("gem", emblem, 0.1, 0.0, 2.0), bevel=w * 0.01, smooth=False)
        attach(e, rig, "Torso")


def chest_crystal(rig, body, color):
    mn, mx = region(body, rig, "Torso", 0.4)
    c = (mn + mx) / 2
    w = mx.x - mn.x
    cr = prim("cone", vertices=6, radius1=w * 0.13, depth=w * 0.36, location=(c.x, mn.y + w * 0.02, c.z + (mx.z - mn.z) * 0.08))
    cr.rotation_euler = (math.radians(-75), 0, 0)
    finish(cr, mat("crystal", color, 0.08, 0, 2.2), smooth=False)
    attach(cr, rig, "Torso")


def hood(rig, body, color):
    mn, mx = region(body, rig, "Head", 0.4)
    c = (mn + mx) / 2
    w = (mx.x - mn.x) / 2
    hd = prim("uv_sphere", segments=32, ring_count=16, radius=w * 1.22, location=(c.x, c.y + w * 0.12, c.z + w * 0.05))
    bpy.context.view_layer.objects.active = hd
    bpy.ops.object.mode_set(mode="EDIT")
    bm = bmesh.from_edit_mesh(hd.data)
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.co.y < -w * 0.35 and v.co.z > -w * 0.6], context="VERTS")
    bmesh.update_edit_mesh(hd.data)
    bpy.ops.object.mode_set(mode="OBJECT")
    sol = hd.modifiers.new("solid", "SOLIDIFY")
    sol.thickness = w * 0.08
    finish(hd, mat("cloth", color, 0.9), subdiv=1)
    attach(hd, rig, "Head")


def crown(rig, body, color, gem):
    mn, mx = region(body, rig, "Head", 0.5)
    c = (mn + mx) / 2
    w = (mx.x - mn.x) / 2
    base = prim("cylinder", vertices=32, radius=w * 0.55, depth=w * 0.25, location=(c.x, c.y, mx.z - w * 0.05))
    finish(base, mat("gold", color, 0.25, 1.0), bevel=w * 0.03)
    attach(base, rig, "Head")
    for i in range(5):
        a = i / 5 * math.tau
        sp = prim("cone", vertices=4, radius1=w * 0.12, depth=w * 0.35,
                  location=(c.x + math.cos(a) * w * 0.5, c.y + math.sin(a) * w * 0.5, mx.z + w * 0.22))
        finish(sp, mat("gold", color, 0.25, 1.0), smooth=False)
        attach(sp, rig, "Head")
    g = prim("ico_sphere", subdivisions=1, radius=w * 0.14, location=(c.x, c.y - w * 0.56, mx.z))
    finish(g, mat("gem", gem, 0.1, 0, 2.0), smooth=False)
    attach(g, rig, "Head")


def leaf_mane(rig, body, color, color2):
    mn, mx = region(body, rig, "Neck", 0.2)
    c = (mn + mx) / 2
    r = max(mx.x - mn.x, mx.y - mn.y) * 0.75
    for i in range(14):
        a = i / 14 * math.tau
        lf = prim("uv_sphere", segments=12, ring_count=8, radius=r * 0.42,
                  location=(c.x + math.cos(a) * r, c.y + math.sin(a) * r * 0.85, c.z + r * 0.1))
        lf.scale = (0.45, 0.18, 1.0)
        lf.rotation_euler = (math.radians(15), 0, a + math.pi / 2)
        finish(lf, mat("leaf", color if i % 2 else color2, 0.7))
        attach(lf, rig, "Neck")


def bead_necklace(rig, body, color, accent):
    mn, mx = region(body, rig, "Neck", 0.2)
    c = (mn + mx) / 2
    r = max(mx.x - mn.x, mx.y - mn.y) * 0.62
    for i in range(16):
        a = i / 16 * math.tau
        z = mn.z - abs(math.sin(a / 2)) * r * 0.35
        b = prim("uv_sphere", segments=12, ring_count=8, radius=r * 0.13,
                 location=(c.x + math.cos(a + math.pi / 2) * r, c.y - math.sin(a + math.pi / 2) * r * 0.9, z))
        finish(b, mat("bead", accent if i % 4 == 0 else color, 0.4))
        attach(b, rig, "Neck")


def lava_cracks(body, glow):
    """Emissive streaks painted onto the fur material."""
    m = next(s.material for s in body.material_slots if s.material and "Main" in s.material.name)
    nt = m.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 6.0
    noise.inputs["Detail"].default_value = 2.0
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.48
    ramp.color_ramp.elements[1].position = 0.52
    nt.links.new(noise.outputs["Fac"], ramp.inputs[0])
    bsdf.inputs["Emission Color"].default_value = (*srgb_to_linear(glow), 1)
    nt.links.new(ramp.outputs["Color"], bsdf.inputs["Emission Strength"])


PIECES = {
    "scarf": scarf, "harness": harness, "belt": belt, "pauldron": pauldron, "bracer": bracer, "horns": horns,
    "goggles": goggles, "mask": mask, "chest_plate": chest_plate, "chest_crystal": chest_crystal, "hood": hood,
    "crown": crown, "leaf_mane": leaf_mane, "bead_necklace": bead_necklace,
}


# ------------------------------------------------------------------ build
def heroic_proportions(rig, body, spec):
    """Straighten the hunch and broaden the chest, then bake as the new rest pose."""
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode="POSE")
    pb = rig.pose.bones
    pb["Torso"].rotation_mode = "XYZ"
    pb["Torso"].rotation_euler.x = math.radians(spec.get("straighten", -12))
    pb["Neck"].rotation_mode = "XYZ"
    pb["Neck"].rotation_euler.x = math.radians(spec.get("neck", 6))
    s = spec.get("bulk", 1.1)
    pb["Torso"].scale = (s, s, 1.0)
    for side in "LR":
        pb[f"UpperArm.{side}"].scale = (s * 0.97, 1.0, s * 0.97)
    bpy.ops.object.mode_set(mode="OBJECT")
    bpy.context.view_layer.objects.active = body
    mod = next(m for m in body.modifiers if m.type == "ARMATURE")
    bpy.ops.object.modifier_copy(modifier=mod.name)
    bpy.ops.object.modifier_apply(modifier=mod.name)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode="POSE")
    bpy.ops.pose.select_all(action="SELECT")
    bpy.ops.pose.armature_apply(selected=False)
    bpy.ops.object.mode_set(mode="OBJECT")


def build(hero_id, out, blend=None):
    spec = HEROES[hero_id]
    rig, body = load_base()
    heroic_proportions(rig, body, spec)
    # smooth, crisp silhouette
    sub = body.modifiers.new("smooth", "SUBSURF")
    sub.levels = 1
    sub.render_levels = 1
    bpy.ops.object.select_all(action="DESELECT")
    bpy.context.view_layer.objects.active = body
    body.modifiers.move(len(body.modifiers) - 1, 0)
    bpy.ops.object.modifier_apply(modifier=sub.name)

    pal = spec["palette"]
    for slot in body.material_slots:
        n = slot.material.name
        if "Main" in n:
            set_color(slot.material, pal["fur"], 0.85)
        elif "Secondary" in n:
            set_color(slot.material, pal["skin"], 0.55)
    if spec.get("lava"):
        lava_cracks(body, spec["lava"])
    for piece, args in spec["gear"]:
        PIECES[piece](rig, body, *args)

    bpy.ops.object.select_all(action="DESELECT")
    rig.select_set(True)
    for child in rig.children_recursive:
        child.select_set(True)
    bpy.ops.export_scene.gltf(filepath=str(out), export_format="GLB", use_selection=True, export_animations=True,
                              export_animation_mode="ACTIONS", export_apply=True)
    if blend:
        bpy.ops.wm.save_as_mainfile(filepath=str(blend))
    print("BUILT", hero_id, out)


if __name__ == "__main__":
    argv = sys.argv[sys.argv.index("--") + 1:]
    blend = argv[argv.index("--blend") + 1] if "--blend" in argv else None
    build(argv[0], argv[1], blend)
