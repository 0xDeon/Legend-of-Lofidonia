"""Eve's outfit kit: called by build_eve.py --kit OUT_DIR, inside the session that has Eve and her clips loaded.

Writes to OUT_DIR:
  eve_base.glb          Eve's skeleton + clips + an MPFB (MakeHuman, CC0) body fitted to that skeleton, cut into regions,
                        with one morph target fit_<piece id> per piece (on while the piece is worn)
  outfit.json           the kit: skeleton, base model, piece files, the default outfit
  pieces/<id>.glb       one outfit piece per slot, bound to the same skeleton, textures by URI from pieces/textures/
  pieces/<id>.json      piece data: id, slot, glb (relative to the json), skeleton, hides (body regions), tris
  kit_report.json       triangles per piece, regions, texture sizes

Needs the MPFB extension (blender --command extension install-file -r user_default -e mpfb.zip), so run Blender
without --factory-startup.
"""
import importlib
import json
import os
import struct
import sys
from collections import Counter, defaultdict

import addon_utils
import bmesh
import bpy
from mathutils import Matrix, Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import body_regions  # noqa: E402
import fitlib  # noqa: E402

SKELETON = "mixamo"
SLOT_NAMES = {"head": "head", "hair": "hair", "torso": "jacket", "hands": "gloves", "legs": "skirt_tights", "feet": "boots", "accessory": "belt"}
# a body region is hidden under a piece only when this share of its vertices sits under the piece; less, and the
# region stays drawn (pushed inside the garment) rather than leave a hole
HIDE_AT = 0.9
SKIN_SHADE = 0.82
# regions a slot hides whatever its own coverage says: toes reach past the boot caps in rest pose
ALSO_HIDES = {"feet": ["feet"]}
# regions a slot never hides: her head has no scalp or nape under her hair, so the base head and neck stay, pulled
# inside her face and neck
NEVER_HIDES = {"head": ["head", "neck"]}
# her hair: texture darker than this (sRGB mean), in patches of at least this many faces
HAIR_LUM = 0.27
HAIR_MIN = 150


# ---------------------------------------------------------------- split Eve's single mesh into slot pieces

def loose_parts(bm):
    bm.verts.ensure_lookup_table()
    seen, parts = set(), []
    for v in bm.verts:
        if v.index in seen:
            continue
        stack, idx = [v], []
        seen.add(v.index)
        while stack:
            x = stack.pop()
            idx.append(x.index)
            for e in x.link_edges:
                y = e.other_vert(x)
                if y.index not in seen:
                    seen.add(y.index)
                    stack.append(y)
        parts.append(idx)
    return parts


def classify(region, n, center, uv_lo):
    """Slot of one loose part of Eve, from the region its weights ride, its size, place and UV island."""
    if region in ("head", "neck"):
        # the bun, its ties and the strand over the eye sit in one UV block right of the face
        return "hair" if uv_lo.x >= 0.40 and uv_lo.y >= 0.79 else "head"
    if region == "hands" or region == "arms_lower":
        return "hands"  # gloves and the forearm bracers
    if region in ("arms_upper", "torso"):
        return "torso"
    if region == "feet":
        return "feet"
    if region in ("legs_upper", "legs_lower", "hips"):
        if center.z < 0.55:
            return "feet"  # boot shafts and knee guards
        if uv_lo.x >= 0.97:
            return "accessory"  # the belt strap
        if n >= 250:
            return "legs"  # tights, skirt
        return "accessory"  # buckles, holster, pouches
    return "torso"


def split_eve(arm, body):
    me = body.data
    vr = body_regions.vertex_regions(body, SKELETON)
    uv = me.uv_layers.active.data
    vuv = {}
    for l in me.loops:
        vuv.setdefault(l.vertex_index, uv[l.index].uv.copy())
    bm = bmesh.new()
    bm.from_mesh(me)
    parts = loose_parts(bm)
    bm.free()
    has_face = set()
    for p in me.polygons:
        has_face.update(p.vertices)

    slot_of = {}
    for p in parts:
        if not any(i in has_face for i in p):
            continue
        reg = Counter()
        for i in p:
            if vr[i]:
                reg[max(vr[i], key=vr[i].get)] += 1
        region = reg.most_common(1)[0][0] if reg else "torso"
        center = sum((me.vertices[i].co for i in p), Vector()) / len(p)
        uv_lo = Vector((min(vuv[i].x for i in p if i in vuv), min(vuv[i].y for i in p if i in vuv)))
        s = classify(region, len(p), center, uv_lo)
        for i in p:
            slot_of[i] = s

    # the head mesh runs down the neck into the open jacket: the chest part is skin the jacket shows, so it goes
    # with the jacket and the base body's own chest shows when the jacket comes off
    face_slot = []
    for p in me.polygons:
        s = slot_of.get(p.vertices[0])
        if s == "head":
            w = defaultdict(float)
            for i in p.vertices:
                for r, x in vr[i].items():
                    w[r] += x
            if w and max(w, key=w.get) == "torso":
                s = "torso"
        face_slot.append(s)

    # her slicked-back hair is one mesh with her face: dark texture there is hair. Brows, lashes and eye lines are dark
    # too but small, so only big dark areas go; dark parts that hang down (the strand over her eye) go whole
    part_of = {}
    for k, p in enumerate(parts):
        for i in p:
            part_of[i] = k
    col = fitlib.face_colors(me)
    by_part = defaultdict(list)
    for f, s in enumerate(face_slot):
        if s == "head":
            by_part[part_of[me.polygons[f].vertices[0]]].append(f)
    for k, faces in by_part.items():
        dark = {f for f in faces if col[f] is not None and float(col[f].mean()) < HAIR_LUM}
        zs = [me.polygons[f].center.z for f in faces]
        if len(dark) == len(faces) and max(zs) - min(zs) > 0.08:
            for f in faces:
                face_slot[f] = "hair"
            continue
        adj = defaultdict(set)
        for f in faces:
            for v in me.polygons[f].vertices:
                adj[v].add(f)
        for _ in range(3):
            dark = {f for f in faces if 2 * ((f in dark) + sum(g in dark for v in me.polygons[f].vertices for g in adj[v] if g != f))
                    > 1 + sum(1 for v in me.polygons[f].vertices for g in adj[v] if g != f)}
        for comp in fitlib.face_components(me, dark):
            if len(comp) >= HAIR_MIN:
                for f in comp:
                    face_slot[f] = "hair"

    pieces = {}
    for s in sorted({x for x in face_slot if x}):
        o = body.copy()
        o.data = me.copy()
        o.name = o.data.name = "eve_" + SLOT_NAMES[s]
        bpy.context.scene.collection.objects.link(o)
        b = bmesh.new()
        b.from_mesh(o.data)
        b.faces.ensure_lookup_table()
        bmesh.ops.delete(b, geom=[f for f in b.faces if face_slot[f.index] != s], context="FACES")
        b.verts.ensure_lookup_table()
        bmesh.ops.delete(b, geom=[v for v in b.verts if not v.link_faces], context="VERTS")
        b.to_mesh(o.data)
        b.free()
        pieces[s] = o
    bpy.data.objects.remove(body, do_unlink=True)
    return pieces


# ---------------------------------------------------------------- MPFB base body on Eve's skeleton

def mpfb():
    mod = next(m.__name__ for m in addon_utils.modules() if m.__name__.endswith("mpfb"))
    addon_utils.enable(mod, default_set=True)
    hs = importlib.import_module(mod + ".services.humanservice").HumanService
    ts = importlib.import_module(mod + ".services.targetservice").TargetService
    return hs, ts


def baked_copy(obj, name):
    """The object's evaluated mesh (shape keys, masks, armature pose) as a new object with its vertex groups."""
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(obj.evaluated_get(dg), preserve_all_data_layers=True, depsgraph=dg)
    o = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(o)
    for g in obj.vertex_groups:
        o.vertex_groups.new(name=g.name)
    o.matrix_world = obj.matrix_world
    return o


def pose_to(rig, target, own_joints=False):
    """Scale `rig` to the height of `target`, then pose it so each bone starts at the same-named bone of `target` and
    reaches its tail: a swing (no twist) from the bone's own rest direction plus a stretch along it, set parent
    before child."""
    if not own_joints:
        rig.scale *= fitlib.height_ratio(rig, "mixamo", target, "mixamo")
        bpy.context.view_layer.update()
    tw = target.matrix_world
    rw_inv = rig.matrix_world.inverted()
    order = []

    def walk(b):
        order.append(b)
        for c in b.children:
            walk(c)

    for b in rig.pose.bones:
        # each bone's stretch is its own: a child inheriting it would shear
        b.bone.inherit_scale = "NONE"
        if b.parent is None:
            walk(b)
    canon = lambda n: n.split(":")[-1]  # noqa: E731
    spine = fitlib.spine_targets({canon(b.name): rig.matrix_world @ b.head_local for b in rig.data.bones},
                                 {canon(b.name): tw @ b.head_local for b in target.data.bones})
    for pb in order:
        tb = target.data.bones.get(pb.name)
        if not tb:
            continue
        head = rw_inv @ spine.get(canon(pb.name), tw @ tb.head_local)
        tail = rw_inv @ tw @ tb.tail_local
        nxt = fitlib.SPINE[fitlib.SPINE.index(canon(pb.name)) + 1] if canon(pb.name) in fitlib.SPINE[:-1] else None
        if nxt and nxt in spine:
            tail = rw_inv @ spine[nxt]
        elif nxt:
            tail = rw_inv @ tw @ target.data.bones[pb.name.replace(canon(pb.name), nxt)].head_local
        rest = pb.bone.matrix_local
        d_rest = (rest.to_3x3() @ Vector((0, 1, 0))).normalized()
        d_new = tail - head
        swing = d_rest.rotation_difference(d_new.normalized()).to_matrix()
        stretch = 1.0 if own_joints else d_new.length / pb.bone.length
        m = (swing @ rest.to_3x3()).to_4x4() @ Matrix.Diagonal((1, stretch, 1, 1))
        m.translation = pb.matrix.translation.copy() if own_joints else head
        pb.matrix = m
        bpy.context.view_layer.update()


def skin_color(pieces):
    """Eve's skin tone: the mean of her diffuse texture over her neck, in linear RGB."""
    o = pieces["head"]
    me = o.data
    mat = me.materials[0]
    bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    node = bsdf.inputs["Base Color"].links[0].from_node
    while node.type != "TEX_IMAGE":
        node = node.inputs[0].links[0].from_node
    img = node.image
    w, h = img.size
    px = img.pixels[:]
    vr = body_regions.vertex_regions(o, SKELETON)
    uv = me.uv_layers.active.data
    acc, n = Vector((0, 0, 0)), 0
    for p in me.polygons:
        # neck skin: faces riding the neck bone, inside the face/neck UV island (left of 0.41)
        if not all(vr[i].get("neck", 0) > 0.5 for i in p.vertices):
            continue
        for li in p.loop_indices:
            u, v = uv[li].uv
            if u > 0.41 or v < 0.58:
                break
            k = (int(v % 1 * (h - 1)) * w + int(u % 1 * (w - 1))) * 4
            acc += Vector(px[k:k + 3])
            n += 1
    c = acc / max(n, 1)
    lin = [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c]
    print("SKIN sRGB", [round(x, 3) for x in c], "samples", n)
    return lin


FEMALE = {"gender": 0.0, "age": 0.45, "muscle": 0.45, "weight": 0.2, "proportions": 1.0, "height": 0.5, "cupsize": 0.45, "firmness": 0.8}
MALE = {"gender": 1.0, "age": 0.45, "muscle": 0.55, "weight": 0.3, "proportions": 1.0, "height": 0.5}
BASE_URL = "/models/chars/eve_base.glb"


def make_body(arm, macro_values=FEMALE, own_joints=False):
    """An MPFB body (MakeHuman, CC0) with these macros, fitted to `arm` and baked. own_joints: the body keeps its
    rig's size and joints (limbs only turned to `arm`'s directions) and those joints are returned
    too, {bone name: (head, tail)} in world space, for `arm` to take."""
    hs, ts = mpfb()
    macro = ts.get_default_macro_info_dict()
    macro.update(macro_values)
    # detailed helpers keep the joint-* cubes the rig is fitted to; without them it falls back to a stock T-pose
    human = hs.create_human(macro_detail_dict=macro, detailed_helpers=True, extra_vertex_groups=False)
    rig = hs.add_builtin_rig(human, "mixamo")
    # every bone onto Eve's, then bake: shape keys, helper mask and pose all go into the mesh. Linear skinning for
    # the bake: dual quaternions ("preserve volume") ignore the bones' stretch and tear the arms
    for m in human.modifiers:
        if m.type == "ARMATURE":
            m.use_deform_preserve_volume = False
    pose_to(rig, arm, own_joints)
    joints = {pb.name: (rig.matrix_world @ pb.head, rig.matrix_world @ pb.tail) for pb in rig.pose.bones}
    body = baked_copy(human, "base_body")
    for o in (human, rig):
        bpy.data.objects.remove(o, do_unlink=True)
    body.data.transform(body.matrix_world)
    body.matrix_world = Matrix()
    # MPFB's own groups beyond the skeleton are dropped; the mixamorig:* weights carry over by name
    for g in [g for g in body.vertex_groups if not g.name.startswith("mixamorig:")]:
        body.vertex_groups.remove(g)
    body.parent = arm
    body.matrix_parent_inverse = arm.matrix_world.inverted()
    mod = body.modifiers.new("Armature", "ARMATURE")
    mod.object = arm
    return (body, joints) if own_joints else body


def underwear(body, arm, top=True):
    """Plain dark briefs (and a top) as vertex colour (white = skin), so the bare base body is never nude. Briefs, not
    shorts: they show under revealing outfits."""
    aw = arm.matrix_world
    z = {n: (aw @ arm.data.bones["mixamorig:" + n].head_local).z for n in ("Hips", "LeftUpLeg", "Spine2", "Neck")}
    me = body.data
    mw = body.matrix_world
    vr = body_regions.vertex_regions(body, SKELETON)
    chest_lo = z["Spine2"] - 0.02
    chest_hi = z["Spine2"] + (z["Neck"] - z["Spine2"]) * 0.55
    def band(h, lo, hi, soft=0.016):
        return min(max((h - lo) / soft + 0.5, 0), 1) * min(max((hi - h) / soft + 0.5, 0), 1)

    cloth = []
    for v in me.vertices:
        h = (mw @ v.co).z
        limb = sum(vr[v.index].get(r, 0) for r in ("arms_upper", "arms_lower", "hands", "neck", "head"))
        k = max(band(h, z["LeftUpLeg"] - 0.03, z["Hips"] + 0.02), band(h, chest_lo, chest_hi) if top else 0)
        cloth.append(k * min(max((0.75 - limb) * 4, 0), 1))
    col = me.color_attributes.new("Col", "BYTE_COLOR", "CORNER")
    for l in me.loops:
        k = cloth[l.vertex_index]
        col.data[l.index].color = (*(1 - 0.91 * k,) * 3, 1)
    me.color_attributes.active_color = col


# ---------------------------------------------------------------- export

def tris(o):
    return sum(len(p.vertices) - 2 for p in o.data.polygons)


def export(objs, path, fmt, anims, **kw):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=path, export_format=fmt, use_selection=True, export_animations=anims,
        export_animation_mode="NLA_TRACKS", export_image_format="JPEG", export_jpeg_quality=90,
        export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=6, export_vertex_color="ACTIVE", **kw,
    )


def pack_glb(gltf_path, glb_path):
    """A .gltf + its single .bin as one .glb; images stay external, by URI."""
    with open(gltf_path) as f:
        j = json.load(f)
    base = os.path.dirname(gltf_path)
    bin_path = os.path.join(base, j["buffers"][0]["uri"])
    with open(bin_path, "rb") as f:
        data = f.read()
    del j["buffers"][0]["uri"]
    js = json.dumps(j, separators=(",", ":")).encode()
    js += b" " * (-len(js) % 4)
    data += b"\0" * (-len(data) % 4)
    with open(glb_path, "wb") as f:
        f.write(struct.pack("<III", 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(data)))
        f.write(struct.pack("<II", len(js), 0x4E4F534A) + js)
        f.write(struct.pack("<II", len(data), 0x004E4942) + data)
    os.remove(gltf_path)
    os.remove(bin_path)
    return j


def build(arm, bodies, out_dir, max_px=1024):
    os.makedirs(os.path.join(out_dir, "pieces"), exist_ok=True)
    pieces = split_eve(arm, bodies[0])
    body = make_body(arm)
    skin = bpy.data.materials.new("eve_skin")
    skin.use_nodes = True
    bsdf = next(n for n in skin.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    # Eve's skin texture carries baked shading a flat colour lacks: a touch darker, and her roughness
    bsdf.inputs["Base Color"].default_value = (*(c * SKIN_SHADE for c in skin_color(pieces)), 1)
    bsdf.inputs["Roughness"].default_value = 0.85
    regions = body_regions.assign(body, SKELETON, skin)
    print("BODY tris", tris(body), "regions", regions)
    # what each piece hides is measured on the body as it is; then each piece gets a morph target on the body,
    # fit_<piece id>, that pulls the body inside it where it leaves the body showing. The game turns a piece's
    # morph on while it is worn, so the body keeps its own shape under nothing
    cover, hides = {}, {}
    for slot, o in pieces.items():
        cover[slot] = fitlib.coverage(body, arm, o)
        hides[slot] = sorted(({r for r, c in cover[slot].items() if c >= HIDE_AT} | set(ALSO_HIDES.get(slot, []))) - set(NEVER_HIDES.get(slot, [])))
    names = {g.index: g.name[7:] for g in body.vertex_groups if g.name.startswith("region_")}
    regions_of = [{names[g.group] for g in v.groups if g.group in names} for v in body.data.vertices]
    body.shape_key_add(name="Basis", from_mix=False)
    for slot, o in pieces.items():
        delta = fitlib.radial_fit(body, arm, [o], only={i for i, rs in enumerate(regions_of) if rs - set(hides[slot])}, apply=False)
        key = body.shape_key_add(name="fit_" + o.name, from_mix=False)
        for k, d in zip(key.data, delta):
            k.co += d
        print("FIT", o.name, "moves", sum(d.length > 1e-6 for d in delta))
    underwear(body, arm)

    for img in bpy.data.images:
        w, h = img.size
        if max(w, h) > max_px:
            s = max_px / max(w, h)
            img.scale(int(w * s), int(h * s))

    report = {"base": {"tris": tris(body), "regions": regions}, "pieces": {}}
    export([arm, body], os.path.join(out_dir, "eve_base.glb"), "GLB", True)
    for slot, o in pieces.items():
        pid = o.name
        gl = os.path.join(out_dir, "pieces", pid + ".gltf")
        export([arm, o], gl, "GLTF_SEPARATE", False, export_texture_dir="textures")
        j = pack_glb(gl, os.path.join(out_dir, "pieces", pid + ".glb"))
        data = {"id": pid, "slot": slot, "glb": f"{pid}.glb", "skeleton": SKELETON, "base": BASE_URL, "hides": hides[slot], "tris": tris(o)}
        with open(os.path.join(out_dir, "pieces", pid + ".json"), "w") as f:
            json.dump(data, f, indent=2)
        report["pieces"][pid] = {**data, "coverage": {r: round(c, 3) for r, c in sorted(cover[slot].items())},
                                 "images": [i.get("uri") for i in j.get("images", [])]}
        print("PIECE", pid, slot, "tris", tris(o), "hides", hides[slot])
    report["textures"] = {i.name: list(i.size) for i in bpy.data.images}
    manifest = {"skeleton": SKELETON, "base": "eve_base.glb", "pieces": [f"pieces/{o.name}.json" for o in pieces.values()],
                "default": [o.name for o in pieces.values()]}
    with open(os.path.join(out_dir, "outfit.json"), "w") as f:
        json.dump(manifest, f, indent=2)
    with open(os.path.join(out_dir, "kit_report.json"), "w") as f:
        json.dump(report, f, indent=1)
