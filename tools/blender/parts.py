"""List loose mesh islands of a prepped character (material, vertex count, bounds) to find props.

blender -b --factory-startup -P tools/blender/parts.py -- CHAR_ID [MIN_VERTS]
"""
import sys
from collections import defaultdict
from pathlib import Path

import bmesh
import bpy

argv = sys.argv[sys.argv.index("--") + 1:]
cid = argv[0]
min_v = int(argv[1]) if len(argv) > 1 else 30
root = Path(__file__).resolve().parents[2]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(root / "assets" / "chars" / f"{cid}.static.glb"))
print("MESHES", [(o.name, len(o.data.vertices)) for o in bpy.context.scene.objects if o.type == "MESH"])
for ob in [o for o in bpy.context.scene.objects if o.type == "MESH"]:
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bm.verts.ensure_lookup_table()
    seen = set()
    rows = []
    for v in bm.verts:
        if v.index in seen:
            continue
        stack = [v]
        isl = []
        seen.add(v.index)
        while stack:
            x = stack.pop()
            isl.append(x)
            for e in x.link_edges:
                o = e.other_vert(x)
                if o.index not in seen:
                    seen.add(o.index)
                    stack.append(o)
        if len(isl) < min_v:
            continue
        mats = defaultdict(int)
        for x in isl:
            for f in x.link_faces:
                slot = ob.material_slots[f.material_index] if ob.material_slots else None
                mats[slot.material.name if slot and slot.material else "-"] += 1
        ps = [ob.matrix_world @ x.co for x in isl]
        lo = [min(p[i] for p in ps) for i in range(3)]
        hi = [max(p[i] for p in ps) for i in range(3)]
        rows.append((len(isl), max(mats, key=mats.get), lo, hi))
    for n, m, lo, hi in sorted(rows, key=lambda r: -r[0])[:40]:
        print(f"ISL {n:6d} {m[:28]:28} x[{lo[0]:6.2f},{hi[0]:6.2f}] y[{lo[1]:6.2f},{hi[1]:6.2f}] z[{lo[2]:5.2f},{hi[2]:5.2f}]")
    bm.free()
