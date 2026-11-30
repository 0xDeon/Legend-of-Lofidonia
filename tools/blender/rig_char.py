"""Rig a prepped character (assets/chars/<id>.static.glb) with the Universal Animation Library skeleton.

blender -b --factory-startup -P tools/blender/rig_char.py -- CHAR_ID OUT.glb [--blend OUT.blend]
Landmarks come from char_specs.CHARS[id]["rig"]. The Yeti Warrior uses rig_yeti_warrior.py.

1. Fit the UAL skeleton (B) to the yeti: bone directions and rolls are kept exactly, only joint
   positions and lengths change, so every UAL clip's rotations apply unchanged.
2. A copy (A) has its arm bones aimed down the yeti's A-pose arms. The mesh is bound to A,
   A's arms are swung up to B's T-pose directions, and that deformation is baked into the mesh.
3. The T-posed mesh is bound to B and exported.
"""
import sys
from pathlib import Path

import bpy
from mathutils import Matrix, Vector

ROOT = Path(__file__).resolve().parents[2]
UAL = ROOT / "assets" / "quaternius" / "ual" / "UAL1_Standard.glb"
YETI = ROOT / "assets" / "yeti_warrior" / "yeti_warrior_static.glb"

sys.path.append(str(Path(__file__).parent))
from char_specs import CHARS  # noqa: E402

CID = sys.argv[sys.argv.index("--") + 1]
L = {k: (Vector(v) if isinstance(v, (list, tuple)) and k not in ("rigid_boxes", "voxels") else v) for k, v in CHARS[CID]["rig"].items()}
YETI = ROOT / "assets" / "chars" / f"{CID}.static.glb"
PELVIS, NECK_TOP, HIP, KNEE, ANKLE = L["pelvis"], L["neck_top"], L["hip"], L["knee"], L["ankle"]
SHOULDER, ELBOW, WRIST, HAND_TIP = L["shoulder"], L["elbow"], L["wrist"], L["hand_tip"]
CLAVICLE_SCALE = L.get("clavicle_scale", 1.0)
FINGER_SCALE = L.get("finger_scale", 1.0)
FOOT_SCALE = L.get("foot_scale", 1.0)


def mirror(v, side):
    return Vector((v.x if side == "l" else -v.x, v.y, v.z))


RAW = CHARS[CID]["rig"]


def lm(key, side):
    """Per-side landmark (key_l / key_r, real coordinates) or the mirrored symmetric one."""
    k = f"{key}_{side}"
    return Vector(RAW[k]) if k in RAW else mirror(L[key], side)


def load_ual():
    bpy.ops.import_scene.gltf(filepath=str(UAL))
    rig = next(o for o in bpy.context.scene.objects if o.type == "ARMATURE")
    for o in list(bpy.context.scene.objects):
        if o.type == "MESH":
            bpy.data.objects.remove(o, do_unlink=True)
    rig.animation_data_clear()
    for a in list(bpy.data.actions):
        bpy.data.actions.remove(a)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.select_all(action="DESELECT")
    rig.select_set(True)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    return rig


def edit(rig):
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode="EDIT")
    return rig.data.edit_bones


def fit_b(rig):
    eb = edit(rig)
    old = {b.name: (b.head.copy(), b.tail.copy()) for b in eb}
    spine_s = (NECK_TOP - PELVIS.z) / (old["neck_01"][1].z - old["pelvis"][0].z)
    lengths = {}
    for side in "lr":
        lengths[f"upperarm_{side}"] = (lm("elbow", side) - lm("shoulder", side)).length
        lengths[f"lowerarm_{side}"] = (lm("wrist", side) - lm("elbow", side)).length
        lengths[f"hand_{side}"] = (lm("hand_tip", side) - lm("wrist", side)).length * 0.45
        lengths[f"thigh_{side}"] = (lm("knee", side) - lm("hip", side)).length
        lengths[f"calf_{side}"] = (lm("ankle", side) - lm("knee", side)).length

    def scale_for(name):
        if name.startswith(("pelvis", "spine", "neck", "Head")):
            return spine_s
        if name.startswith("clavicle"):
            return CLAVICLE_SCALE
        if name.startswith(("hand_", "index", "middle", "pinky", "ring", "thumb")):
            return FINGER_SCALE
        if name.startswith(("foot", "ball")):
            return FOOT_SCALE
        return 1.0

    new_head = {}

    def place(b):
        oh, ot = old[b.name]
        if b.name == "pelvis":
            h = PELVIS.copy()
        elif b.name.startswith("thigh_"):
            # each leg hangs from its own hip, so straightening it in the A-pose bake never shifts it sideways
            h = lm("hip", b.name[-1])
        elif b.name.startswith("upperarm_"):
            h = lm("shoulder", b.name[-1])
        elif b.parent is None:
            h = oh.copy()
        else:
            p = b.parent
            ph, pt = old[p.name]
            # child heads at the parent's tail stay connected; other offsets scale with the parent
            if (oh - pt).length < 1e-4:
                h = new_head[p.name] + (pt - ph).normalized() * new_len[p.name]
            else:
                h = new_head[p.name] + (oh - ph) * scale_for(p.name)
        new_head[b.name] = h
        d = (ot - oh)
        ln = lengths.get(b.name, d.length * scale_for(b.name))
        new_len[b.name] = ln
        b.head = h
        b.tail = h + d.normalized() * ln
        for c in b.children:
            place(c)

    new_len = {}
    roots = [b for b in eb if b.parent is None]
    for r in roots:
        place(r)
    bpy.ops.object.mode_set(mode="OBJECT")
    return {n: v for n, v in new_head.items()}


def make_a(rig_b):
    a = rig_b.copy()
    a.data = rig_b.data.copy()
    a.name = "rigA"
    bpy.context.collection.objects.link(a)
    eb = edit(a)
    for side in "lr":
        up, lo, ha = eb[f"upperarm_{side}"], eb[f"lowerarm_{side}"], eb[f"hand_{side}"]
        old_hand_head = ha.head.copy()
        old_hand_dir = (ha.tail - ha.head).normalized()
        shoulder = up.head.copy()
        up.tail = lm("elbow", side)
        lo.head = up.tail.copy()
        lo.tail = lm("wrist", side)
        ha.head = lo.tail.copy()
        ha.tail = ha.head + (lm("hand_tip", side) - ha.head).normalized() * (ha.tail - old_hand_head).length
        q = old_hand_dir.rotation_difference((ha.tail - ha.head).normalized())
        for c in ha.children_recursive:
            for attr in ("head", "tail"):
                rel = getattr(c, attr) - old_hand_head
                rel.rotate(q)
                setattr(c, attr, ha.head + rel)
        _ = shoulder
    # legs: aim thigh and calf at the model's real knee and ankle (models rarely stand symmetric)
    if not RAW.get("keep_legs"):
        for side in "lr":
            th, ca, ft = eb[f"thigh_{side}"], eb[f"calf_{side}"], eb[f"foot_{side}"]
            old_ankle = ft.head.copy()
            th.head = lm("hip", side)
            th.tail = lm("knee", side)
            ca.head = th.tail.copy()
            ca.tail = lm("ankle", side)
            d = ca.tail - old_ankle
            for c in [ft] + list(ft.children_recursive):
                c.head = c.head + d
                c.tail = c.tail + d
    bpy.ops.object.mode_set(mode="OBJECT")
    return a


def load_yeti():
    before = set(bpy.context.scene.objects)
    bpy.ops.import_scene.gltf(filepath=str(YETI))
    mesh = next(o for o in bpy.context.scene.objects if o not in before and o.type == "MESH")
    for o in list(bpy.context.scene.objects):
        if o not in before and o is not mesh:
            bpy.data.objects.remove(o, do_unlink=True)
    bpy.context.view_layer.objects.active = mesh
    bpy.ops.object.select_all(action="DESELECT")
    mesh.select_set(True)
    bpy.ops.object.parent_clear(type="CLEAR_KEEP_TRANSFORM")
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    if RAW.get("weld", True):
        # glTF import splits vertices at every UV seam; rejoin coincident vertices so pieces bind and
        # deform together (texture seams stay, they live on face corners).
        import bmesh
        bm = bmesh.new()
        bm.from_mesh(mesh.data)
        n0 = len(bm.verts)
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=RAW.get("weld_dist", 0.0002))
        bm.to_mesh(mesh.data)
        bm.free()
        print("WELD", n0, "->", len(mesh.data.vertices))
    return mesh


DEFORM_SKIP = ("root", "ik_", "leaf")


def distance_weights(proxy, rig):
    """Fallback skinning: inverse-distance to the two nearest bone segments, with side masks."""
    from mathutils.geometry import intersect_point_line
    bones = [b for b in rig.data.bones if not any(k in b.name for k in DEFORM_SKIP)]
    segs = {b.name: (rig.matrix_world @ b.head_local, rig.matrix_world @ b.tail_local) for b in bones}
    sh_x = abs(segs["upperarm_l"][0].x) * 0.8
    hip_z = segs["thigh_l"][0].z
    for g in proxy.vertex_groups:
        proxy.vertex_groups.remove(g)
    groups = {n: proxy.vertex_groups.new(name=n) for n in segs}
    mw = proxy.matrix_world
    for v in proxy.data.vertices:
        p = mw @ v.co
        cands = []
        for n, (h, t) in segs.items():
            if n.endswith("_l") and p.x < -0.01 or n.endswith("_r") and p.x > 0.01:
                continue
            arm = n.startswith(("clavicle", "upperarm", "lowerarm", "hand", "index", "middle", "pinky", "ring", "thumb"))
            if arm and abs(p.x) < sh_x * (0.6 if n.startswith("clavicle") else 1.0):
                continue
            if n.startswith(("thigh", "calf", "foot", "ball")) and p.z > hip_z + 0.05:
                continue
            q, f = intersect_point_line(p, h, t)
            f = min(1.0, max(0.0, f))
            d = (p - (h + (t - h) * f)).length
            cands.append((d, n))
        cands.sort()
        best = cands[:2]
        ws = [(1.0 / max(d, 1e-3) ** 4, n) for d, n in best]
        tot = sum(w for w, _ in ws)
        for w, n in ws:
            groups[n].add([v.index], w / tot, "REPLACE")
    bpy.ops.object.select_all(action="DESELECT")
    proxy.select_set(True)
    bpy.context.view_layer.objects.active = proxy
    bpy.ops.object.mode_set(mode="WEIGHT_PAINT")
    bpy.ops.object.vertex_group_smooth(group_select_mode="ALL", factor=0.5, repeat=4)
    bpy.ops.object.vertex_group_normalize_all(lock_active=False)
    bpy.ops.object.mode_set(mode="OBJECT")


T_POSED = [False]
ARM_PREFIX = ("clavicle", "upperarm", "lowerarm", "hand", "index", "middle", "pinky", "ring", "thumb")


def rigid_islands(mesh):
    """Small loose pieces (plates, pouches, buckles, gems) move as one solid unit with their main bone."""
    if RAW.get("rigid_islands") is False:
        return
    import bmesh
    bm = bmesh.new()
    bm.from_mesh(mesh.data)
    bm.verts.ensure_lookup_table()
    seen = set()
    islands = []
    for v in bm.verts:
        if v.index in seen:
            continue
        stack, isl = [v], []
        seen.add(v.index)
        while stack:
            x = stack.pop()
            isl.append(x.index)
            for e in x.link_edges:
                o = e.other_vert(x)
                if o.index not in seen:
                    seen.add(o.index)
                    stack.append(o)
        islands.append(isl)
    bm.free()
    total = len(mesh.data.vertices)
    names = {g.index: g.name for g in mesh.vertex_groups}
    mw = mesh.matrix_world
    made = 0
    for isl in islands:
        if len(isl) > total * RAW.get("island_frac", 0.04):
            continue
        pts = [mw @ mesh.data.vertices[i].co for i in isl]
        diag = (Vector([max(p[k] for p in pts) for k in range(3)]) - Vector([min(p[k] for p in pts) for k in range(3)])).length
        if diag > RAW.get("island_diag", 0.35):
            continue
        acc = {}
        for i in isl:
            for g in mesh.data.vertices[i].groups:
                acc[names[g.group]] = acc.get(names[g.group], 0) + g.weight
        if not acc:
            continue
        bone = max(acc, key=acc.get)
        if acc[bone] / sum(acc.values()) < 0.6:
            continue
        grp = mesh.vertex_groups[bone]
        for i in isl:
            for g in list(mesh.data.vertices[i].groups):
                mesh.vertex_groups[names[g.group]].remove([i])
            grp.add([i], 1.0, "REPLACE")
        made += 1
    print("RIGID islands", made, "of", len(islands))


def limit_influences(mesh, n=4):
    if RAW.get("limit_influences") is False:
        return
    bpy.ops.object.select_all(action="DESELECT")
    mesh.select_set(True)
    bpy.context.view_layer.objects.active = mesh
    bpy.ops.object.vertex_group_limit_total(group_select_mode="ALL", limit=n)
    bpy.ops.object.vertex_group_normalize_all(lock_active=False)


def rigid_boxes(mesh):
    """Regions (tails, capes) that follow one bone: RAW["rigid_boxes"] = [((x0,y0,z0), (x1,y1,z1), bone), ...]."""
    boxes = RAW.get("rigid_boxes") or []
    if not boxes:
        return
    names = {g.index: g.name for g in mesh.vertex_groups}
    n = 0
    for v in mesh.data.vertices:
        p = mesh.matrix_world @ v.co
        bone = next((b for lo, hi, b in boxes if all(lo[k] <= p[k] <= hi[k] for k in range(3))), None)
        if not bone:
            continue
        for g in list(v.groups):
            mesh.vertex_groups[names[g.group]].remove([v.index])
        (mesh.vertex_groups.get(bone) or mesh.vertex_groups.new(name=bone)).add([v.index], 1.0, "REPLACE")
        n += 1
    print("RIGID boxes", n)


def rigid_parts(mesh):
    """Accessories (backpacks, shields) bound 100% to one bone, by material name."""
    spec = RAW.get("rigid") or {}
    if not spec:
        return
    vmat = {}
    for p in mesh.data.polygons:
        mname = mesh.material_slots[p.material_index].material.name if mesh.material_slots else ""
        for vi in p.vertices:
            vmat[vi] = mname
    groups = {g.index: g for g in mesh.vertex_groups}
    n = 0
    for v in mesh.data.vertices:
        bone = next((b for k, b in spec.items() if k in vmat.get(v.index, "")), None)
        if not bone:
            continue
        for g in list(v.groups):
            groups[g.group].remove([v.index])
        (mesh.vertex_groups.get(bone) or mesh.vertex_groups.new(name=bone)).add([v.index], 1.0, "REPLACE")
        n += 1
    print("RIGID parts", n)


def skirt(mesh):
    """Skirts, tassets and loincloths: blend thigh with pelvis so they swing instead of tearing."""
    rng = RAW.get("skirt")
    if not rng:
        return
    z0, z1 = rng
    pel = mesh.vertex_groups.get("pelvis") or mesh.vertex_groups.new(name="pelvis")
    th = {s_: mesh.vertex_groups.get(f"thigh_{s_}") or mesh.vertex_groups.new(name=f"thigh_{s_}") for s_ in "lr"}
    keep = {"pelvis", "thigh_l", "thigh_r"}
    names = {g.index: g.name for g in mesh.vertex_groups}
    n = 0
    for v in mesh.data.vertices:
        p = mesh.matrix_world @ v.co
        if not (z0 < p.z < z1) or abs(p.x) > HIP.x * RAW.get("skirt_width", 2.2):
            continue
        for g in list(v.groups):
            if names[g.group] not in keep:
                mesh.vertex_groups[names[g.group]].remove([v.index])
        t = (p.z - z0) / (z1 - z0)              # 0 at hem, 1 at waist
        centre = max(0.0, 1.0 - abs(p.x) / max(HIP.x * 0.6, 1e-3))
        w_pel = min(1.0, 0.35 + 0.5 * t + 0.6 * centre)
        side = "l" if p.x >= 0 else "r"
        pel.add([v.index], w_pel, "REPLACE")
        th[side].add([v.index], 1.0 - w_pel, "REPLACE")
        th["r" if side == "l" else "l"].remove([v.index])
        n += 1
    print("SKIRT blended", n)


def fill_empty(mesh, rig):
    """Give every unweighted vertex its nearest region-appropriate bone (unweighted vertices collapse in game)."""
    from mathutils.geometry import intersect_point_line
    segs = {b.name: (rig.matrix_world @ b.head_local, rig.matrix_world @ b.tail_local) for b in rig.data.bones
            if b.name != "root"}
    fixed = 0
    for v in mesh.data.vertices:
        if any(g.weight > 0.001 for g in v.groups):
            continue
        p = mesh.matrix_world @ v.co
        best, bd = None, 1e9
        for n, (h, t) in segs.items():
            if n.endswith("_l") and p.x < -0.006 or n.endswith("_r") and p.x > 0.006:
                continue
            if p.z > NECK_TOP + 0.02 and n not in ("Head", "neck_01"):
                continue
            if p.z > KNEE.z and abs(p.x) > HIP.x * 2.0 and n.startswith(("thigh", "calf", "foot", "ball")):
                continue
            if p.z < (KNEE.z + ANKLE.z) / 2 + 0.04 and n.startswith(ARM_PREFIX):
                continue
            q, f = intersect_point_line(p, h, t)
            f = min(1.0, max(0.0, f))
            d = (p - (h + (t - h) * f)).length
            if d < bd:
                best, bd = n, d
        g = mesh.vertex_groups.get(best) or mesh.vertex_groups.new(name=best)
        g.add([v.index], 1.0, "REPLACE")
        fixed += 1
    print("FILL_EMPTY fixed", fixed)


def geo_limbs(mesh):
    """Below the hips, a vertex follows an arm only if it is nearer the elbow than the knee measured along
    the surface. Hands resting on the thighs in the source pose are close to the cloth in space but far
    along the body, so the cloth stays on the leg when the arms swing up."""
    if not RAW.get("geo_limbs"):
        return
    import heapq
    vs = mesh.data.vertices
    pos = [mesh.matrix_world @ v.co for v in vs]
    adj = [[] for _ in vs]
    for e in mesh.data.edges:
        a_, b_ = e.vertices
        d = (pos[a_] - pos[b_]).length
        adj[a_].append((b_, d))
        adj[b_].append((a_, d))

    def geodesic(seed):
        dist = [float("inf")] * len(vs)
        start = sorted(range(len(vs)), key=lambda k: (pos[k] - seed).length)[:12]
        heap = []
        for k in start:
            dist[k] = (pos[k] - seed).length
            heap.append((dist[k], k))
        heapq.heapify(heap)
        while heap:
            d, k = heapq.heappop(heap)
            if d > dist[k]:
                continue
            for m_, w in adj[k]:
                nd = d + w
                if nd < dist[m_]:
                    dist[m_] = nd
                    heapq.heappush(heap, (nd, m_))
        return dist
    names = {g.index: g.name for g in mesh.vertex_groups}
    legs = ("thigh", "calf", "foot", "ball")
    fixed = 0
    for side in "lr":
        d_arm = geodesic(lm("elbow", side))
        d_leg = geodesic(lm("knee", side))
        top = lm("hip", side).z + 0.15
        for v in vs:
            p = pos[v.index]
            if p.z > top or (p.x >= 0) != (side == "l"):
                continue
            arm = d_arm[v.index] < d_leg[v.index]
            bad = [g for g in v.groups if g.weight > 0 and (names[g.group].startswith(legs) if arm else names[g.group].startswith(ARM_PREFIX))]
            for g in bad:
                mesh.vertex_groups[names[g.group]].remove([v.index])
            if bad and not any(g.weight > 0.001 for g in v.groups):
                keep = f"hand_{side}" if arm else f"thigh_{side}"
                (mesh.vertex_groups.get(keep) or mesh.vertex_groups.new(name=keep)).add([v.index], 1.0, "REPLACE")
            fixed += bool(bad)
    print("GEO_LIMBS fixed", fixed)


def _leg_side(p):
    """True when a point is nearer its leg (hip-knee-ankle) than its hanging arm: baggy trousers keep their leg weights."""
    from mathutils.geometry import intersect_point_line as ipl

    def seg(q, a_, b_):
        _, f_ = ipl(q, a_, b_)
        f_ = min(1.0, max(0.0, f_))
        return (q - (a_ + (b_ - a_) * f_)).length
    side = "l" if p.x >= 0 else "r"
    d_leg = min(seg(p, lm("hip", side), lm("knee", side)), seg(p, lm("knee", side), lm("ankle", side)))
    d_arm = min(seg(p, lm("elbow", side), lm("wrist", side)), seg(p, lm("wrist", side), lm("hand_tip", side)))
    return d_leg < d_arm


def clean_feet(mesh):
    """Feet and shins never follow arm bones (heat can leak from hanging hands into feet)."""
    limit = (KNEE.z + ANKLE.z) / 2 + 0.04
    names = {g.index: g.name for g in mesh.vertex_groups}
    foot = {s: mesh.vertex_groups.get(f"foot_{s}") for s in "lr"}
    fixed = 0
    for v in mesh.data.vertices:
        if (mesh.matrix_world @ v.co).z > limit:
            continue
        arm = [g for g in v.groups if names[g.group].startswith(ARM_PREFIX) and g.weight > 0]
        if not arm:
            continue
        for g in arm:
            mesh.vertex_groups[names[g.group]].remove([v.index])
        if not any(g.weight > 0.001 for g in v.groups):
            side = "l" if (mesh.matrix_world @ v.co).x >= 0 else "r"
            if foot[side]:
                foot[side].add([v.index], 1.0, "REPLACE")
        fixed += 1
    # head region follows only head/neck; outstretched hands never follow legs
    head_g = mesh.vertex_groups.get("Head")
    regional = 0
    for v in mesh.data.vertices:
        p = mesh.matrix_world @ v.co
        live = [g for g in v.groups if g.weight > 0]
        bc = RAW.get("back_cloth")
        if bc and bc[0] < p.z < bc[1] and p.y > bc[2]:
            bad = [g for g in live if names[g.group] not in ("pelvis", "spine_01", "spine_02", "spine_03")]
        elif p.z > NECK_TOP + 0.02:
            bad = [g for g in live if names[g.group] not in ("Head", "neck_01")]
        elif T_POSED[0] and abs(p.x) > abs(SHOULDER.x) + 0.08 and abs(p.z - SHOULDER.z) < RAW.get("arm_band_z", 0.2) and abs(p.y - SHOULDER.y) < RAW.get("arm_band_y", 0.16):
            bad = [g for g in live if not names[g.group].startswith(ARM_PREFIX)]
        elif RAW.get("a_hip_block") and not T_POSED[0] and p.z < HIP.z + 0.15:
            side = "l" if p.x >= 0 else "r"
            from mathutils.geometry import intersect_point_line as _ipl

            def _seg(q, a_, b_):
                _, f_ = _ipl(q, a_, b_)
                f_ = min(1.0, max(0.0, f_))
                return (q - (a_ + (b_ - a_) * f_)).length
            d_arm = min(_seg(p, lm("elbow", side), lm("wrist", side)), _seg(p, lm("wrist", side), lm("hand_tip", side)))
            d_leg = min(_seg(p, lm("hip", side), lm("knee", side)), _seg(p, lm("knee", side), lm("ankle", side)))
            if d_arm < d_leg:
                bad = [g for g in live if not names[g.group].startswith(ARM_PREFIX)]
            else:
                bad = [g for g in live if names[g.group].startswith(ARM_PREFIX)]
        elif RAW.get("skirt") and RAW["skirt"][0] < p.z < RAW["skirt"][1] and abs(p.x) < HIP.x * RAW.get("skirt_width", 2.2) * 1.1:
            bad = [g for g in live if names[g.group].startswith(ARM_PREFIX)]
        elif p.z > KNEE.z and abs(p.x) > HIP.x * 2.0 and not _leg_side(p):
            bad = [g for g in live if names[g.group].startswith(("thigh", "calf", "foot", "ball"))]
        else:
            continue
        if not bad:
            continue
        for g in bad:
            mesh.vertex_groups[names[g.group]].remove([v.index])
        if not any(g.weight > 0.001 for g in v.groups) and p.z > NECK_TOP and head_g:
            head_g.add([v.index], 1.0, "REPLACE")
        regional += 1
    print("CLEAN_REGIONS fixed", regional)
    # no vertex follows a limb bone of the opposite side
    sided = 0
    for v in mesh.data.vertices:
        x = (mesh.matrix_world @ v.co).x
        if abs(x) < 0.006:
            continue
        wrong = "_r" if x > 0 else "_l"
        bad = [g for g in v.groups if names[g.group].endswith(wrong) and g.weight > 0]
        if not bad or len(bad) == len([g for g in v.groups if g.weight > 0]):
            continue
        for g in bad:
            mesh.vertex_groups[names[g.group]].remove([v.index])
        sided += 1
    print("CLEAN_SIDES fixed", sided)
    for v in mesh.data.vertices:
        s_ = sum(g.weight for g in v.groups)
        if s_ > 0:
            for g in v.groups:
                g.weight /= s_
    print("CLEAN_FEET fixed", fixed)


def bind(mesh, rig, prefer_heat=True):
    """Skin mesh to rig. Heat weights via a watertight voxel proxy when they solve; otherwise
    masked distance weights computed on the real mesh (keeps touching legs/arms separate)."""
    for m in [m for m in mesh.modifiers if m.type == "ARMATURE"]:
        mesh.modifiers.remove(m)
    mesh.vertex_groups.clear()
    ok = False
    for voxel in ((tuple(RAW["voxels"]) if RAW.get("voxels") else (0.024, 0.032, 0.02, 0.04)) if prefer_heat else ()):
        proxy = mesh.copy()
        proxy.data = mesh.data.copy()
        proxy.name = "proxy"
        bpy.context.collection.objects.link(proxy)
        bpy.ops.object.select_all(action="DESELECT")
        proxy.select_set(True)
        bpy.context.view_layer.objects.active = proxy
        rem = proxy.modifiers.new("remesh", "REMESH")
        rem.mode = "VOXEL"
        rem.voxel_size = voxel
        bpy.ops.object.modifier_apply(modifier=rem.name)
        rig.select_set(True)
        bpy.context.view_layer.objects.active = rig
        bpy.ops.object.parent_set(type="ARMATURE_AUTO")
        pg = {g.group for v in proxy.data.vertices for g in v.groups if g.weight > 0.01}
        print("PROXY", rig.name, "voxel", voxel, "heat groups:", len(pg))
        if len(pg) >= 20:
            ok = True
            for g in proxy.vertex_groups:
                mesh.vertex_groups.new(name=g.name)
            dt = mesh.modifiers.new("dt", "DATA_TRANSFER")
            dt.object = proxy
            dt.use_vert_data = True
            dt.data_types_verts = {"VGROUP_WEIGHTS"}
            dt.vert_mapping = "POLYINTERP_NEAREST"
            dt.layers_vgroup_select_src = "ALL"
            dt.layers_vgroup_select_dst = "NAME"
            bpy.ops.object.select_all(action="DESELECT")
            mesh.select_set(True)
            bpy.context.view_layer.objects.active = mesh
            bpy.ops.object.modifier_apply(modifier=dt.name)
        bpy.data.objects.remove(proxy, do_unlink=True)
        if ok:
            break
    if not ok:
        mesh.vertex_groups.clear()
        distance_weights(mesh, rig)
        print("DISTANCE weights on", mesh.name)
    clean_feet(mesh)
    geo_limbs(mesh)
    fill_empty(mesh, rig)
    skirt(mesh)
    rigid_islands(mesh)
    rigid_parts(mesh)
    rigid_boxes(mesh)
    limit_influences(mesh)
    mesh.parent = rig
    mesh.matrix_parent_inverse = rig.matrix_world.inverted()
    mod = mesh.modifiers.new("Armature", "ARMATURE")
    mod.object = rig
    groups = {g.group for v in mesh.data.vertices for g in v.groups if g.weight > 0.01}
    print("BIND", rig.name, "weighted vertex groups:", len(groups), "of", len(mesh.vertex_groups))
    return len(groups)


STRESS_POSES = [
    {"upperarm_l": (0, 0, -1.2), "upperarm_r": (0, 0, 1.2), "lowerarm_l": (0, 0, -0.6), "lowerarm_r": (0, 0, 0.6)},
    {"upperarm_l": (0, 0, 0.9), "upperarm_r": (0, 0, -0.9), "lowerarm_l": (0, -1.2, 0), "lowerarm_r": (0, 1.2, 0)},
    {"thigh_l": (1.1, 0, 0), "thigh_r": (-0.6, 0, 0), "calf_l": (-1.2, 0, 0), "calf_r": (-0.5, 0, 0), "spine_02": (0.4, 0, 0)},
    {"thigh_l": (-0.6, 0, 0), "thigh_r": (1.1, 0, 0), "calf_l": (-0.5, 0, 0), "calf_r": (-1.2, 0, 0), "spine_02": (0, 0.5, 0.3)},
]


def stretch_ratios(mesh, rig):
    """Worst edge stretch per vertex over a set of stress poses."""
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode="POSE")
    rest = [v.co.copy() for v in mesh.data.vertices]
    edges = [(e.vertices[0], e.vertices[1], (rest[e.vertices[0]] - rest[e.vertices[1]]).length) for e in mesh.data.edges]
    worst = {}
    for pose in STRESS_POSES:
        for pb in rig.pose.bones:
            pb.rotation_mode = "XYZ"
            pb.rotation_euler = pose.get(pb.name, (0, 0, 0))
        bpy.context.view_layer.update()
        dg = bpy.context.evaluated_depsgraph_get()
        me = mesh.evaluated_get(dg).to_mesh()
        co = [v.co.copy() for v in me.vertices]
        mesh.evaluated_get(dg).to_mesh_clear()
        for a_, b_, l0 in edges:
            if l0 < 1e-5:
                continue
            r = (co[a_] - co[b_]).length / l0
            for vi in (a_, b_):
                if r > worst.get(vi, 0):
                    worst[vi] = r
    for pb in rig.pose.bones:
        pb.rotation_euler = (0, 0, 0)
        pb.rotation_mode = "QUATERNION"
    bpy.ops.object.mode_set(mode="OBJECT")
    return worst


def heal_stretch(mesh, rig, rounds=6):
    """Rig tears come from neighbouring vertices following different bones. Instead of deleting the
    torn faces (which leaves holes), blend the weights of the stretched region with its neighbours
    until the surface bends smoothly. Never removes geometry."""
    limit = RAW.get("stretch_limit", 2.2)
    nbr = {v.index: set() for v in mesh.data.vertices}
    for e in mesh.data.edges:
        a_, b_ = e.vertices
        nbr[a_].add(b_)
        nbr[b_].add(a_)
    names = {g.index: g.name for g in mesh.vertex_groups}
    for rnd in range(rounds):
        worst = stretch_ratios(mesh, rig)
        bad = {vi for vi, r in worst.items() if r > limit}
        print("HEAL round", rnd, "stretched verts", len(bad), "max", round(max(worst.values() or [0]), 2))
        if not bad:
            break
        region = set(bad)
        for _ in range(2):
            region |= {n for vi in region for n in nbr[vi]}
        w = {v.index: {names[g.group]: g.weight for g in v.groups if g.weight > 0} for v in mesh.data.vertices}
        for _ in range(8):
            new = {}
            for vi in region:
                acc = dict(w[vi])
                for n in nbr[vi]:
                    for k, x in w[n].items():
                        acc[k] = acc.get(k, 0) + x
                tot = sum(acc.values()) or 1
                new[vi] = {k: x / tot for k, x in acc.items()}
            w.update(new)
        for vi in region:
            top = sorted(w[vi].items(), key=lambda kv: -kv[1])[:4]
            tot = sum(x for _, x in top) or 1
            for g in list(mesh.data.vertices[vi].groups):
                mesh.vertex_groups[names[g.group]].remove([vi])
            for k, x in top:
                (mesh.vertex_groups.get(k) or mesh.vertex_groups.new(name=k)).add([vi], x / tot, "REPLACE")
        names = {g.index: g.name for g in mesh.vertex_groups}


def remove_stretch(mesh, rig):
    heal_stretch(mesh, rig)


def drop_bake_stretch(mesh, lengths0):
    """Delete faces that the A-pose -> T-pose bake stretched (tears between arms and body)."""
    import bmesh
    limit = RAW.get("bake_stretch_limit")
    if not limit:
        return
    bad = set()
    for e, l0 in zip(mesh.data.edges, lengths0):
        if l0 < 1e-5:
            continue
        a_, b_ = e.vertices
        if (mesh.data.vertices[a_].co - mesh.data.vertices[b_].co).length / l0 > limit:
            bad.update((a_, b_))
    bm = bmesh.new()
    bm.from_mesh(mesh.data)
    kill = [f for f in bm.faces if sum(1 for v in f.verts if v.index in bad) >= 2]
    bmesh.ops.delete(bm, geom=kill, context="FACES")
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
    bm.to_mesh(mesh.data)
    bm.free()
    print("BAKE_STRETCH removed faces", len(kill))


def aim_pose(rig_a, rig_b):
    """Swing A's arm bones (pose mode) to point the same way as B's rest bones."""
    bpy.context.view_layer.objects.active = rig_a
    bpy.ops.object.mode_set(mode="POSE")
    for side in "lr":
        legs = () if RAW.get("keep_legs") else (f"thigh_{side}", f"calf_{side}", f"foot_{side}")
        for n in (f"upperarm_{side}", f"lowerarm_{side}", f"hand_{side}") + legs:
            pb = rig_a.pose.bones[n]
            bb = rig_b.data.bones[n]
            target = (bb.tail_local - bb.head_local).normalized()
            cur = (pb.tail - pb.head).normalized()
            q = cur.rotation_difference(target)
            head = pb.head.copy()
            pb.matrix = Matrix.Translation(head) @ q.to_matrix().to_4x4() @ Matrix.Translation(-head) @ pb.matrix
            bpy.context.view_layer.update()
    bpy.ops.object.mode_set(mode="OBJECT")


def bake(mesh):
    bpy.context.view_layer.objects.active = mesh
    mod = next(m for m in mesh.modifiers if m.type == "ARMATURE")
    bpy.ops.object.modifier_apply(modifier=mod.name)
    bpy.ops.object.parent_clear(type="CLEAR_KEEP_TRANSFORM")


def main():
    argv = sys.argv[sys.argv.index("--") + 2:]
    out = argv[0]
    blend = argv[argv.index("--blend") + 1] if "--blend" in argv else None
    bpy.ops.wm.read_factory_settings(use_empty=True)
    rig_b = load_ual()
    fit_b(rig_b)
    rig_a = make_a(rig_b)
    mesh = load_yeti()
    if not bind(mesh, rig_a):
        raise SystemExit("auto weights failed on A")
    heal_stretch(mesh, rig_a, rounds=3)
    aim_pose(rig_a, rig_b)
    bake(mesh)
    bpy.data.objects.remove(rig_a, do_unlink=True)
    T_POSED[0] = True
    if not bind(mesh, rig_b):
        raise SystemExit("auto weights failed on B")
    remove_stretch(mesh, rig_b)
    mesh.name = CID
    rig_b.name = "Armature"
    bpy.ops.object.select_all(action="DESELECT")
    rig_b.select_set(True)
    mesh.select_set(True)
    bpy.ops.export_scene.gltf(filepath=out, export_format="GLB", use_selection=True, export_animations=False,
                              export_image_format="JPEG", export_jpeg_quality=88)
    if blend:
        bpy.ops.wm.save_as_mainfile(filepath=blend)
    print("RIGGED", out)


main()
