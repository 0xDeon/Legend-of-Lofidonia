"""Normalize Poly Haven weapons: long axis = +Y (glTF up), grip at the origin.

blender -b --factory-startup -P tools/blender/weapons.py
-> public/models/weapons/<name>.glb
"""
from pathlib import Path

import bpy
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[2]
# source id -> (output name, grip position as fraction of length from the bottom; None = centre)
WEAPONS = {
    "antique_katana_01": ("katana", 0.1),
    "ornate_war_hammer": ("warhammer", 0.12),
    "wooden_axe_02": ("axe", 0.12),
    "kite_shield": ("shield", None),
}

for src, (name, grip) in WEAPONS.items():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(ROOT / "assets" / "polyhaven" / src / f"{src}.gltf"))
    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    bpy.ops.object.select_all(action="DESELECT")
    for m in meshes:
        m.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    if len(meshes) > 1:
        bpy.ops.object.join()
    obj = bpy.context.active_object
    bpy.ops.object.parent_clear(type="CLEAR_KEEP_TRANSFORM")
    for o in list(bpy.context.scene.objects):
        if o is not obj:
            bpy.data.objects.remove(o, do_unlink=True)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    vs = [v.co for v in obj.data.vertices]
    mn = Vector([min(v[i] for v in vs) for i in range(3)])
    mx = Vector([max(v[i] for v in vs) for i in range(3)])
    c = (mn + mx) / 2
    z = mn.z + (mx.z - mn.z) * grip if grip is not None else c.z
    # centre on the handle itself at the grip height (a bounding box centre drifts toward an axe blade)
    band = [v for v in vs if abs(v.z - z) < (mx.z - mn.z) * 0.04] if grip is not None else []
    if len(band) > 8:
        c = Vector((sum(v.x for v in band) / len(band), sum(v.y for v in band) / len(band), 0))
    for v in obj.data.vertices:
        v.co -= Vector((c.x, c.y, z))
    out = ROOT / "public" / "models" / "weapons" / f"{name}.glb"
    out.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=str(out), export_format="GLB", export_image_format="JPEG", export_jpeg_quality=88)
    print("WEAPON", name, "length", round(mx.z - mn.z, 3))
