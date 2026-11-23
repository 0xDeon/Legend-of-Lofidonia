"""Split a Sketchfab environment pack into one GLB per object (tree, rock, house...).

blender -b --factory-startup -P tools/blender/env_assets.py -- PACK_DIR OUT_DIR PREFIX [single] [maxtris=N]
Meshes whose footprints overlap are grouped (trunk + canopy). Each group is joined, sat on the
origin, decimated if heavy (opaque parts only), textures capped at 1024 px, saved as Draco + WebP.
"""
import json
import sys
from pathlib import Path

import bpy
from mathutils import Matrix, Vector

argv = sys.argv[sys.argv.index("--") + 1:]
pack, out_dir, prefix = Path(argv[0]), Path(argv[1]), argv[2]
single = "single" in argv
max_tris = next((int(a.split("=")[1]) for a in argv if a.startswith("maxtris=")), 2500)
out_dir.mkdir(parents=True, exist_ok=True)

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(pack / "scene.gltf"))
meshes = [o for o in bpy.context.scene.objects if o.type == "MESH" and any(m for m in o.data.materials)]
for o in bpy.context.scene.objects:
    if o.type == "MESH" and o not in meshes:
        bpy.data.objects.remove(o)
bpy.context.view_layer.update()
for o in meshes:
    mw = o.matrix_world.copy()
    o.data = o.data.copy()
    o.data.transform(mw)
    o.parent = None
    o.matrix_world = Matrix.Identity(4)
for o in list(bpy.context.scene.objects):
    if o.type != "MESH":
        bpy.data.objects.remove(o)
bpy.context.view_layer.update()


def tris(o):
    return sum(len(p.vertices) - 2 for p in o.data.polygons)


def bounds(objs):
    pts = [o.matrix_world @ Vector(c) for o in objs for c in o.bound_box]
    lo = Vector([min(p[i] for p in pts) for i in range(3)])
    hi = Vector([max(p[i] for p in pts) for i in range(3)])
    return lo, hi


def blended(o):
    return any(
        m and m.use_nodes and any(n.type == "BSDF_PRINCIPLED" and n.inputs["Alpha"].is_linked for n in m.node_tree.nodes)
        for m in o.data.materials
    )


info = {}
for o in meshes:
    lo, hi = bounds([o])
    c = (lo + hi) / 2
    info[o.name] = (Vector((c.x, c.y)), max(hi.x - lo.x, hi.y - lo.y))

groups = []
if single:
    groups = [meshes]
else:
    parent = {o.name: o.name for o in meshes}

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    for i, a in enumerate(meshes):
        for b in meshes[i + 1:]:
            ca, sa = info[a.name]
            cb, sb = info[b.name]
            if (ca - cb).length < 0.3 * max(sa, sb):
                parent[find(a.name)] = find(b.name)
    by = {}
    for o in meshes:
        by.setdefault(find(o.name), []).append(o)
    groups = sorted(by.values(), key=lambda g: (round(info[g[0].name][0].y), info[g[0].name][0].x))

for img in list(bpy.data.images):
    base = bpy.data.images.get(img.name.rsplit(".", 1)[0]) if img.name.rsplit(".", 1)[-1].isdigit() else None
    if base and base != img:
        img.user_remap(base)
        bpy.data.images.remove(img)
for img in bpy.data.images:
    w, h = img.size
    if max(w, h) > 1024:
        k = 1024 / max(w, h)
        img.scale(max(1, int(w * k)), max(1, int(h * k)))
        img.pack()

for img in list(bpy.data.images):
    if img.size[0] and img.depth not in (24, 32):
        w, h = img.size
        n = bpy.data.images.new(img.name + "_8", w, h, alpha=True)
        n.pixels.foreach_set(__import__("numpy").array(img.pixels[:], dtype="float32"))
        n.colorspace_settings.name = img.colorspace_settings.name
        n.pack()
        img.user_remap(n)
        print("CONVERTED", img.name, img.depth)
manifest = []
for gi, objs in enumerate(groups):
    for o in objs:
        t = tris(o)
        if t > max_tris and not blended(o):
            mod = o.modifiers.new("dec", "DECIMATE")
            mod.ratio = max(0.25, max_tris / t)
            bpy.context.view_layer.objects.active = o
            bpy.ops.object.modifier_apply(modifier="dec")
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    bpy.context.view_layer.update()
    lo, hi = bounds([ob])
    ob.data.transform(Matrix.Translation(-Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, lo.z))))
    ob.data.update()
    bpy.context.view_layer.update()
    lo, hi = bounds([ob])
    name = f"{prefix}_{gi}"
    ob.name = name
    d = hi - lo
    manifest.append({"name": name, "w": round(max(d.x, d.y), 2), "h": round(d.z, 2), "tris": tris(ob),
                     "mats": sorted({m.name for m in ob.data.materials if m})})
bpy.ops.object.select_all(action="SELECT")
bpy.ops.export_scene.gltf(
    filepath=str(out_dir / f"{prefix}.glb"), export_format="GLB", export_animations=False,
    export_image_format="AUTO" if "png" in argv else "WEBP", export_image_quality=88,
    export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=6,
    export_draco_position_quantization=14, export_draco_normal_quantization=10, export_draco_texcoord_quantization=12,
)
for m in manifest:
    print("ENV", json.dumps(m))
