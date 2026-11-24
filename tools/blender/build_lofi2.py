"""Build Lofi the yeti on the Quaternius Universal Base Character (already on the game skeleton).

blender -b --factory-startup -P tools/blender/build_lofi2.py -- FACE.png OUT.glb [PREVIEW_PREFIX]
Slim plush-like body in white fur tufts, blue hands and feet, a big round head with the painted
Lofi face, blue ears and small horns. Character faces -Y.
"""
import math
import random
import sys
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix, Vector

argv = sys.argv[sys.argv.index("--") + 1:]
face_png, out = argv[0], argv[1]
preview = argv[2] if len(argv) > 2 else None
root = Path(__file__).resolve().parents[2]
random.seed(7)

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(root / "assets" / "quaternius" / "ubc" / "Superhero_Male_FullBody.gltf"))
arm = next(o for o in bpy.context.scene.objects if o.type == "ARMATURE")
body = bpy.data.objects["SuperHero_Male"]
for o in list(bpy.context.scene.objects):
    if o.type == "MESH" and o is not body:
        bpy.data.objects.remove(o, do_unlink=True)


def hexrgb(h):
    h = h.lstrip("#")
    return tuple(int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))


def material(name, col, rough=0.95, tex=None):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Roughness"].default_value = rough
    if tex:
        t = m.node_tree.nodes.new("ShaderNodeTexImage")
        t.image = bpy.data.images.load(tex)
        m.node_tree.links.new(t.outputs["Color"], bsdf.inputs["Base Color"])
    else:
        bsdf.inputs["Base Color"].default_value = (*hexrgb(col), 1)
    return m


FUR = material("lofi_fur", "#f4f6fb")
FUR_SHADE = material("lofi_fur_shade", "#d3dcee")
BLUE = material("lofi_blue", "#5884c8", 0.8)
FACE = material("lofi_face", None, 0.85, face_png)

# ---------- body: drop the human head, colour hands/feet blue, fatten into fur ----------
names = {g.index: g.name for g in body.vertex_groups}


def main_bone(v):
    gs = [(g.weight, names[g.group]) for g in v.groups if g.weight > 0]
    return max(gs)[1] if gs else ""


BLUE_BONES = ("hand_", "index_", "middle_", "ring_", "pinky_", "thumb_", "foot_", "ball_")
bm = bmesh.new()
bm.from_mesh(body.data)
bm.verts.ensure_lookup_table()
mb = [main_bone(v) for v in body.data.vertices]
kill = [f for f in bm.faces if all(mb[v.index] == "Head" for v in f.verts) or f.calc_center_median().z > 1.6]
bmesh.ops.delete(bm, geom=kill, context="FACES")
bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
bm.to_mesh(body.data)
bm.free()
body.data.materials.clear()
body.data.materials.append(FUR)
body.data.materials.append(BLUE)
mb = [main_bone(v) for v in body.data.vertices]
for f in body.data.polygons:
    f.material_index = 1 if sum(1 for i in f.vertices if mb[i].startswith(BLUE_BONES)) * 2 > len(f.vertices) else 0
    f.use_smooth = True
# plush proportions: chunkier torso and limbs (fur volume), hands and feet slightly bigger
for v in body.data.vertices:
    bone = mb[v.index]
    k = 0.035 if not bone.startswith(BLUE_BONES) else 0.012
    if bone.startswith(("spine", "pelvis", "clavicle", "neck")):
        k = 0.05
    v.co += v.normal * k
print("BODY verts", len(body.data.vertices))

# ---------- head ----------
HC = Vector((0, -0.005, 1.76))
HR = Vector((0.215, 0.19, 0.215))
parts = []


def add(o):
    parts.append(o)
    return o


bpy.ops.mesh.primitive_uv_sphere_add(segments=64, ring_count=40, radius=1, location=(0, 0, 0))
head = bpy.context.object
for v in head.data.vertices:
    c = v.co
    # flatter, wider face; rounded crown
    y = c.y * (0.72 if c.y < 0 else 1.0)
    v.co = Vector((c.x * HR.x, y * HR.y, c.z * HR.z)) + HC
head.data.materials.append(FACE)
head.data.materials.append(FUR)
while head.data.uv_layers:
    head.data.uv_layers.remove(head.data.uv_layers[0])
head.data.update()
uv = head.data.uv_layers.new(name="UVMap")
for poly in head.data.polygons:
    front = poly.normal.y < -0.15
    poly.material_index = 0 if front else 1
    poly.use_smooth = True
    for li in poly.loop_indices:
        co = head.data.vertices[head.data.loops[li].vertex_index].co
        if front:
            uv.data[li].uv = (0.5 + (co.x - HC.x) / 0.5, 0.5 + (co.z - HC.z) / 0.5)
        else:
            uv.data[li].uv = (0.02, 0.98)
add(head)


def ellipsoid(c, r, mat, rot=(0, 0, 0), seg=24):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=seg, ring_count=seg // 2, radius=1, location=(0, 0, 0))
    o = bpy.context.object
    R = Matrix.Rotation(rot[0], 3, "X") @ Matrix.Rotation(rot[1], 3, "Y") @ Matrix.Rotation(rot[2], 3, "Z")
    for v in o.data.vertices:
        v.co = R @ Vector((v.co.x * r[0], v.co.y * r[1], v.co.z * r[2])) + Vector(c)
    for f in o.data.polygons:
        f.use_smooth = True
    o.data.materials.append(mat)
    return add(o)


BATCH = {"bm": None, "mats": []}


def batch_begin():
    BATCH["bm"] = bmesh.new()
    BATCH["mats"] = []


def batch_end(name):
    me = bpy.data.meshes.new(name)
    BATCH["bm"].to_mesh(me)
    BATCH["bm"].free()
    for m in BATCH["mats"]:
        me.materials.append(m)
    for f in me.polygons:
        f.use_smooth = True
    o = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(o)
    return add(o)


def cone(base, tip, r, mat, sides=8):
    """Append a cone (base ring + tip) to the current batch."""
    bm_ = BATCH["bm"]
    if mat not in BATCH["mats"]:
        BATCH["mats"].append(mat)
    mi = BATCH["mats"].index(mat)
    base, tip = Vector(base), Vector(tip)
    d = (tip - base).normalized()
    a = d.orthogonal().normalized()
    b = d.cross(a)
    ring = [bm_.verts.new(base + (a * math.cos(t) + b * math.sin(t)) * r) for t in (i * 2 * math.pi / sides for i in range(sides))]
    top = bm_.verts.new(tip)
    for i in range(sides):
        f = bm_.faces.new((ring[i], ring[(i + 1) % sides], top))
        f.material_index = mi
    f = bm_.faces.new(list(reversed(ring)))
    f.material_index = mi


for sx in (-1, 1):
    ellipsoid((sx * 0.235, HC.y + 0.03, HC.z + 0.0), (0.06, 0.035, 0.08), BLUE, rot=(0, sx * 0.35, 0))
    pass

batch_begin()
for sx in (-1, 1):
    cone((sx * 0.11, HC.y + 0.0, HC.z + 0.17), (sx * 0.15, HC.y - 0.01, HC.z + 0.28), 0.035, BLUE)

# fur tufts framing the face and covering the head
def tufts_on(obj, count, ok, length=(0.04, 0.09), radius=(0.018, 0.032), mats=(FUR, FUR_SHADE)):
    me = obj.data
    bmx = bmesh.new()
    bmx.from_mesh(me)
    bmx.faces.ensure_lookup_table()
    areas = [f.calc_area() for f in bmx.faces]
    total = sum(areas)
    made = []
    for _ in range(count):
        r = random.random() * total
        acc = 0
        for f, a in zip(bmx.faces, areas):
            acc += a
            if acc >= r:
                break
        w = [random.random() for _ in f.verts]
        s = sum(w)
        p = sum((v.co * (wi / s) for v, wi in zip(f.verts, w)), Vector())
        p = obj.matrix_world @ p
        n = (obj.matrix_world.to_3x3() @ f.normal).normalized()
        if not ok(p, n):
            continue
        ln = random.uniform(*length)
        d = (n + Vector((0, 0, -0.55)) + Vector([random.uniform(-0.25, 0.25) for _ in range(3)])).normalized()
        cone(p - n * 0.01, p + d * ln, random.uniform(*radius), random.choice(mats), sides=5)
        made.append(1)
    bmx.free()
    return made


def head_ok(p, n):
    rel = p - HC
    in_face = n.y < -0.35 and abs(rel.x) < 0.17 and -0.19 < rel.z < 0.15
    return not in_face


head_tufts = tufts_on(head, 900, head_ok, (0.035, 0.075), (0.02, 0.035))
# beard / chin ruff and cheek fringe
for i in range(26):
    a = math.radians(-75 + i * 150 / 25 + random.uniform(-4, 4))
    base = HC + Vector((math.sin(a) * 0.17, -0.09 - math.cos(a) * 0.03, -0.16 - math.cos(a) * 0.05 + random.uniform(-0.02, 0.02)))
    tip = base + Vector((math.sin(a) * 0.04 + random.uniform(-0.02, 0.02), -0.03, -0.05 - random.random() * 0.06))
    cone(base, tip, random.uniform(0.022, 0.034), random.choice((FUR, FUR, FUR_SHADE)), sides=5)
batch_end("head_fur")

bpy.ops.object.select_all(action="DESELECT")
for o in parts:
    o.select_set(True)
bpy.context.view_layer.objects.active = head
bpy.ops.object.join()
head = bpy.context.object
head.name = "lofi_head"
g = head.vertex_groups.new(name="Head")
g.add(list(range(len(head.data.vertices))), 1.0, "REPLACE")
print("HEAD verts", len(head.data.vertices))

# ---------- body fur: tufts skinned by copying the body's weights ----------
parts = []


def body_ok(p, n):
    return True


blue_faces = {f.index for f in body.data.polygons if f.material_index == 1}
bm2 = bmesh.new()
bm2.from_mesh(body.data)
bm2.faces.ensure_lookup_table()
furry = body.copy()
furry.data = body.data.copy()
bpy.context.collection.objects.link(furry)
bmf = bmesh.new()
bmf.from_mesh(furry.data)
bmf.faces.ensure_lookup_table()
bmesh.ops.delete(bmf, geom=[f for f in bmf.faces if f.index in blue_faces], context="FACES")
bmf.to_mesh(furry.data)
bmf.free()
bm2.free()
batch_begin()
tufts_on(furry, 2600, body_ok, (0.035, 0.085), (0.02, 0.034))
bpy.data.objects.remove(furry, do_unlink=True)
fur = batch_end("body_fur")
fur.name = "lofi_fur"
for gname in body.vertex_groups.keys():
    fur.vertex_groups.new(name=gname)
dt = fur.modifiers.new("dt", "DATA_TRANSFER")
dt.object = body
dt.use_vert_data = True
dt.data_types_verts = {"VGROUP_WEIGHTS"}
dt.vert_mapping = "POLYINTERP_NEAREST"
dt.layers_vgroup_select_src = "ALL"
dt.layers_vgroup_select_dst = "NAME"
bpy.context.view_layer.objects.active = fur
bpy.ops.object.modifier_apply(modifier=dt.name)
# every tuft (5 ring verts + tip) moves rigidly with the weights of its first base vertex
fnames = {g.index: g.name for g in fur.vertex_groups}
fv = fur.data.vertices
for start in range(0, len(fv), 6):
    src = [(fnames[g.group], g.weight) for g in fv[start].groups if g.weight > 0.001]
    for i in range(start + 1, min(start + 6, len(fv))):
        for g in list(fv[i].groups):
            fur.vertex_groups[fnames[g.group]].remove([i])
        for n, w in src:
            fur.vertex_groups[n].add([i], w, "REPLACE")
print("FUR verts", len(fur.data.vertices))

# join fur and head into the body so the export is one skinned mesh
bpy.ops.object.select_all(action="DESELECT")
for o in (body, head, fur):
    o.select_set(True)
bpy.context.view_layer.objects.active = body
bpy.ops.object.join()
body = bpy.context.object
body.name = "lofi"
if not any(m.type == "ARMATURE" for m in body.modifiers):
    mod = body.modifiers.new("Armature", "ARMATURE")
    mod.object = arm
body.parent = arm

if preview:
    sc = bpy.context.scene
    sc.render.engine = "BLENDER_EEVEE_NEXT" if "BLENDER_EEVEE_NEXT" in [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items] else "BLENDER_EEVEE"
    sc.render.resolution_x, sc.render.resolution_y = 700, 900
    sc.view_settings.view_transform = "Standard"
    sc.world = bpy.data.worlds.new("w")
    sc.world.use_nodes = True
    sc.world.node_tree.nodes["Background"].inputs[0].default_value = (0.62, 0.72, 0.9, 1)
    sc.world.node_tree.nodes["Background"].inputs[1].default_value = 1.0
    sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
    sun.data.energy = 2.5
    sun.rotation_euler = (math.radians(55), 0, math.radians(-25))
    sc.collection.objects.link(sun)
    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    sc.collection.objects.link(cam)
    cam.data.type = "ORTHO"
    sc.camera = cam
    for tag, loc, rot, scale in [("full", (0, -6, 1.0), (math.pi / 2, 0, 0), 2.2), ("head", (0, -6, 1.72), (math.pi / 2, 0, 0), 0.7),
                                 ("side", (4.2, -4.2, 1.0), (math.pi / 2, 0, math.radians(45)), 2.2)]:
        cam.location = loc
        cam.rotation_euler = rot
        cam.data.ortho_scale = scale
        sc.render.filepath = f"{preview}_{tag}.png"
        bpy.ops.render.render(write_still=True)

bpy.ops.object.select_all(action="DESELECT")
arm.select_set(True)
body.select_set(True)
bpy.ops.export_scene.gltf(filepath=out, export_format="GLB", use_selection=True, export_animations=False,
                          export_image_format="AUTO")
print("LOFI2", out)
