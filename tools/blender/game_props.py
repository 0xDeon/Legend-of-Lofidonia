"""Decimate Poly Haven models into light game props.

blender -b --factory-startup -P tools/blender/game_props.py -- NAME=TRIS [NAME=TRIS ...]
Reads assets/polyhaven/<name>/<name>.gltf, writes public/world/props/<name>.glb (Draco, 1K textures).
"""
import sys
from pathlib import Path

import bpy

ROOT = Path(__file__).resolve().parents[2]


def build(name, tris):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(ROOT / "assets" / "polyhaven" / name / f"{name}.gltf"))
    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    total = sum(len(m.data.polygons) for m in meshes)
    for m in meshes:
        n = len(m.data.polygons)
        if total > tris and n > 50:
            bpy.context.view_layer.objects.active = m
            d = m.modifiers.new("dec", "DECIMATE")
            d.ratio = max(0.002, tris / total)
            d.use_collapse_triangulate = True
            bpy.ops.object.modifier_apply(modifier=d.name)
    after = sum(len(m.data.polygons) for m in meshes)
    out = ROOT / "public" / "world" / "props" / f"{name}.glb"
    out.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.export_scene.gltf(filepath=str(out), export_format="GLB", export_image_format="JPEG", export_jpeg_quality=85,
                              export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=6)
    print("PROP", name, total, "->", after)


for arg in sys.argv[sys.argv.index("--") + 1:]:
    n, t = arg.split("=")
    build(n, int(t))
