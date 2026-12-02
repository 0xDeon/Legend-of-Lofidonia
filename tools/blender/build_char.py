"""Build a story character from scratch on the Quaternius Universal Base Character.

blender -b --factory-startup -P tools/blender/build_char.py -- CHAR_ID OUT.glb [--blend OUT.blend]
Looks are defined in tools/blender/cast_specs.py.

The base body already sits on the game skeleton, and the skeleton is never touched, so every library clip
plays on the result exactly as it does on the library mannequin (no fitting or arm re-posing step).
Clothing and armour are layers cut from the body's own surface and pushed out a little: they keep the body's
skin weights vertex for vertex, so they bend exactly with it. Gear pieces copy weights from the body.
"""
import math
import sys
from pathlib import Path

import bmesh
import bpy
from mathutils import Vector

sys.path.append(str(Path(__file__).parent))
from build_yeti import FOOT_BONES, GEAR, HAND_BONES, ROOT, bone_pos, bulk, gear_done, main_bone, material, weights_of  # noqa: E402
from cast_specs import CAST  # noqa: E402

BODIES = {
    "male": ROOT / "assets" / "quaternius" / "ubc" / "Superhero_Male_FullBody.gltf",
    "female": ROOT / "assets" / "quaternius" / "ubc" / "Superhero_Female_FullBody.gltf",
}

# Body regions a layer covers: bones whose skin it takes, optional height band (fraction of body height),
# how far it stands off the skin (m), and whether it only covers the front.
TORSO = ("pelvis", "spine_", "clavicle_")
# smooth: passes that melt anatomy (toes, chest, ribs) out of the layer before it is pushed out.
# skirt: a flared hem hung from the layer down to height `to` (fraction), widening by `flare` m.
LAYERS = {
    "tunic": dict(bones=TORSO + ("upperarm_",), push=0.02, lo=0.55, smooth=8, skirt=dict(to=0.36, flare=0.07)),
    "shirt": dict(bones=TORSO + ("upperarm_", "lowerarm_"), push=0.014, lo=0.5, smooth=6),
    "robe": dict(bones=TORSO + ("upperarm_",), push=0.024, lo=0.55, smooth=10, skirt=dict(to=0.14, flare=0.07)),
    "breastplate": dict(bones=TORSO + ("neck_",), push=0.03, lo=0.52, hi=0.84, smooth=10),
    "apron": dict(bones=("pelvis", "spine_", "thigh_"), push=0.034, lo=0.3, hi=0.76, front=True, smooth=10),
    "trousers": dict(bones=("pelvis", "thigh_", "calf_"), push=0.012, lo=0.08, smooth=4),
    "boots": dict(bones=("calf_",) + FOOT_BONES, push=0.022, hi=0.3, smooth=14),
    "greaves": dict(bones=("calf_",) + FOOT_BONES, push=0.03, hi=0.3, smooth=14),
    "sandals": dict(bones=FOOT_BONES, push=0.01, hi=0.05, smooth=10),
    "gloves": dict(bones=HAND_BONES, push=0.008, smooth=1),
    "gauntlets": dict(bones=HAND_BONES + ("lowerarm_",), push=0.018, smooth=3),
    "wraps": dict(bones=("lowerarm_",), push=0.012, smooth=3),
    "hood": dict(bones=("Head", "neck_", "spine_03", "clavicle_"), push=0.075, lo=0.76, back=True, smooth=12),
}


def load(kind):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.render.fps = 30
    bpy.ops.import_scene.gltf(filepath=str(BODIES[kind]))
    rig = next(o for o in bpy.context.scene.objects if o.type == "ARMATURE")
    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    body = max(meshes, key=lambda o: len(o.data.vertices))
    return rig, body, [m for m in meshes if m is not body]


def tint(obj, hex_color, keep=0.9, only=None):
    """Recolour an object's colour textures to `hex_color`, keeping their painted shading.
    `only(material_name)` picks which materials to touch."""
    tr, tg, tb = [int(hex_color[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    for slot in obj.material_slots:
        m = slot.material
        if not m or not m.use_nodes or (only and not only(m.name)):
            continue
        for n in m.node_tree.nodes:
            if n.type != "TEX_IMAGE" or not n.image or n.image.colorspace_settings.name != "sRGB":
                continue
            if any(k in n.image.name for k in ("Normal", "Roughness")):
                continue
            img = n.image
            px = list(img.pixels)
            for i in range(0, len(px), 4):
                lum = 0.3 * px[i] + 0.59 * px[i + 1] + 0.11 * px[i + 2]
                k = 0.45 + lum * keep
                px[i], px[i + 1], px[i + 2] = min(1, tr * k), min(1, tg * k), min(1, tb * k)
            img.pixels = px
            img.pack()


def drop_faces(obj, which):
    """Delete the faces of an object that use the materials `which(name)` picks (a bald head)."""
    idx = {i for i, s in enumerate(obj.material_slots) if s.material and which(s.material.name)}
    if not idx:
        return
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.material_index in idx], context="FACES")
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
    bm.to_mesh(obj.data)
    bm.free()


def height_of(body):
    zs = [(body.matrix_world @ v.co).z for v in body.data.vertices]
    return min(zs), max(zs)


def layer(body, name, color, opts):
    """A copy of the body's surface over one region, pushed off the skin: it keeps the skin weights."""
    spec = LAYERS[name]
    z0, z1 = height_of(body)
    lo = z0 + (z1 - z0) * spec.get("lo", 0.0)
    hi = z0 + (z1 - z0) * spec.get("hi", 1.01)
    o = body.copy()
    o.data = body.data.copy()
    o.name = name
    bpy.context.collection.objects.link(o)
    w_all = weights_of(o)
    bm = bmesh.new()
    bm.from_mesh(o.data)
    bm.verts.ensure_lookup_table()
    mw = o.matrix_world
    kill = []
    for v, w in zip(bm.verts, w_all):
        p = mw @ v.co
        ok = main_bone(w).startswith(spec["bones"]) and lo <= p.z <= hi
        # the base body faces -Y: front is y < 0
        if spec.get("front") and p.y > -0.02:
            ok = False
        if spec.get("back") and p.y < -0.06 and p.z < z1 - (z1 - z0) * 0.05:
            ok = False  # a hood leaves the face open
        if not ok:
            kill.append(v)
    bmesh.ops.delete(bm, geom=kill, context="VERTS")
    # melt the body's detail out of the cloth; the open edges stay put so the layer still meets the skin
    bm.normal_update()
    skin = [(v.co.copy(), v.normal.copy()) for v in bm.verts]
    inner = [v for v in bm.verts if not v.is_boundary]
    for _ in range(spec.get("smooth", 0)):
        bmesh.ops.smooth_vert(bm, verts=inner, factor=0.5, use_axis_x=True, use_axis_y=True, use_axis_z=True)
    # smoothing pulls convex parts (thighs, calves) inward: lift every point back to at least `push` off its skin
    for v, (co, n) in zip(bm.verts, skin):
        out = (v.co - co).dot(n)
        if out < spec["push"]:
            v.co += n * (spec["push"] - out)
    bm.to_mesh(o.data)
    bm.free()
    o.data.materials.clear()
    o.data.materials.append(material(name, color, opts.get("rough", 0.8), opts.get("metal", 0.0)))
    for p in o.data.polygons:
        p.material_index = 0
    if spec.get("skirt"):
        skirt(body, o.data.materials[0], lo + 0.04, z0 + (z1 - z0) * spec["skirt"]["to"], spec["skirt"]["flare"], spec["push"])
    return o


def skirt(body, mat_, top, bottom, flare, pad):
    """A hem ring from `top` down to `bottom`, hugging the hips then widening; weights copied from the body."""
    rig = body.parent
    centre = bone_pos(rig, "pelvis", 0.0)
    N, ROWS = 28, 8
    pts = [body.matrix_world @ v.co for v in body.data.vertices]
    near = [p for p in pts if abs(p.z - top) < 0.03]
    # body radius at the top of the hem, per direction
    radius = []
    for i in range(N):
        a = 2 * math.pi * i / N
        d = Vector((math.cos(a), math.sin(a), 0))
        best = 0.12
        for p in near:
            q = Vector((p.x - centre.x, p.y - centre.y, 0))
            if q.length > 1e-4 and q.normalized().dot(d) > 0.9:
                best = max(best, q.length)
        radius.append(best + pad)
    # an even, rounded outline: no zig-zag from the body's own lumps
    for _ in range(6):
        radius = [max(radius[i], (radius[i - 1] + radius[i] + radius[(i + 1) % N]) / 3) for i in range(N)]
        radius = [(radius[i - 1] + 2 * radius[i] + radius[(i + 1) % N]) / 4 for i in range(N)]
    bm = bmesh.new()
    rows = []
    for r in range(ROWS + 1):
        f = r / ROWS
        z = top - (top - bottom) * f
        rows.append([bm.verts.new((centre.x + math.cos(2 * math.pi * i / N) * (radius[i] + flare * f * f),
                                   centre.y + math.sin(2 * math.pi * i / N) * (radius[i] + flare * f * f), z)) for i in range(N)])
    for r in range(ROWS):
        for i in range(N):
            j = (i + 1) % N
            bm.faces.new((rows[r][i], rows[r][j], rows[r + 1][j], rows[r + 1][i]))
    bm.normal_update()
    me = bpy.data.meshes.new("skirt")
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new("skirt", me)
    bpy.context.collection.objects.link(o)
    o.data.materials.append(mat_)
    sol = o.modifiers.new("thick", "SOLIDIFY")
    sol.thickness = 0.01
    return gear_done(o, body, rig)


def horns(body, rig, color, size=1.0):
    m = material("horn", color, 0.45)
    names = {g.index: g.name for g in body.vertex_groups}
    head = [body.matrix_world @ v.co for v in body.data.vertices
            if v.groups and names[max(v.groups, key=lambda g: g.weight).group] == "Head"]
    crown = max(p.z for p in head)
    cy = sum(p.y for p in head) / len(head)
    out = []
    for side in (1, -1):
        depth = 0.2 * size
        bpy.ops.mesh.primitive_cone_add(vertices=16, radius1=0.03 * size, radius2=0.002, depth=depth)
        o = bpy.context.active_object
        o.data.materials.append(m)
        # rooted at the temples just under the crown, sweeping up, out and back
        tilt_out, tilt_back = math.radians(35), math.radians(25)
        axis = Vector((side * math.sin(tilt_out), math.sin(tilt_back), math.cos(tilt_out) * math.cos(tilt_back))).normalized()
        root = Vector((side * 0.065, cy + 0.01, crown - 0.045))
        o.location = root + axis * (depth / 2)
        o.rotation_euler = axis.to_track_quat("Z", "Y").to_euler()
        out.append(gear_done(o, body, rig, rigid_bone="Head"))
    return out


def cape(body, rig, color, length=0.9):
    """A cloth panel from the shoulder blades, flaring away from the legs; rides the upper spine."""
    m = material("cape", color, 0.85)
    sh = bone_pos(rig, "spine_03", 0.8)
    rows, cols = 10, 8
    bm = bmesh.new()
    grid = []
    for r in range(rows + 1):
        f = r / rows
        z = sh.z - f * length
        width = 0.22 + 0.12 * f
        back = sh.y + 0.13 + 0.22 * f * f
        row = []
        for c in range(cols + 1):
            u = (c / cols) * 2 - 1
            # curve round the back
            row.append(bm.verts.new((u * width, back - 0.06 * (1 - u * u) * (1 - f) + 0.06, z)))
        grid.append(row)
    for r in range(rows):
        for c in range(cols):
            bm.faces.new((grid[r][c], grid[r][c + 1], grid[r + 1][c + 1], grid[r + 1][c]))
    me = bpy.data.meshes.new("cape")
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new("cape", me)
    bpy.context.collection.objects.link(o)
    o.data.materials.append(m)
    sol = o.modifiers.new("thick", "SOLIDIFY")
    sol.thickness = 0.012
    bpy.context.view_layer.objects.active = o
    o.select_set(True)
    return gear_done(o, body, rig, rigid_bone="spine_03")


def glow_eyes(extras, color):
    r, g, b = [int(color[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    for o in extras:
        for slot in o.material_slots:
            if slot.material and "Eye" in slot.material.name and slot.material.use_nodes:
                bsdf = next((n for n in slot.material.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
                if bsdf:
                    bsdf.inputs["Emission Color"].default_value = (r, g, b, 1)
                    bsdf.inputs["Emission Strength"].default_value = 4.0


def build(char_id, out, blend=None):
    spec = CAST[char_id]
    rig, body, extras = load(spec["body"])
    bulk(body, rig, spec.get("bulk", 1.0))
    hair_mat = lambda n: "Hair" in n or "Eyebrow" in n  # noqa: E731
    tint(body, spec["skin"], only=lambda n: not hair_mat(n))
    if spec.get("hair") is None:
        drop_faces(body, hair_mat)
    else:
        tint(body, spec["hair"], 1.1, only=hair_mat)
    for o in list(extras):
        is_hair = any(s.material and "Hair" in s.material.name for s in o.material_slots)
        if is_hair:
            if spec.get("hair") is None:
                bpy.data.objects.remove(o, do_unlink=True)
                extras.remove(o)
            else:
                tint(o, spec["hair"], 1.1)
    if spec.get("eyes"):
        glow_eyes(extras, spec["eyes"])
    for name, color, opts in spec["layers"]:
        layer(body, name, color, opts)
    for name, kwargs in spec.get("gear", []):
        GEAR[name](body, rig, **kwargs)
    if spec.get("horns"):
        horns(body, rig, **spec["horns"])
    if spec.get("cape"):
        cape(body, rig, **spec["cape"])
    bpy.ops.object.select_all(action="DESELECT")
    rig.select_set(True)
    for c in rig.children_recursive:
        c.select_set(True)
    bpy.ops.export_scene.gltf(filepath=str(out), export_format="GLB", use_selection=True, export_animations=False, export_apply=False)
    if blend:
        bpy.ops.wm.save_as_mainfile(filepath=str(blend))
    print("BUILT", char_id, out)


if __name__ == "__main__":
    argv = sys.argv[sys.argv.index("--") + 1:]
    build(argv[0], argv[1], argv[argv.index("--blend") + 1] if "--blend" in argv else None)
