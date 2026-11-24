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
        lin = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in hexrgb(col)]
        bsdf.inputs["Base Color"].default_value = (*lin, 1)
    return m


FUR = material("lofi_fur", "#dfe6f2")
FUR_SHADE = material("lofi_fur_shade", "#d3dcee")
BLUE = material("lofi_blue", "#5a86cc", 0.8)
HORN = material("lofi_horn", "#4a78c4", 0.5)
SKIN = material("lofi_skin", "#5a86cc", 0.9)
FACE = material("lofi_face", None, 0.85, face_png)

# ---------- body: drop the human head, colour hands/feet blue, fatten into fur ----------
names = {g.index: g.name for g in body.vertex_groups}


def main_bone(v):
    gs = [(g.weight, names[g.group]) for g in v.groups if g.weight > 0]
    return max(gs)[1] if gs else ""


BLUE_BONES = ("hand_", "index_", "middle_", "ring_", "pinky_", "thumb_", "foot_", "ball_")
bm = bmesh.new()
bm.from_mesh(body.data)
bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.002)
bm.to_mesh(body.data)
bm.free()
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
# slender plush build: smooth away the superhero muscles, narrow the torso and shoulders
import bmesh as _bm
bmb = _bm.new()
bmb.from_mesh(body.data)
bmb.verts.ensure_lookup_table()
fixed = {v.index for v in bmb.verts if mb[v.index].startswith(BLUE_BONES) or v.is_boundary}
co = [v.co.copy() for v in bmb.verts]
nb = [[e.other_vert(v).index for e in v.link_edges] for v in bmb.verts]
for _ in range(30):
    new = []
    for i, c in enumerate(co):
        if i in fixed or not nb[i]:
            new.append(c)
            continue
        avg = sum((co[j] for j in nb[i]), Vector()) / len(nb[i])
        new.append(c.lerp(avg, 0.5))
    co = new
bmb.free()
for v, c in zip(body.data.vertices, co):
    bone = mb[v.index]
    if bone.startswith(("spine", "pelvis", "clavicle", "neck")):
        c = Vector((c.x * 0.86, (c.y - 0.04) * 0.88 + 0.04, c.z))
    elif bone.startswith(("upperarm", "lowerarm")):
        pass
    k = 0.008 if bone.startswith(BLUE_BONES) else (0.03 if bone.startswith(("spine", "pelvis", "clavicle")) else 0.022)
    v.co = c + v.normal * k
print("BODY verts", len(body.data.vertices))

# ---------- cartoon head (built by lofi_toon_head.py), riding the Head bone ----------
before = set(bpy.context.scene.objects)
bpy.ops.import_scene.gltf(filepath=str(root / "public" / "models" / "lofi_head.glb"))
hparts = [o for o in bpy.context.scene.objects if o not in before and o.type == "MESH"]
for o in list(bpy.context.scene.objects):
    if o not in before and o.type != "MESH":
        bpy.data.objects.remove(o, do_unlink=True)
HEAD_AT = Vector((0, -0.01, 1.79))
HEAD_SCALE = 1.08
bpy.ops.object.select_all(action="DESELECT")
for o in hparts:
    o.parent = None
    o.select_set(True)
bpy.context.view_layer.objects.active = hparts[0]
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
bpy.ops.object.join()
head = bpy.context.object
for v in head.data.vertices:
    v.co = HEAD_AT + v.co * HEAD_SCALE
head.vertex_groups.clear()
g = head.vertex_groups.new(name="Head")
g.add(list(range(len(head.data.vertices))), 1.0, "REPLACE")
print("HEAD verts", len(head.data.vertices))

# ---------- zig-zag fur edges on the body: flat pointed tufts, each moving rigidly with its body spot ----------
from mathutils.kdtree import KDTree

body.data.materials[0].name = "lofi_body"
bsdf = body.data.materials[0].node_tree.nodes["Principled BSDF"]
bsdf.inputs["Base Color"].default_value = (0.88, 0.91, 0.96, 1)
TUFT = bpy.data.materials.new("lofi_bodytuft")
TUFT.use_nodes = True
TUFT.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.88, 0.91, 0.96, 1)

kd = KDTree(len(body.data.vertices))
for v in body.data.vertices:
    kd.insert(v.co, v.index)
kd.balance()
names = {gr.index: gr.name for gr in body.vertex_groups}
blue_faces = [f for f in body.data.polygons if f.material_index == 1]
fur_faces = [f for f in body.data.polygons if f.material_index == 0]
areas = [f.area for f in fur_faces]
total = sum(areas)

tbm = bmesh.new()
weights = []  # per tuft vertex: list of (group, weight)
SEG, RINGS = 6, 4
for _ in range(520):
    r = random.random() * total
    acc = 0
    for f, a in zip(fur_faces, areas):
        acc += a
        if acc >= r:
            break
    p = f.center.copy()
    n = f.normal.copy()
    if n.z > 0.7:               # no tufts sticking straight up off shoulders tops
        continue
    d = (n * 1.3 + Vector((0, 0, -0.75))).normalized()
    length = random.uniform(0.035, 0.07)
    width = random.uniform(0.025, 0.04)
    side = d.cross(Vector((0, 0, 1)))
    if side.length < 1e-3:
        side = Vector((1, 0, 0))
    side.normalize()
    flat = side.cross(d).normalized()
    _, vi, _ = kd.find(p)
    src = [(names[gr.group], gr.weight) for gr in body.data.vertices[vi].groups if gr.weight > 0.001]
    verts = []
    for i in range(RINGS + 1):
        t = i / RINGS
        taper = (1 - t) ** 0.9
        ring = []
        for k in range(SEG):
            ang = 2 * math.pi * k / SEG
            co = p - n * 0.008 + d * (t * length) + side * (math.cos(ang) * width * taper) + flat * (math.sin(ang) * 0.01 * taper)
            ring.append(tbm.verts.new(co))
            weights.append(src)
        verts.append(ring)
    tip = tbm.verts.new(p + d * length * 1.05)
    weights.append(src)
    for i in range(RINGS):
        for k in range(SEG):
            tbm.faces.new((verts[i][k], verts[i][(k + 1) % SEG], verts[i + 1][(k + 1) % SEG], verts[i + 1][k]))
    for k in range(SEG):
        tbm.faces.new((verts[RINGS][k], verts[RINGS][(k + 1) % SEG], tip))
    tbm.faces.new(list(reversed(verts[0])))
bmesh.ops.recalc_face_normals(tbm, faces=tbm.faces)
tme = bpy.data.meshes.new("tufts")
tbm.to_mesh(tme)
tbm.free()
tme.materials.append(TUFT)
for f in tme.polygons:
    f.use_smooth = True
tufts = bpy.data.objects.new("tufts", tme)
bpy.context.collection.objects.link(tufts)
for gname in body.vertex_groups.keys():
    tufts.vertex_groups.new(name=gname)
for i, src in enumerate(weights):
    for gname, w in src:
        tufts.vertex_groups[gname].add([i], w, "REPLACE")
print("TUFTS verts", len(tme.vertices))

bpy.ops.object.select_all(action="DESELECT")
for o in (body, head, tufts):
    o.select_set(True)
bpy.context.view_layer.objects.active = body
bpy.ops.object.join()
body = bpy.context.object
body.name = "lofi"
if not any(m.type == "ARMATURE" for m in body.modifiers):
    mod = body.modifiers.new("Armature", "ARMATURE")
    mod.object = arm
body.parent = arm
bpy.ops.object.select_all(action="DESELECT")
arm.select_set(True)
body.select_set(True)
bpy.ops.export_scene.gltf(filepath=out, export_format="GLB", use_selection=True, export_animations=False, export_image_format="AUTO")
print("LOFI3", out)
