"""Split a skinned base body into masking regions by skin weight, so the game can hide what a garment covers.

blender -b -P tools/blender/body_regions.py -- IN.glb OUT.glb [SKELETON]

Each face goes to the region whose bones carry most of its corners' weight (src/data/outfits/skeletons.json maps
bones to regions). The face's region becomes a vertex group `region_<name>` and a material slot `region_<name>`,
so the exported glTF has one primitive per region and the runtime can drop any of them from the draw.
Also usable as a module: assign(obj, skeleton).
"""
import json
import os
import sys
from collections import defaultdict

import bpy

DATA = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "src", "data", "outfits", "skeletons.json")
with open(DATA) as f:
    SKELETONS = json.load(f)
REGIONS = SKELETONS["regions"]


def canonical(bone, skeleton):
    s = SKELETONS["skeletons"][skeleton]
    p = s["prefix"]
    if p and bone.startswith(p):
        return bone[len(p):].lstrip(":")
    return s["bones"].get(bone, bone)


def region_of(canon):
    if canon in REGIONS:
        return REGIONS[canon]
    for k, r in REGIONS.items():
        if k.endswith("*") and canon.startswith(k[:-1]):
            return r
    return None


def vertex_regions(obj, skeleton):
    """Per vertex: {region: weight}."""
    names = {g.index: region_of(canonical(g.name, skeleton)) for g in obj.vertex_groups}
    out = []
    for v in obj.data.vertices:
        w = defaultdict(float)
        for g in v.groups:
            r = names.get(g.group)
            if r:
                w[r] += g.weight
        out.append(w)
    return out


def assign(obj, skeleton="mixamo", material=None):
    """Tag every face of `obj` with a region; returns {region: face count}."""
    vr = vertex_regions(obj, skeleton)
    me = obj.data
    face_region = []
    for p in me.polygons:
        w = defaultdict(float)
        for vi in p.vertices:
            for r, x in vr[vi].items():
                w[r] += x
        face_region.append(max(w, key=w.get) if w else "torso")
    regions = sorted(set(face_region))
    for g in [g for g in obj.vertex_groups if g.name.startswith("region_")]:
        obj.vertex_groups.remove(g)
    me.materials.clear()
    slot = {}
    for r in regions:
        m = material.copy() if material else bpy.data.materials.new("region_" + r)
        m.name = "region_" + r
        me.materials.append(m)
        slot[r] = len(me.materials) - 1
        grp = obj.vertex_groups.new(name="region_" + r)
        grp.add(sorted({vi for p, fr in zip(me.polygons, face_region) if fr == r for vi in p.vertices}), 1.0, "REPLACE")
    for p, r in zip(me.polygons, face_region):
        p.material_index = slot[r]
    counts = defaultdict(int)
    for r in face_region:
        counts[r] += 1
    return dict(counts)


if __name__ == "__main__" and "--" in sys.argv:
    a = sys.argv[sys.argv.index("--") + 1:]
    src, dst = a[0], a[1]
    skel = a[2] if len(a) > 2 else "mixamo"
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=src)
    body = next(o for o in bpy.context.scene.objects if o.type == "MESH" and o.vertex_groups)
    base = body.data.materials[0] if body.data.materials else None
    print("REGIONS", assign(body, skel, base))
    bpy.ops.export_scene.gltf(filepath=dst, export_format="GLB", export_animations=True)
