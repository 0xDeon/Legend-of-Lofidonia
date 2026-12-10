"""Geometry and texture sampling shared by the outfit tools (eve_kit.py, fit_outfit.py): bodies and garments on one skeleton.

Every body vertex has an axis point: the nearest point on the bone that moves it most. Rays from that axis out
through the vertex say what lies over it: the innermost garment surface (radial_fit pulls the body inside it)
and whether a garment covers it at all (coverage).
"""
from collections import defaultdict

import bmesh
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from mathutils.geometry import intersect_point_line


def height_ratio(src, src_skel, dst, dst_skel):
    """How much taller `dst` stands than `src`: feet to head joint, world space."""
    import body_regions

    def span(arm, skel):
        at = {body_regions.canonical(b.name, skel): arm.matrix_world @ b.head_local for b in arm.data.bones}
        return at["Head"].z - min(at["LeftFoot"].z, at["RightFoot"].z)

    return span(dst, dst_skel) / span(src, src_skel)


SPINE = ("Hips", "Spine", "Spine1", "Spine2", "Neck")


def spine_targets(src_heads, dst_heads):
    """Where each spine joint of the source goes: the point at the same share of the target's spine length (hips to
    neck). Skeletons space their spine joints differently over much the same spine: joint for joint, one bone is
    squashed while the next is stretched; spread along the chain, every bone stretches alike.
    *_heads: canonical bone name -> joint position (one space for both)."""
    if not all(n in src_heads and n in dst_heads for n in SPINE):
        return {}

    def lengths(h):
        return [(h[b] - h[a]).length for a, b in zip(SPINE, SPINE[1:])]

    ls, ld = lengths(src_heads), lengths(dst_heads)
    out, at = {}, 0.0
    for i, n in enumerate(SPINE[1:-1], 1):
        at += ls[i - 1]
        f = at / sum(ls) * sum(ld)
        for j, seg in enumerate(ld):
            if f <= seg or j == len(ld) - 1:
                a, b = dst_heads[SPINE[j]], dst_heads[SPINE[j + 1]]
                out[n] = a.lerp(b, min(f / seg, 1.0) if seg else 0.0)
                break
            f -= seg
    return out


def tree_of(obj):
    b = bmesh.new()
    b.from_mesh(obj.data)
    b.transform(obj.matrix_world)
    t = BVHTree.FromBMesh(b)
    b.free()
    return t


def axes(body, arm):
    """Per vertex of `body`: (world position, axis point on its main bone)."""
    mw = body.matrix_world
    aw = arm.matrix_world
    seg = {}
    for b in arm.data.bones:
        seg[b.name] = (aw @ b.head_local, aw @ b.tail_local)
    names = {g.index: g.name for g in body.vertex_groups}
    out = []
    for v in body.data.vertices:
        p = mw @ v.co
        gs = [g for g in v.groups if names.get(g.group) in seg]
        if not gs:
            out.append((p, None))
            continue
        h, t = seg[names[max(gs, key=lambda g: g.weight).group]]
        q, f = intersect_point_line(p, h, t)
        out.append((p, h if f < 0 else t if f > 1 else q))
    return out


def first_hit(trees, origin, direction, reach):
    best = None
    for t in trees:
        hit = t.ray_cast(origin, direction, reach)
        if hit[0] is not None and (best is None or hit[3] < best):
            best = hit[3]
    return best


def radial_fit(body, arm, garments, clearance=0.004, slack=0.05, floor=0.45, relax=6, only=None, apply=True):
    """Pull every body vertex that reaches past the innermost garment over it back to `clearance` inside it,
    along the line from its bone axis. Garments further than `slack` beyond the vertex leave it alone; no vertex
    comes closer to its axis than `floor` of where it was; `only`: the vertex indices it may move.
    apply=False leaves the mesh as it is and returns the per-vertex moves (local space) instead of the count."""
    trees = [tree_of(g) for g in garments]
    me = body.data
    inv = body.matrix_world.inverted()
    delta = [Vector() for _ in me.vertices]
    for i, (p, a) in enumerate(axes(body, arm)):
        if a is None or (only is not None and i not in only):
            continue
        d = p - a
        dv = d.length
        if dv < 1e-5:
            continue
        d /= dv
        dg = first_hit(trees, a, d, dv + slack)
        if dg is None or dg - clearance >= dv:
            continue
        target = a + d * max(dg - clearance, dv * floor)
        delta[i] = inv.to_3x3() @ (target - p)
    nb = defaultdict(set)
    for e in me.edges:
        x, y = e.vertices
        nb[x].add(y)
        nb[y].add(x)
    # relax: blend each move toward its neighbours' mean, keeping the deeper so nothing pops back out
    for _ in range(relax):
        nxt = []
        for i, d in enumerate(delta):
            avg = sum((delta[j] for j in nb[i]), Vector()) / max(len(nb[i]), 1)
            nxt.append(d if d.length >= avg.length or (only is not None and i not in only) else d.lerp(avg, 0.5))
        delta = nxt
    if not apply:
        return delta
    moved = 0
    for v, d in zip(me.vertices, delta):
        if d.length > 1e-6:
            v.co += d
            moved += 1
    return moved


def coverage(body, arm, piece, reach=0.06):
    """Share of each body region's vertices that `piece` covers: the ray from the axis out through the vertex
    meets the piece within `reach` beyond it."""
    tree = tree_of(piece)
    names = {g.index: g.name[7:] for g in body.vertex_groups if g.name.startswith("region_")}
    hit, total = defaultdict(int), defaultdict(int)
    for v, (p, a) in zip(body.data.vertices, axes(body, arm)):
        regs = [names[g.group] for g in v.groups if g.group in names]
        if not regs or a is None:
            continue
        d = p - a
        dv = d.length
        h = dv > 1e-5 and tree.ray_cast(a, d / dv, dv + reach)[0] is not None
        for r in regs:
            total[r] += 1
            hit[r] += h
    return {r: hit[r] / total[r] for r in total}


def base_color_image(mat):
    if not (mat and mat.node_tree):
        return None
    bsdf = next((n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
    node = bsdf.inputs["Base Color"].links[0].from_node if bsdf and bsdf.inputs["Base Color"].links else None
    while node and node.type != "TEX_IMAGE":
        node = node.inputs[0].links[0].from_node if node.inputs and node.inputs[0].links else None
    return node.image if node else None


def face_colors(me):
    """Per face: its base colour texture at the face's UV centre (sRGB, 0-1), or None."""
    pix = {}
    for mat in me.materials:
        img = base_color_image(mat)
        if img and img not in pix and img.size[0]:
            a = np.empty(img.size[0] * img.size[1] * 4, np.float32)
            img.pixels.foreach_get(a)
            pix[img] = a.reshape(img.size[1], img.size[0], 4)
    imgs = [base_color_image(m) for m in me.materials]
    uv = me.uv_layers.active.data if me.uv_layers.active else None
    out = []
    for p in me.polygons:
        img = imgs[p.material_index] if imgs else None
        if uv is None or img not in pix:
            out.append(None)
            continue
        a = pix[img]
        h, w = a.shape[0] - 1, a.shape[1] - 1
        pts = [uv[i].uv for i in p.loop_indices]
        mid = sum(pts, Vector((0, 0))) / len(pts)
        # the centre and halfway to each corner: one texel can be a seam, a freckle or an eyelash
        samples = [a[int(q.y % 1 * h), int(q.x % 1 * w), :3] for q in [mid] + [(mid + q) / 2 for q in pts]]
        out.append(np.median(samples, axis=0))
    return out


def face_components(me, faces):
    """Connected groups of the given faces (sharing a vertex)."""
    faces = set(faces)
    by_vert = defaultdict(list)
    for f in faces:
        for v in me.polygons[f].vertices:
            by_vert[v].append(f)
    seen, out = set(), []
    for f in faces:
        if f in seen:
            continue
        stack, comp = [f], []
        seen.add(f)
        while stack:
            x = stack.pop()
            comp.append(x)
            for v in me.polygons[x].vertices:
                for y in by_vert[v]:
                    if y not in seen:
                        seen.add(y)
                        stack.append(y)
        out.append(comp)
    return out
