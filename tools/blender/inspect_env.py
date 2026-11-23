import bpy, sys
from mathutils import Vector

path = sys.argv[sys.argv.index("--") + 1]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=path)
dg = bpy.context.evaluated_depsgraph_get()
meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
total = 0
for o in sorted(meshes, key=lambda o: o.name):
    tris = sum(len(p.vertices) - 2 for p in o.data.polygons)
    total += tris
    pts = [o.matrix_world @ Vector(c) for c in o.bound_box]
    lo = Vector([min(p[i] for p in pts) for i in range(3)])
    hi = Vector([max(p[i] for p in pts) for i in range(3)])
    d = hi - lo
    c = (hi + lo) / 2
    mats = ",".join(m.name for m in o.data.materials if m)[:50]
    print(f"{o.name[:38]:38} tris={tris:7d} size=({d.x:6.2f},{d.z:6.2f},{d.y:6.2f}) ctr=({c.x:7.2f},{c.y:7.2f}) [{mats}]")
print("MESHES", len(meshes), "TOTAL TRIS", total)
