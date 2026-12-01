"""Compress a downloaded animated animal for the game: textures capped at 1024 px, Draco + WebP, all
animations kept.

blender -b --factory-startup -P tools/blender/prep_animal.py -- SRC.gltf OUT.glb [maxtex=1024]
"""
import sys

import bpy

argv = sys.argv[sys.argv.index("--") + 1:]
src, out = argv[0], argv[1]
max_tex = next((int(a.split("=")[1]) for a in argv if a.startswith("maxtex=")), 1024)

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)

for img in bpy.data.images:
    w, h = img.size
    if max(w, h) > max_tex:
        k = max_tex / max(w, h)
        img.scale(max(1, int(w * k)), max(1, int(h * k)))
        img.pack()
        print("RESIZED", img.name, w, "->", int(w * k))

bpy.ops.export_scene.gltf(
    filepath=out, export_format="GLB", export_animations=True, export_animation_mode="ACTIONS",
    export_image_format="WEBP", export_image_quality=85,
    export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=6,
)
for a in bpy.data.actions:
    print("ANIM", a.name, round((a.frame_range[1] - a.frame_range[0]) / 24, 2))
