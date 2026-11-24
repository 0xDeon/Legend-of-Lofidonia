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

# ---------- head ----------
HC = Vector((0, -0.005, 1.76))
HR = Vector((0.215, 0.19, 0.215))
parts = []


def add(o):
    parts.append(o)
    return o


bpy.ops.mesh.primitive_uv_sphere_add(segments=56, ring_count=36, radius=1, location=(0, 0, 0))
head = bpy.context.object
for v in head.data.vertices:
    c = v.co
    v.co = Vector((c.x * 0.2, c.y * (0.15 if c.y < 0 else 0.19), c.z * 0.235)) + HC
head.data.materials.append(FUR)
head.data.materials.append(SKIN)
head.data.update()
for poly in head.data.polygons:
    c = poly.center - HC
    poly.material_index = 1 if (poly.normal.y < -0.35 and abs(c.x) < 0.18 and -0.22 < c.z < 0.17) else 0
    poly.use_smooth = True

# sculpted face: eye domes, nose, duck-bill lips and receding chin, from the same feature map as the texture
import json
FJ = json.load(open(face_png.rsplit(".", 1)[0] + ".json"))
img = bpy.data.images.load(face_png)
IW, IH = img.size
pix = list(img.pixels)


def alpha_at(u, v):  # u, v in face space (v down)
    x = min(IW - 1, max(0, int(u * IW)))
    y = min(IH - 1, max(0, int((1 - v) * IH)))
    return pix[(y * IW + x) * 4 + 3]


FW, FH = 0.40, 0.42          # face size (metres, before the head scale-up)
FTOP = 0.19                  # top of the face above the head centre


def dome(u, v, cu, cv, ru, rv, amp):
    s_ = 1 - ((u - cu) / ru) ** 2 - ((v - cv) / rv) ** 2
    return amp * math.sqrt(s_) if s_ > 0 else 0.0


def gauss(u, v, cu, cv, ru, rv, amp):
    return amp * math.exp(-(((u - cu) / ru) ** 2 + ((v - cv) / rv) ** 2))


def forward(u, v):
    x = (u - 0.5) * FW
    out = -x * x * 2.2                                   # sides wrap back into the fur
    for e in FJ["eyes"]:
        out += dome(u, v, e["u"], e["v"], e["ru"] * 1.08, e["rv"] * 1.15, 0.05)   # bulging eyeballs
        out += gauss(u, v, e["u"], e["v"] - e["rv"] * 0.9, e["ru"] * 0.9, 0.05, 0.012)  # heavy lid / brow
    n = FJ["nose"]
    out += gauss(u, v, n["u"], n["v"], n["ru"] * 1.1, n["rv"] * 1.3, 0.05)
    L = FJ["lips"]
    lip_c = (L["top"] + L["bot"]) / 2
    out += dome(u, v, 0.5, lip_c, (L["u1"] - L["u0"]) / 2 * 1.05, (L["bot"] - L["top"]) * 0.75, 0.095)  # duck bill
    out -= gauss(u, v, 0.5, L["mid"], 0.4, 0.012, 0.012)  # mouth crease
    out -= max(0.0, v - 0.86) * 0.5                       # chin recedes into the beard
    out -= max(0.0, 0.25 - v) * 0.12                      # forehead leans back
    return out


bm_ = bmesh.new()
N = 64
grid = {}
for i in range(N + 1):
    for j in range(N + 1):
        u, v = i / N, j / N
        x = (u - 0.5) * FW
        z = FTOP - v * FH
        y = -0.13 - forward(u, v)
        grid[i, j] = (bm_.verts.new(HC + Vector((x, y, z))), (u, 1 - v))
uvl = bm_.loops.layers.uv.new("UVMap")
for i in range(N):
    for j in range(N):
        q = [grid[i, j], grid[i, j + 1], grid[i + 1, j + 1], grid[i + 1, j]]
        cu = (i + 0.5) / N
        cv = (j + 0.5) / N
        if alpha_at(cu, cv) < 0.5:
            continue
        f = bm_.faces.new([t[0] for t in q])
        for loop, t in zip(f.loops, q):
            loop[uvl].uv = t[1]
bmesh.ops.delete(bm_, geom=[v for v in bm_.verts if not v.link_faces], context="VERTS")
bmesh.ops.recalc_face_normals(bm_, faces=bm_.faces)
if sum(f.normal.y for f in bm_.faces) > 0:
    for f in bm_.faces:
        f.normal_flip()
me = bpy.data.meshes.new("face_plate")
bm_.to_mesh(me)
bm_.free()
me.materials.append(FACE)
for f in me.polygons:
    f.use_smooth = True
plate = bpy.data.objects.new("face_plate", me)
bpy.context.collection.objects.link(plate)
add(plate)
# the head sphere needs a matching UVMap layer so joining keeps the plate's UVs
if not head.data.uv_layers:
    head.data.uv_layers.new(name="UVMap")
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
    ellipsoid((sx * 0.245, HC.y - 0.01, HC.z + 0.01), (0.075, 0.03, 0.06), BLUE, rot=(0, sx * 0.15, 0))
    ellipsoid((sx * 0.255, HC.y - 0.03, HC.z + 0.01), (0.045, 0.012, 0.035), HORN, rot=(0, sx * 0.15, 0))

batch_begin()
for sx in (-1, 1):
    # short, stubby, slightly curved horns poking out of the crown fur
    b0 = Vector((sx * 0.1, HC.y + 0.02, HC.z + 0.17))
    b1 = b0 + Vector((sx * 0.02, 0.005, 0.055))
    b2 = b1 + Vector((sx * 0.03, 0.01, 0.035))
    cone(b0, b1, 0.042, HORN, sides=14)
    cone(b1 - Vector((sx * 0.004, 0, 0.012)), b2, 0.03, HORN, sides=14)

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


batch_end("head_fur")

bpy.ops.object.select_all(action="DESELECT")
for o in parts:
    o.select_set(True)
bpy.context.view_layer.objects.active = head
bpy.ops.object.join()
head = bpy.context.object
head.name = "lofi_head"
pivot = Vector((0, HC.y, HC.z - 0.22))
for v in head.data.vertices:
    v.co = pivot + (v.co - pivot) * 1.18
g = head.vertex_groups.new(name="Head")
g.add(list(range(len(head.data.vertices))), 1.0, "REPLACE")
print("HEAD verts", len(head.data.vertices))

# join fur and head into the body so the export is one skinned mesh
bpy.ops.object.select_all(action="DESELECT")
for o in (body, head):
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
