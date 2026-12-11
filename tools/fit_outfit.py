"""Fit another character's clothing to a base body: one outfit piece per slot, on the base body's skeleton.

blender -b -P tools/fit_outfit.py -- SOURCE BASE.glb OUT_DIR NAME [options]

  SOURCE        a skinned character in T-pose (.fbx or .glb): a Mixamo character, or a Tripo model rigged by Mixamo
  BASE.glb      the base body: skeleton + body cut into region_* materials (eve_kit.py writes one)
  OUT_DIR       kit folder written: outfit.json, fit_report.json, pieces/<NAME>_<slot>.glb|json, pieces/textures/
  NAME          piece id prefix

  --src-skeleton S   SOURCE's skeleton in src/data/outfits/skeletons.json (default mixamo)
  --skeleton S       BASE's skeleton (default mixamo)
  --base-url URL     outfit.json "base" (default /models/chars/<BASE file name>)
  --slots a,b        only these slots (default every slot found)
  --tol M            a source face within M of the base body's surface with the skin tone of the source's face is
                     skin (default 0.03)
  --clearance M      garment kept this far outside the base body (default 0.004)
  --max-tris N       pieces decimated to at most N triangles (default 15000)
  --max-px N         textures scaled down to N px (default 1024)
  --skin m1,m2       source materials that are always skin
  --cloth m1,m2      source materials that are always clothing
  --head             also export the source's own head (face, eyes, mouth, neck skin, brows) as a head piece that
                     hides the base head; its JSON carries the skin colour the body takes while it is worn

Garment-only sources (a Tripo garment: jacket, trousers, boots; no body, no rig), docs/tripo-outfit-guide.md:
  --garment SLOT     SOURCE is one garment for SLOT (torso, legs, feet, hands, head, hair): placed on the base body
                     from anchors (see place_garment), then fitted as below
  --no-align         SOURCE is already in place on the base body (an MPFB asset baked by mpfb_asset.py)
  --garment auto     with --no-align: SOURCE holds several garments in place (an MPFB suit: shirt and trousers); each
                     loose part goes to the slot of the body regions under most of it, as for a whole character
  --turn DEG         turn it about the vertical first (a garment facing the wrong way)
  --scale S          multiply the anchored scale; --offset X,Y,Z move it after (metres, Z up, -Y forward)
  --ease E           torso: chest width over the body's (default 1.06); --hem knee: trousers end at the knee

Steps: (1) align: every source bone posed onto the same bone of the base skeleton (swing + stretch), mesh baked, so the
source takes the base body's proportions; (2) separate: a face is skin when it lies near the base body and has the skin
tone of the source's own face, or lies inside the body / on or behind the source's own face skin (eyes, lips, mouth);
labels are smoothed over neighbours, loose parts mostly one kind go whole, small clothing islands on skin become skin;
clothing goes to slots by the body region under it; (3) per slot: decimate, shrinkwrap out of the base body (only what
is inside it moves), skin weights from the base body (Data Transfer, nearest face interpolated, 4 per vertex), regions
it covers >= 90% listed in "hides"; (4) export bound to the base skeleton, textures by URI.

Where it fails (detectable cases are written to fit_report.json as warnings):
  - Skin-coloured clothing (beige, tan) close to the body is taken for skin; skin painted with tattoos, make-up or
    heavy baked shadow may be taken for clothing. Name the material with --cloth / --skin, or change --tol.
  - Untextured sources: skin by distance only, so tight clothing is lost.
  - Fused meshes (Tripo, many Mixamo game characters): the cut follows faces, so hems and skin borders are jagged.
  - Anything that pierces the head (hair pins, horns through the scalp) is dropped with the inside of the head.
  - Hair the colour of skin (blonde) is found only as its own loose part standing off the face; blonde hair fused to
    the face mesh is taken for skin. Hair painted on the scalp texture under the hair cards stays with the head: the
    piece shows the wearer's scalp through its gaps.
  - Shoes hide the base feet once they cover 25% of them (toes reach past the caps at rest); open sandals then leave
    the foot missing between straps.
  - Pale skin is close to grey: grey clothing is told apart by a tighter tone test, so heavily shadowed pale skin
    may be taken for clothing.
  - A garment spanning slots (a dress, a sash joined to a skirt) goes whole to the slot most of it covers; one with
    less than 60% over any slot (a jumpsuit) is cut along the base body's region seams: straight cuts at the joints,
    and each part only hides what it covers.
  - Small clothing bits standing over 6 cm off the body are dropped (rings left hanging where a ribbon was cut away),
    so are small props held away from it.
  - Shrinkwrap moves vertices only: long faces over a rounder body (a slim source's suit on a broad chest) cut through
    it between them. Such faces are split and wrapped again, up to twice the piece's triangles; past that the body
    may show through at the widest curves.
  - Shrinkwrap only clears the base body at rest; pieces from different sources can cross each other when mixed.
  - Weights come from the body under the garment: long skirts, coats and ribbons bend with the legs, not like cloth.
  - Unmatched source bones (extra twist, ribbon or prop bones) are left at rest: their vertices may shear.
  - The base body keeps its shape under these pieces (no fit morph): a body much bulkier than the base pokes through
    only where the source's clothing was tighter than the base body.
"""
import json
import math
import os
import sys
from collections import Counter, defaultdict

import bmesh
import bpy
import numpy as np
from mathutils.bvhtree import BVHTree
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "blender"))
import body_regions  # noqa: E402
import eve_kit  # noqa: E402
import fitlib  # noqa: E402

HIDE_AT = 0.9
# toes reach past a shoe's cap in rest pose: a shoe covering this share of the feet hides them
FEET_AT = 0.25
SLOT_OF_REGION = {"head": "hair", "neck": "accessory", "torso": "torso", "arms_upper": "torso", "arms_lower": "hands",
                  "hands": "hands", "hips": "legs", "legs_upper": "legs", "legs_lower": "legs", "feet": "feet"}
# a garment-only source has no gloves or headwear among its parts: sleeves, cuffs, collars and ties go with the top
GARMENT_SLOT_OF_REGION = {**SLOT_OF_REGION, "arms_lower": "torso", "hands": "torso", "neck": "torso", "head": "torso"}
MIN_FACES = 8
ISLAND = 60
# shrinkwrap and split the faces that still dip into the body, at most this many times
SAG_PASSES = 4
# regions a piece covers this much of (and does not hide) sink a little under it in the game
COVER_AT = 0.5
# faces with no edge this long are left as they are
SAG_EDGE = 0.01
# nor once the piece has grown this many times over
SAG_GROWTH = 2
SKIN_SHARE, CLOTH_SHARE = 0.85, 0.15
# skin: chroma (r, g over r+g+b) this close to the source's face; anything this far inside the body, and loose parts
# with this share of their faces that far inside
SKIN_CHROMA = 0.07
# the tone test this many times looser on the head
HEAD_TONE = 2
# clothing islands under this many faces lying further than this off the body are dropped
FLOAT_FACES, FLOAT_OFF = 300, 0.06
SMOOTH = 3
DEEP = 0.01
DEEP_SHARE = 0.5
ON_SKIN = 0.003
# a loose part over the head, apart from the face itself, of this many faces standing this far off the source's own
# face is hair or headwear, whatever its colour
HAIR_FACES = 100
# a garment with less than this share over one slot's regions is cut into slots along the region seams
SPLIT_AT = 0.6
HAIR_OFF = 0.005


def opts(argv):
    pos, kw = [], {}
    i = 0
    while i < len(argv):
        a = argv[i]
        if a.startswith("--"):
            # a flag with no value (--head, --no-align) is "1"
            has = i + 1 < len(argv) and not argv[i + 1].startswith("--")
            kw[a[2:].replace("-", "_")] = argv[i + 1] if has else "1"
            i += 2 if has else 1
        else:
            pos.append(a)
            i += 1
    return pos, kw


def import_any(path):
    before = set(bpy.context.scene.objects)
    if path.lower().endswith(".fbx"):
        bpy.ops.import_scene.fbx(filepath=path)
    else:
        bpy.ops.import_scene.gltf(filepath=path)
    new = [o for o in bpy.context.scene.objects if o not in before]
    arm = next(o for o in new if o.type == "ARMATURE")
    meshes = [o for o in new if o.type == "MESH"]
    for o in new:
        if o is not arm and o not in meshes:
            bpy.data.objects.remove(o, do_unlink=True)
    return arm, meshes


def at_rest(arm):
    if arm.animation_data:
        arm.animation_data.action = None
        for t in arm.animation_data.nla_tracks:
            t.mute = True
    for pb in arm.pose.bones:
        pb.matrix_basis.identity()
    bpy.context.view_layer.update()


def select(objs, active=None):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = active or objs[0]


# ---------------------------------------------------------------- (1) align

def align(src, dst, src_skel, dst_skel):
    """Scale `src` to the height of `dst`, then pose it so each bone starts where the same bone of `dst` starts and
    reaches toward the same child: a swing from its rest direction to its child's plus a stretch along its own axis,
    parent before child.
    Uses joint positions only, so the target's bone tails (a guess after a glTF import) don't matter."""
    dmap = {body_regions.canonical(b.name, dst_skel): b for b in dst.data.bones}
    canon = {b.name: body_regions.canonical(b.name, src_skel) for b in src.data.bones}
    # first the whole source to the target's height: what is left for each bone's stretch is proportion, not size,
    # and a bone stretched only along its length thickens or thins
    src.scale *= fitlib.height_ratio(src, src_skel, dst, dst_skel)
    bpy.context.view_layer.update()
    tw = dst.matrix_world
    rw_inv = src.matrix_world.inverted()
    where = {c: rw_inv @ tw @ b.head_local for c, b in dmap.items()}
    where.update(fitlib.spine_targets({canon[b.name]: b.head_local.copy() for b in src.data.bones}, where))
    order = []

    def walk(b):
        order.append(b)
        for c in b.children:
            walk(c)

    for pb in src.pose.bones:
        pb.bone.inherit_scale = "NONE"
        if pb.parent is None:
            walk(pb)
    matched = 0
    for pb in order:
        c = canon[pb.name]
        if c not in where:
            continue
        rest = pb.bone.matrix_local
        y = (rest.to_3x3() @ Vector((0, 1, 0))).normalized()
        kids = [k for k in pb.bone.children if canon[k.name] in where and (k.head_local - pb.bone.head_local).length > 1e-4]
        m3 = rest.to_3x3()
        if kids:
            k = max(kids, key=lambda k: (k.head_local - pb.bone.head_local).normalized().dot(y))
            d_rest = k.head_local - pb.bone.head_local
            d_new = where[canon[k.name]] - where[c]
            swing = d_rest.normalized().rotation_difference(d_new.normalized()).to_matrix()
            m = (swing @ m3).to_4x4() @ Matrix.Diagonal((1, d_new.length / d_rest.length, 1, 1))
        else:
            parent = pb.parent
            swing = (parent.matrix.to_3x3().normalized() @ parent.bone.matrix_local.to_3x3().inverted()) if parent else Matrix()
            m = (swing @ m3).to_4x4()
        m.translation = where[c]
        pb.matrix = m
        bpy.context.view_layer.update()
        matched += 1
    return matched, sorted(n for n, c in canon.items() if c not in where)


# ---------------------------------------------------------------- (2) separate

def loose_parts(me):
    nb = defaultdict(list)
    for e in me.edges:
        a, b = e.vertices
        nb[a].append(b)
        nb[b].append(a)
    part = [-1] * len(me.vertices)
    n = 0
    for s in range(len(me.vertices)):
        if part[s] >= 0:
            continue
        stack = [s]
        part[s] = n
        while stack:
            x = stack.pop()
            for y in nb[x]:
                if part[y] < 0:
                    part[y] = n
                    stack.append(y)
        n += 1
    return part


def chroma(c):
    t = float(c.sum()) + 1e-4
    return np.array((c[0] / t, c[1] / t)), t / 3


def separate(src, body, tol, skin_mats, cloth_mats, warn):
    """Per source face: (is clothing, region of the base body under it).

    A face is skin when it lies within `tol` of the base body's surface (or inside it) and its texture has the
    source's skin tone: the median colour of the faces on the base body's face. Faces inside the body that face in, or
    lie deep in it, are always skin (mouth, eye sockets). Whole loose parts that are mostly one kind go that way."""
    tree = fitlib.tree_of(body)
    region = [body.data.materials[p.material_index].name.removeprefix("region_") for p in body.data.polygons]
    me = src.data
    mw = src.matrix_world
    dist, reg = [], []
    for v in me.vertices:
        p = mw @ v.co
        co, n, i, _ = tree.find_nearest(p)
        dist.append((p - co).dot(n))
        reg.append(region[i])
    fd = [sum(dist[v] for v in p.vertices) / len(p.vertices) for p in me.polygons]
    col = fitlib.face_colors(me)
    face = [c for c, d, p in zip(col, fd, me.polygons) if c is not None and abs(d) < 0.012
            and all(reg[v] == "head" for v in p.vertices)]
    if face:
        ref = np.median(np.array([chroma(c)[0] for c in face]), axis=0)
        lum = float(np.median([chroma(c)[1] for c in face]))
        # pale skin lies close to grey: grey clothing must not pass for it
        near = min(SKIN_CHROMA, 0.5 * float(np.linalg.norm(ref - 1 / 3)))
    else:
        warn.append("no textured faces on the head: skin by distance only")

    def skin_tone(c, head):
        if not face:
            return True
        ch, l = chroma(c)
        # a face's own skin varies more (stubble, blush, lit cheeks) and no clothing lies on it
        return np.linalg.norm(ch - ref) < near * (HEAD_TONE if head else 1) and 0.4 * lum < l < 2.2 * lum

    face_reg = [Counter(reg[v] for v in p.vertices).most_common(1)[0][0] for p in me.polygons]
    # heads, necks and hands differ most between bodies: skin there may stand further off the base body
    reach = [tol * (2 if r in ("head", "neck", "hands") else 1) for r in face_reg]
    # inner faces: inside the base body and turned in (mouth, eye sockets, the inside of a hair cap), or deep inside
    # it. Never clothing, whatever their neighbours: shrinkwrap would turn them inside out onto the body
    inner = []
    rot = mw.to_3x3()
    for p, d in zip(me.polygons, fd):
        c = mw @ p.center
        co, n, _, _ = tree.find_nearest(c)
        inside = (c - co).dot(n) < 0
        # inside the base head is under the base head: mouth, sockets, lashes the head would cover anyway
        head = face_reg[p.index] == "head"
        # deep inside the base body only means mouth or sockets on the head: a slimmer source's tight boots and
        # sleeves lie deep inside the base limbs too
        inner.append((head and (d < -DEEP or inside)) or (inside and (rot @ p.normal).normalized().dot(n) < -0.2))
    skin = [k or (d < r and (skin_tone(c, g == "head") if c is not None else not face))
            for k, d, c, r, g in zip(inner, fd, col, reach, face_reg)]
    # each face takes the kind most of its edge neighbours and itself have, a few times over: smooths the noise of
    # texture samples (shadowed skin, skin-brown hair) along the real boundaries
    by_edge = defaultdict(list)
    for p in me.polygons:
        for k in p.edge_keys:
            by_edge[k].append(p.index)
    adj = [[q for k in p.edge_keys for q in by_edge[k] if q != p.index] for p in me.polygons]
    for _ in range(SMOOTH):
        skin = [2 * (skin[i] + sum(skin[j] for j in adj[i])) > 1 + len(adj[i]) if adj[i] else skin[i] for i in range(len(skin))]
    skin = [k or i for k, i in zip(skin, inner)]
    part = loose_parts(me)
    share = defaultdict(lambda: [0, 0])
    for p, k in zip(me.polygons, skin):
        share[part[p.vertices[0]]][0] += k
        share[part[p.vertices[0]]][1] += 1
    # parts mostly inside the base body, or inside or on the source's own skin, are eyes, lashes, teeth: skin, whatever
    # their colour
    b = bmesh.new()
    b.from_mesh(me)
    b.transform(mw)
    b.faces.ensure_lookup_table()
    own = BVHTree.FromPolygons([v.co.copy() for v in b.verts], [[v.index for v in f.verts] for f, k in zip(b.faces, skin) if k])
    b.free()
    # signed distance of each clothing face to the source's own skin
    own_d = []
    for p, k in zip(me.polygons, skin):
        hit = (None,) if k else own.find_nearest(mw @ p.center, 0.05)
        own_d.append(None if hit[0] is None else (mw @ p.center - hit[0]).dot(hit[1]))
    # on the head, what lies on or behind the source's own face is its lips, brows, mouth and eye sockets. Only
    # there: elsewhere open meshes give the test false signs
    inner = [i or (r == "head" and o is not None and o < ON_SKIN) for i, r, o in zip(inner, face_reg, own_d)]
    deep = defaultdict(int)
    for p, d, k, o in zip(me.polygons, fd, skin, own_d):
        deep[part[p.vertices[0]]] += face_reg[p.index] == "head" and (d < -DEEP or (not k and o is not None and o < ON_SKIN))
    for k, n in deep.items():
        if n >= DEEP_SHARE * share[k][1]:
            share[k][0] = share[k][1]
    hair = set()
    own_face = None
    by_part = defaultdict(list)
    for p in me.polygons:
        by_part[part[p.vertices[0]]].append(p.index)
    heads = [k for k, fs in by_part.items() if Counter(face_reg[f] for f in fs).most_common(1)[0][0] == "head"]
    if heads:
        own_face = max(heads, key=lambda k: len(by_part[k]))
        vs = [mw @ v.co for v in me.vertices]
        ft = BVHTree.FromPolygons(vs, [list(me.polygons[f].vertices) for f in by_part[own_face]])
        for k in heads:
            if k == own_face or len(by_part[k]) < HAIR_FACES:
                continue
            off = []
            for f in by_part[k]:
                c = mw @ me.polygons[f].center
                h = ft.find_nearest(c)
                if h[0] is not None:
                    off.append((c - h[0]).dot(h[1]))
            if off and float(np.median(off)) >= HAIR_OFF:
                hair.add(k)
    mats = [m.name if m else "" for m in me.materials]
    cloth, mixed = [], set()
    for p, k in zip(me.polygons, skin):
        m = mats[p.material_index] if mats else ""
        s = share[part[p.vertices[0]]]
        s = s[0] / s[1]
        if m in skin_mats:
            c = False
        elif part[p.vertices[0]] in hair:
            cloth.append(True)
            continue
        elif m in cloth_mats:
            c = True
        elif part[p.vertices[0]] == own_face:
            # the face's own mesh may run on into a whole suit: always face by face
            mixed.add(part[p.vertices[0]])
            c = not k
        elif s >= SKIN_SHARE:
            c = False
        elif s <= CLOTH_SHARE:
            c = True
        else:
            mixed.add(part[p.vertices[0]])
            c = not k
        cloth.append(c and not inner[p.index])
    if mixed:
        warn.append(f"{len(mixed)} loose part(s) both on and off the body: split face by face (jagged edges)")
    # specks: tiny islands of either kind take the kind around them; small clothing islands joined to skin
    # (eyelids, lip lines, ear tips the texture test missed) are skin too
    for keep in (True, False):
        other = {v for p, c in zip(me.polygons, cloth) if c != keep for v in p.vertices}
        for comp in fitlib.face_components(me, [i for i, c in enumerate(cloth) if c == keep]):
            attached = keep and any(v in other for f in comp for v in me.polygons[f].vertices)
            if len(comp) < MIN_FACES or (attached and len(comp) < ISLAND):
                for f in comp:
                    cloth[f] = not keep
    face_region = []
    for p in me.polygons:
        face_region.append(Counter(reg[v] for v in p.vertices).most_common(1)[0][0])
    # small bits of clothing standing well off the body (rings at the end of a ribbon that was cut away) float
    drop = 0
    for comp in fitlib.face_components(me, [i for i, c in enumerate(cloth) if c]):
        if len(comp) < FLOAT_FACES and float(np.median([fd[f] for f in comp])) > FLOAT_OFF:
            drop += 1
            for f in comp:
                cloth[f] = False
    if drop:
        warn.append(f"{drop} small floating part(s) dropped")
    by_mat = defaultdict(lambda: [0, 0])
    for p, c in zip(me.polygons, cloth):
        by_mat[mats[p.material_index] if mats else ""][c] += 1
    return cloth, face_region, {m: {"skin": s, "cloth": c} for m, (s, c) in by_mat.items()}


def slots_of(me, cloth, face_region, slot_of=SLOT_OF_REGION):
    """Clothing faces by slot: each connected garment goes whole to the slot most of it lies over."""
    out = defaultdict(list)
    for comp in fitlib.face_components(me, [i for i, c in enumerate(cloth) if c]):
        regs = Counter(face_region[f] for f in comp)
        by_slot = Counter()
        for r, n in regs.items():
            by_slot[slot_of.get(r, "torso")] += n
        slot, n = by_slot.most_common(1)[0]
        if n < SPLIT_AT * len(comp):
            # a suit: cut along the base body's region seams, its collar and hood with the torso
            for f in comp:
                r = face_region[f]
                out["torso" if r in ("head", "neck") else slot_of.get(r, "torso")].append(f)
            continue
        if slot == "legs" and regs["feet"] >= 0.25 * len(comp):
            slot = "feet"
        out[slot].extend(comp)
    return out


def cut(src, faces, name):
    o = src.copy()
    o.data = src.data.copy()
    o.name = o.data.name = name
    bpy.context.scene.collection.objects.link(o)
    keep = set(faces)
    b = bmesh.new()
    b.from_mesh(o.data)
    b.faces.ensure_lookup_table()
    bmesh.ops.delete(b, geom=[f for f in b.faces if f.index not in keep], context="FACES")
    bmesh.ops.delete(b, geom=[v for v in b.verts if not v.link_faces], context="VERTS")
    b.to_mesh(o.data)
    b.free()
    used = {p.material_index for p in o.data.polygons}
    for i in reversed(range(len(o.data.materials))):
        if i not in used:
            o.data.materials.pop(index=i)
    return o


# ---------------------------------------------------------------- (3) fit

def apply_mod(o, m):
    select([o])
    bpy.ops.object.modifier_apply(modifier=m.name)


def fit(piece, body, arm, max_tris, clearance, wrap=True):
    for m in list(piece.modifiers):
        piece.modifiers.remove(m)
    piece.parent = None
    piece.vertex_groups.clear()
    before = eve_kit.tris(piece)
    if before > max_tris:
        m = piece.modifiers.new("Decimate", "DECIMATE")
        m.ratio = max_tris / before
        apply_mod(piece, m)
    tree = fitlib.tree_of(body)
    cap = min(max_tris, SAG_GROWTH * eve_kit.tris(piece))
    for i in range(SAG_PASSES + 1 if wrap else 0):
        m = piece.modifiers.new("Shrinkwrap", "SHRINKWRAP")
        m.target = body
        m.wrap_method = "NEAREST_SURFACEPOINT"
        m.wrap_mode = "OUTSIDE"
        m.offset = clearance
        apply_mod(piece, m)
        if i == SAG_PASSES:
            break
        # long faces over a rounder body cut chords through it between their wrapped corners: split them and wrap again
        b = bmesh.new()
        b.from_mesh(piece.data)
        mw = piece.matrix_world
        sag = set()
        for f in b.faces:
            vs = [mw @ v.co for v in f.verts]
            if max((a - c).length for a, c in zip(vs, vs[1:] + vs[:1])) < SAG_EDGE:
                continue
            mid = sum(vs, Vector()) / len(vs)
            for p in [mid] + [(a + c) / 2 for a, c in zip(vs, vs[1:] + vs[:1])]:
                co, n, _, _ = tree.find_nearest(p)
                if co is not None and (p - co).dot(n) < 0:
                    sag |= set(f.edges)
                    break
        if sum(len(f.verts) - 2 for f in b.faces) > cap:
            sag = set()
        if sag:
            bmesh.ops.subdivide_edges(b, edges=list(sag), cuts=1, use_grid_fill=True)
            bmesh.ops.triangulate(b, faces=[f for f in b.faces if len(f.verts) > 4])
        b.to_mesh(piece.data)
        b.free()
        if not sag:
            break
    m = piece.modifiers.new("Weights", "DATA_TRANSFER")
    m.object = body
    m.use_vert_data = True
    m.data_types_verts = {"VGROUP_WEIGHTS"}
    m.vert_mapping = "POLYINTERP_NEAREST"
    m.layers_vgroup_select_src = "ALL"
    m.layers_vgroup_select_dst = "NAME"
    select([piece])
    bpy.ops.object.datalayout_transfer(modifier=m.name)
    apply_mod(piece, m)
    for g in [g for g in piece.vertex_groups if g.name.startswith("region_")]:
        piece.vertex_groups.remove(g)
    select([piece])
    bpy.ops.object.vertex_group_limit_total(group_select_mode="ALL", limit=4)
    bpy.ops.object.vertex_group_normalize_all(group_select_mode="ALL", lock_active=False)
    bpy.ops.object.vertex_group_clean(group_select_mode="ALL", limit=0.001)
    piece.parent = arm
    piece.matrix_parent_inverse = arm.matrix_world.inverted()
    piece.modifiers.new("Armature", "ARMATURE").object = arm
    return before


def images_of(o):
    out = set()
    for mat in o.data.materials:
        if mat and mat.node_tree:
            out |= {n.image for n in mat.node_tree.nodes if n.type == "TEX_IMAGE" and n.image}
    return out


# ---------------------------------------------------------------- garment-only sources (Tripo)

# material names of see-through layers over a head
OVERLAYS = ("spec", "cornea", "tear", "occlusion")
# scalp: a UV island above this fraction of the base head's height, this far from the skin colour, is headwear
SCALP_FROM = 0.62
SCALP_TONE = 0.18
SCALP_LIFT = 0.003
# below the brows, a face this much darker than the skin is a strap
STRAP_DARK = 0.6
# the chin strap rule stops this far up the base head (the mouth)
STRAP_CHIN = 0.45
SLOTS = ("head", "hair", "torso", "legs", "feet", "hands", "accessory")
# a jacket stands this much wider than the chest under it
EASE = 1.06


def import_garment(path):
    """A garment-only model (no body, no rig): its meshes joined into one, transforms applied."""
    before = set(bpy.context.scene.objects)
    ext = path.lower().rsplit(".", 1)[-1]
    if ext == "fbx":
        bpy.ops.import_scene.fbx(filepath=path)
    elif ext == "obj":
        bpy.ops.wm.obj_import(filepath=path)
    else:
        bpy.ops.import_scene.gltf(filepath=path)
    new = [o for o in bpy.context.scene.objects if o not in before]
    meshes = [o for o in new if o.type == "MESH"]
    if not meshes:
        raise SystemExit(f"{path}: no mesh")
    for o in meshes:
        o.parent = None
        o.modifiers.clear()
        o.vertex_groups.clear()
        if o.data.shape_keys:
            o.shape_key_clear()
    for o in new:
        if o not in meshes:
            bpy.data.objects.remove(o, do_unlink=True)
    select(meshes)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    if len(meshes) > 1:
        bpy.ops.object.join()
    return meshes[0]


def place_garment(o, slot, body, arm, skel, kw, warn):
    """Scale (uniformly) and move a T-pose garment onto the base body from simple anchors:
    torso   top at the shoulders, width of the chest band at the chest (Spine2) height, times --ease (1.06)
    legs    waistband at the hips (+6 cm), hem halfway from the ankles to the ground (--hem knee for shorts)
    feet    soles on the ground, length of the base feet
    hands   span of the base hands, centred on them
    head/hair  width of the base head, top on top of the head
    --turn DEG first turns it about the vertical; --scale S and --offset X,Y,Z adjust the result."""
    if "turn" in kw:
        o.rotation_euler.z = math.radians(float(kw["turn"]))
        select([o])
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=False)
    aw = arm.matrix_world
    joint = {body_regions.canonical(b.name, skel): aw @ b.head_local for b in arm.data.bones}
    names = {g.index: g.name.removeprefix("region_") for g in body.vertex_groups if g.name.startswith("region_")}
    bw = body.matrix_world
    reg = defaultdict(list)
    for v in body.data.vertices:
        for g in v.groups:
            if g.group in names:
                reg[names[g.group]].append(tuple(bw @ v.co))
    reg = {k: np.array(v) for k, v in reg.items()}
    g = np.array([tuple(o.matrix_world @ v.co) for v in o.data.vertices])
    lo, hi = g.min(0), g.max(0)

    def band(pts, z, half=0.03):
        sel = pts[np.abs(pts[:, 2] - z) < half]
        return sel if len(sel) else pts

    if slot == "torso":
        top = max(joint["LeftArm"].z, joint["RightArm"].z) + 0.05
        zc = joint["Spine2"].z
        chest = band(reg["torso"], zc)
        want = (chest[:, 0].max() - chest[:, 0].min()) * float(kw.get("ease", EASE))
        # the chest band lies (top - chest) below the garment's top once scaled: guess the scale from a jacket reaching
        # the hips, then settle it on the band's width. The band stays inside the garment's upper part
        def chest_band(s):
            gz = max(hi[2] - (top - zc) / s, hi[2] - 0.6 * (hi[2] - lo[2]))
            return band(g, gz, 0.03 / s)

        s = (top - joint["Hips"].z) / max(hi[2] - lo[2], 1e-6)
        for _ in range(8):
            gb = chest_band(s)
            s = want / max(gb[:, 0].max() - gb[:, 0].min(), 1e-6)
        gb = chest_band(s)
        anchor = np.array([(gb[:, 0].max() + gb[:, 0].min()) / 2, (gb[:, 1].max() + gb[:, 1].min()) / 2, hi[2]])
        dest = np.array([0.0, (chest[:, 1].max() + chest[:, 1].min()) / 2, top])
    elif slot == "legs":
        waist = joint["Hips"].z + 0.06
        # full-length trousers end between the ankle and the ground
        hem = joint["LeftLeg"].z if kw.get("hem") == "knee" else joint["LeftFoot"].z / 2
        s = (waist - hem) / max(hi[2] - lo[2], 1e-6)
        hips = band(reg["hips"], joint["Hips"].z, 0.05)
        anchor = np.array([(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, hi[2]])
        dest = np.array([0.0, (hips[:, 1].max() + hips[:, 1].min()) / 2, waist])
    elif slot == "feet":
        f = reg["feet"]
        s = (f[:, 1].max() - f[:, 1].min()) * 1.1 / max(hi[1] - lo[1], 1e-6)
        anchor = np.array([(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, lo[2]])
        dest = np.array([(f[:, 0].max() + f[:, 0].min()) / 2, (f[:, 1].max() + f[:, 1].min()) / 2, f[:, 2].min() - 0.005])
    elif slot == "hands":
        h = reg["hands"]
        s = (h[:, 0].max() - h[:, 0].min()) * 1.02 / max(hi[0] - lo[0], 1e-6)
        anchor = (lo + hi) / 2
        dest = (h.min(0) + h.max(0)) / 2
    elif slot in ("head", "hair"):
        h = reg["head"]
        s = (h[:, 0].max() - h[:, 0].min()) * (1.15 if slot == "hair" else 1.0) / max(hi[0] - lo[0], 1e-6)
        anchor = np.array([(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, hi[2]])
        dest = np.array([(h[:, 0].max() + h[:, 0].min()) / 2, (h[:, 1].max() + h[:, 1].min()) / 2, h[:, 2].max() + 0.02])
    else:
        raise SystemExit(f"--garment {slot}: no anchors for this slot; place it with --no-align, or --scale/--offset")
    s *= float(kw.get("scale", 1))
    off = np.array([float(x) for x in kw["offset"].split(",")]) if "offset" in kw else np.zeros(3)
    t = dest - s * anchor + off
    o.data.transform(Matrix.Translation(Vector(t.tolist())) @ Matrix.Scale(s, 4))
    if not 0.2 < s < 5:
        warn.append(f"garment scaled by {s:.3g}: check its units and that it is the {slot}")
    print("PLACE", slot, "scale", round(s, 4), "move", [round(x, 3) for x in t])
    return s


def regions_under(o, body):
    """Per face of `o`: the base body region nearest it (most of its vertices)."""
    tree = fitlib.tree_of(body)
    region = [body.data.materials[p.material_index].name.removeprefix("region_") for p in body.data.polygons]
    mw = o.matrix_world
    reg = [region[tree.find_nearest(mw @ v.co)[2]] for v in o.data.vertices]
    return [Counter(reg[v] for v in p.vertices).most_common(1)[0][0] for p in o.data.polygons]


def head_color(me, faces):
    """The source's skin colour (sRGB hex): the median texture colour over its head skin, eyes left out."""
    mats = [m.name if m else "" for m in me.materials]
    col = fitlib.face_colors(me)
    cs = [col[f] for f in faces if col[f] is not None and "eye" not in mats[me.polygons[f].material_index].lower()]
    if not cs:
        return None
    c = np.median(np.array(cs), axis=0)
    return "#" + "".join(f"{int(round(min(max(x, 0), 1) * 255)):02x}" for x in c)


def uv_islands(me, faces):
    """The given faces grouped by UV island (faces sharing a vertex and its UV)."""
    uv = me.uv_layers.active.data
    parent = {f: f for f in faces}

    def root(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    seen = {}
    for f in faces:
        for li in me.polygons[f].loop_indices:
            k = (me.loops[li].vertex_index, round(uv[li].uv.x, 4), round(uv[li].uv.y, 4))
            if k in seen:
                parent[root(f)] = root(seen[k])
            else:
                seen[k] = f
    out = defaultdict(list)
    for f in faces:
        out[root(f)].append(f)
    return list(out.values())


def scalp_clear(me, faces, keep, body, skin_hex):
    """Headwear modelled on a head piece shows once other hair is worn, or under an open collar. A UV island above the
    brows not of the skin tone (a cap, a plate) takes the colour of the scalp; a dark island below them at the back of
    the head (a headset strap, a neck band), or dark faces of the face's own island under the mouth (a chin strap),
    take the skin's.
    Both are laid down onto the base head; loose straps are dropped instead. Returns the faces dropped."""
    if not skin_hex:
        return set()
    g = next((g.index for g in body.vertex_groups if g.name == "region_head"), None)
    zs = [(body.matrix_world @ v.co).z for v in body.data.vertices if any(e.group == g for e in v.groups)]
    if not zs:
        return set()
    brow = min(zs) + SCALP_FROM * (max(zs) - min(zs))
    # the middle of the head, front to back (the body faces -Y)
    back = float(np.mean([(body.matrix_world @ v.co).y for v in body.data.vertices if any(e.group == g for e in v.groups)]))
    ref = np.array([int(skin_hex[i:i + 2], 16) / 255 for i in (1, 3, 5)])
    col = fitlib.face_colors(me)
    mats = [m.name.lower() if m else "" for m in me.materials]
    cand = [f for f in faces if f not in keep and col[f] is not None and "eye" not in mats[me.polygons[f].material_index]]
    if not cand:
        return set()
    bw = body.matrix_world
    tree = BVHTree.FromPolygons([bw @ v.co for v in body.data.vertices], [p.vertices for p in body.data.polygons])

    own = BVHTree.FromPolygons([v.co for v in me.vertices], [p.vertices for p in me.polygons])

    def enclosed(f):
        p = me.polygons[f]
        hit = own.ray_cast(p.center + p.normal * 0.001, p.normal, 0.05)[0]
        return hit is not None

    near = lambda f: np.linalg.norm(col[f] - ref)  # noqa: E731
    dark = lambda f: col[f].sum() < STRAP_DARK * ref.sum()  # noqa: E731
    z = lambda f: me.polygons[f].center.z  # noqa: E731
    islands = uv_islands(me, cand)
    main = max(islands, key=len)
    # on the face's own island only under the mouth (painted brows and lash lines are dark too)
    chin = min(zs) + STRAP_CHIN * (max(zs) - min(zs))
    cap, straps = [], [f for f in main if z(f) < chin and dark(f)]
    for isl in islands:
        if isl is main:
            continue
        if np.median([z(f) for f in isl]) > brow and np.median([near(f) for f in isl]) > SCALP_TONE:
            cap += isl
        # behind the head, or under the mouth and open to the outside: the mouth inside, lashes and lid lines are
        # dark islands too
        elif np.median([z(f) for f in isl]) < brow and np.mean([dark(f) for f in isl]) > 0.5 and (
                np.median([me.polygons[f].center.y for f in isl]) > back
                or (np.median([z(f) for f in isl]) < chin and np.mean([enclosed(f) for f in isl]) < 0.5)):
            straps += isl
    uv = me.uv_layers.active.data

    def paint(fs, src):
        at = sum((uv[i].uv for i in me.polygons[src].loop_indices), Vector((0, 0))) / me.polygons[src].loop_total
        for f in fs:
            me.polygons[f].material_index = me.polygons[src].material_index
            for i in me.polygons[f].loop_indices:
                uv[i].uv = at

    # the scalp around a cap, darkest quarter (hair painted on it, else shaded skin): the patch reads as a close crop
    ring = [f for f in set(cand) - set(cap) if z(f) > brow] or cand
    ring = sorted(ring, key=lambda f: col[f].sum())[:max(1, len(ring) // 4)]
    mid = np.median([col[f] for f in ring], axis=0)
    paint(cap, min(ring, key=lambda f: np.linalg.norm(col[f] - mid)))
    paint(straps, min(cand, key=near))
    # loose straps (sharing no vertex with the rest) are dropped; what else stands off the scalp is laid down onto
    # the base head, vertices shared with the rest staying where they are
    moved = set(cap) | set(straps)
    rest = {v for f in set(range(len(me.polygons))) - moved for v in me.polygons[f].vertices}
    loose = set()
    for isl in islands:
        if set(isl) <= set(straps) and not rest & {v for f in isl for v in me.polygons[f].vertices}:
            loose |= set(isl)
    for v in {v for f in moved for v in me.polygons[f].vertices} - rest:
        co = me.vertices[v].co
        hit, n, _, _ = tree.find_nearest(co)
        if hit is not None and (co - hit).dot(n) > SCALP_LIFT:
            me.vertices[v].co = hit + n * SCALP_LIFT
    print("SCALP cap faces", len(cap), "strap faces", len(straps), "dropped", len(loose))
    return loose

def main():
    (src_path, base_path, out_dir, name), kw = opts(sys.argv[sys.argv.index("--") + 1:])
    src_skel = kw.get("src_skeleton", "mixamo")
    skel = kw.get("skeleton", "mixamo")
    base_url = kw.get("base_url", "/models/chars/" + os.path.basename(base_path))
    only = set(kw["slots"].split(",")) if "slots" in kw else None
    tol = float(kw.get("tol", 0.03))
    clearance = float(kw.get("clearance", 0.004))
    max_tris = int(kw.get("max_tris", 15000))
    max_px = int(kw.get("max_px", 1024))
    skin_mats = set(kw["skin"].split(",")) if "skin" in kw else set()
    cloth_mats = set(kw["cloth"].split(",")) if "cloth" in kw else set()
    warn = []

    bpy.ops.wm.read_factory_settings(use_empty=True)
    arm, bodies = import_any(base_path)
    at_rest(arm)
    body = next(o for o in bodies if any(m and m.name.startswith("region_") for m in o.data.materials))
    for o in bodies:
        if o is not body:
            bpy.data.objects.remove(o, do_unlink=True)
    # glTF keeps no vertex groups but skin joints: the region_* groups fitlib.coverage reads come back from the materials
    for i, m in enumerate(body.data.materials):
        g = body.vertex_groups.new(name=m.name)
        g.add(sorted({v for p in body.data.polygons if p.material_index == i for v in p.vertices}), 1.0, "REPLACE")

    garment = kw.get("garment")
    skin_hex = None
    if garment:
        if garment not in (*SLOTS, "auto"):
            raise SystemExit(f"--garment: one of {SLOTS} or auto")
        o = import_garment(src_path)
        cloth, by_mat = [True] * len(o.data.polygons), {}
        if garment == "auto":
            if "no_align" not in kw:
                raise SystemExit("--garment auto: the garment must already be in place (--no-align)")
            slots = slots_of(o.data, cloth, regions_under(o, body), GARMENT_SLOT_OF_REGION)
            if only:
                slots = {k: f for k, f in slots.items() if k in only}
            print("AUTO slots", {k: len(f) for k, f in slots.items()})
            parts = {k: cut(o, f, f"{name}_{k}") for k, f in slots.items()}
            bpy.data.objects.remove(o, do_unlink=True)
        else:
            o.name = o.data.name = f"{name}_{garment}"
            if "no_align" not in kw:
                place_garment(o, garment, body, arm, skel, kw, warn)
            parts = {garment: o}
        pieces = {k: (p, fit(p, body, arm, max_tris, clearance)) for k, p in parts.items()}
        os.makedirs(os.path.join(out_dir, "pieces"), exist_ok=True)
    else:
        pieces, cloth, by_mat, skin_hex = from_character(src_path, body, arm, src_skel, skel, name, out_dir, only, tol,
                                                         skin_mats, cloth_mats, max_tris, clearance, kw, warn)
    export_kit(pieces, body, arm, skel, base_url, src_path, out_dir, tol, cloth, by_mat, skin_hex, max_px, warn)


def from_character(src_path, body, arm, src_skel, skel, name, out_dir, only, tol, skin_mats, cloth_mats, max_tris,
                   clearance, kw, warn):
    src, meshes = import_any(src_path)
    src.animation_data_clear()
    select([src, *meshes], src)
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    if len(meshes) > 1:
        select(meshes)
        bpy.ops.object.join()
    mesh = meshes[0]
    for m in mesh.modifiers:
        if m.type == "ARMATURE":
            m.use_deform_preserve_volume = False
    matched, unmatched = align(src, arm, src_skel, skel)
    if unmatched:
        warn.append(f"{len(unmatched)} source bone(s) not on the base skeleton, left at rest: {unmatched[:8]}")
    print("ALIGN bones", matched, "unmatched", len(unmatched))
    fitted = eve_kit.baked_copy(mesh, name + "_src")
    for o in (mesh, src):
        bpy.data.objects.remove(o, do_unlink=True)

    cloth, face_region, by_mat = separate(fitted, body, tol, skin_mats, cloth_mats, warn)
    print("SEPARATE skin", cloth.count(False), "cloth", cloth.count(True), "by material", by_mat)
    slots = slots_of(fitted.data, cloth, face_region)
    if only:
        slots = {s: f for s, f in slots.items() if s in only}
    if not slots:
        warn.append("no clothing found")

    os.makedirs(os.path.join(out_dir, "pieces"), exist_ok=True)
    pieces = {}
    # brows and lashes found as "hair" belong to the face when the head is taken too: by material when the source
    # names them (the rest, a headset strap or a hair tie, is dropped), else small "hair" is taken for them
    brows = []
    if "head" in kw and 0 < len(slots.get("hair", ())) < HAIR_FACES:
        hair = slots.pop("hair")
        mats = [m.name.lower() if m else "" for m in fitted.data.materials]
        named = [f for f in hair if any(w in mats[fitted.data.polygons[f].material_index] for w in ("brow", "lash"))]
        brows = named or hair
    for slot, faces in sorted(slots.items()):
        o = cut(fitted, faces, f"{name}_{slot}")
        pieces[slot] = (o, fit(o, body, arm, max_tris, clearance))
    skin_hex = None
    if "head" in kw:
        # the source's own head (face, eyes, mouth, neck skin) as the head piece, kept as it is: not wrapped
        mats = [m.name.lower() if m else "" for m in fitted.data.materials]
        # transparent overlays (eye gloss, corneas, tear lines) export opaque: left out
        faces = [i for i, c in enumerate(cloth) if not c and face_region[i] in ("head", "neck")
                 and not any(w in mats[fitted.data.polygons[i].material_index] for w in OVERLAYS)] + list(brows)
        if faces:
            skin_hex = head_color(fitted.data, faces)
            drop = scalp_clear(fitted.data, faces, set(brows), body, skin_hex)
            faces = [f for f in faces if f not in drop]
            o = cut(fitted, faces, f"{name}_head")
            pieces["head"] = (o, fit(o, body, arm, max_tris, clearance, wrap=False))
        else:
            warn.append("--head: no head skin found")
    bpy.data.objects.remove(fitted, do_unlink=True)
    return pieces, cloth, by_mat, skin_hex


def export_kit(pieces, body, arm, skel, base_url, src_path, out_dir, tol, cloth, by_mat, skin_hex, max_px, warn):

    for img in bpy.data.images:
        w, h = img.size
        if max(w, h) > max_px:
            s = max_px / max(w, h)
            img.scale(int(w * s), int(h * s))

    report = {"source": os.path.basename(src_path), "base": base_url, "tol": tol, "skin_faces": cloth.count(False),
              "cloth_faces": cloth.count(True), "materials": by_mat, "pieces": {}, "warnings": warn}
    for slot, (o, before) in pieces.items():
        cover = fitlib.coverage(body, arm, o)
        hides = sorted(r for r, c in cover.items() if c >= (FEET_AT if (slot, r) == ("feet", "feet") else HIDE_AT))
        if slot == "head" and skin_hex:
            # a whole head replaces the base head
            hides = sorted({*hides, "head"})
        if slot not in ("hair", "accessory") and not hides and max(cover.values(), default=0) < 0.3:
            warn.append(f"{o.name}: covers little of the body; bare skin taken for clothing? (try --tol or --skin)")
        gl = os.path.join(out_dir, "pieces", o.name + ".gltf")
        eve_kit.export([arm, o], gl, "GLTF_SEPARATE", False, export_texture_dir="textures")
        j = eve_kit.pack_glb(gl, os.path.join(out_dir, "pieces", o.name + ".glb"))
        data = {"id": o.name, "slot": slot, "glb": o.name + ".glb", "skeleton": skel, "base": base_url, "hides": hides, "tris": eve_kit.tris(o)}
        if slot == "head" and skin_hex:
            data["skin"] = skin_hex
        covers = sorted(r for r, c in cover.items() if c >= COVER_AT and r not in hides)
        if covers:
            data["covers"] = covers
        with open(os.path.join(out_dir, "pieces", o.name + ".json"), "w") as f:
            json.dump(data, f, indent=2)
        imgs = images_of(o)
        report["pieces"][o.name] = {**data, "source_tris": before, "coverage": {r: round(c, 3) for r, c in sorted(cover.items())},
                                    "images": [i.get("uri") for i in j.get("images", [])],
                                    "texture_bytes": sum(int(i.size[0] * i.size[1] * 4 * 4 / 3) for i in imgs)}
        print("PIECE", o.name, slot, "tris", before, "->", eve_kit.tris(o), "hides", hides)
    manifest = {"skeleton": skel, "base": base_url, "pieces": [f"pieces/{o.name}.json" for o, _ in pieces.values()],
                "default": [o.name for o, _ in pieces.values()]}
    with open(os.path.join(out_dir, "outfit.json"), "w") as f:
        json.dump(manifest, f, indent=2)
    with open(os.path.join(out_dir, "fit_report.json"), "w") as f:
        json.dump(report, f, indent=1)
    for w in warn:
        print("WARN", w)
    print("FINISHED", out_dir)


if __name__ == "__main__":
    main()
