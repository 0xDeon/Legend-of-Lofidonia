"""Measure per-side joint landmarks from a prepped mesh, starting from the symmetric spec.

blender -b --factory-startup -P tools/blender/measure_sides.py -- CHAR_ID
For each limb landmark, takes the vertices in a thin horizontal slice at the landmark's height near
the mirrored guess, and uses the centre of that cross-section. Prints SIDES {...} for char_specs.
"""
import json
import sys
from pathlib import Path

import bpy
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).parent))
from char_specs import CHARS  # noqa: E402

cid = sys.argv[sys.argv.index("--") + 1]
root = Path(__file__).resolve().parents[2]
rig = CHARS[cid]["rig"]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(root / "assets" / "chars" / f"{cid}.static.glb"))
pts = [o.matrix_world @ v.co for o in bpy.context.scene.objects if o.type == "MESH" for v in o.data.vertices]

out = {}
for key, reach in (("hip", 0.12), ("knee", 0.12), ("ankle", 0.12), ("elbow", 0.12), ("wrist", 0.1), ("hand_tip", 0.1)):
    base = rig.get(key)
    if not isinstance(base, tuple):
        continue
    for side, sg in (("l", 1), ("r", -1)):
        k = f"{key}_{side}"
        g = Vector(rig[k]) if k in rig else Vector((base[0] * sg, base[1], base[2]))
        sl = [p for p in pts if abs(p.z - g.z) < 0.02 and (Vector((p.x, p.y)) - Vector((g.x, g.y))).length < reach and p.x * sg > 0.01]
        if len(sl) < 6:
            continue
        cx = (min(p.x for p in sl) + max(p.x for p in sl)) / 2
        cy = (min(p.y for p in sl) + max(p.y for p in sl)) / 2
        out[k] = (round(cx, 3), round(cy, 3), round(g.z, 3))
print("SIDES", json.dumps(out))
