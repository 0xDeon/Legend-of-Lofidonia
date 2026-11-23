"""Downscale textures in a rigged GLB and re-export it (keeps skin and skeleton).

blender -b --factory-startup -P tools/blender/shrink_glb.py -- IN.glb OUT.glb [MAX_PX]
"""
import sys

import bpy

argv = sys.argv[sys.argv.index("--") + 1:]
inp, out = argv[0], argv[1]
max_px = int(argv[2]) if len(argv) > 2 else 1024
use_draco = "nodraco" not in argv
fmt = "AUTO" if "keepalpha" in argv else "JPEG"
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=inp)
for img in bpy.data.images:
    w, h = img.size
    if max(w, h) > max_px:
        k = max_px / max(w, h)
        img.scale(max(1, int(w * k)), max(1, int(h * k)))
        img.pack()
bpy.ops.object.select_all(action="SELECT")
bpy.ops.export_scene.gltf(filepath=out, export_format="GLB", export_animations=False,
                          export_image_format=fmt, export_jpeg_quality=92,
                          export_draco_mesh_compression_enable=use_draco, export_draco_mesh_compression_level=6,
                          export_draco_position_quantization=16, export_draco_normal_quantization=12,
                          export_draco_texcoord_quantization=12)
print("SHRUNK", out)
