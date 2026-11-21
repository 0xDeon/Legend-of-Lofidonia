"""Import the Sketchfab 'Yeti Warrior' (CC-BY, Selachi_art / concept Oskars Samovics) and export
a clean, textured FBX for Mixamo auto-rigging plus a GLB preview.

blender -b --factory-startup -P tools/blender/prep_yeti_warrior.py
"""
from pathlib import Path

import bpy
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "assets" / "yeti_warrior" / "src" / "model" / "model"
OUT = ROOT / "assets" / "yeti_warrior"

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.wm.obj_import(filepath=str(ROOT / "assets" / "yeti_warrior" / "model.obj"), up_axis="Y", forward_axis="NEGATIVE_Z")
meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
for o in bpy.context.scene.objects:
    if o.type != "MESH":
        o.select_set(False)
bpy.ops.object.select_all(action="DESELECT")
for m in meshes:
    m.select_set(True)
bpy.context.view_layer.objects.active = meshes[0]
if len(meshes) > 1:
    bpy.ops.object.join()
body = bpy.context.active_object
bpy.ops.object.parent_clear(type="CLEAR_KEEP_TRANSFORM")
for o in list(bpy.context.scene.objects):
    if o is not body:
        bpy.data.objects.remove(o, do_unlink=True)
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

# feet on the ground, centred, 2 m tall, facing -Y (Blender front)
bb = [Vector(c) for c in body.bound_box]
mn = Vector((min(v.x for v in bb), min(v.y for v in bb), min(v.z for v in bb)))
mx = Vector((max(v.x for v in bb), max(v.y for v in bb), max(v.z for v in bb)))
s = 2.0 / (mx.z - mn.z)
body.scale = (s, s, s)
body.location = (-(mn.x + mx.x) / 2 * s, -(mn.y + mx.y) / 2 * s, -mn.z * s)
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
body.name = "YetiWarrior"

# PBR material from the Sketchfab textures
mat = bpy.data.materials.new("yeti")
mat.use_nodes = True
nt = mat.node_tree
bsdf = nt.nodes["Principled BSDF"]


def tex(name, non_color=False):
    n = nt.nodes.new("ShaderNodeTexImage")
    n.image = bpy.data.images.load(str(SRC / "textures" / name))
    if non_color:
        n.image.colorspace_settings.name = "Non-Color"
    return n


nt.links.new(tex("lambert2_albedo.jpg").outputs["Color"], bsdf.inputs["Base Color"])
nt.links.new(tex("lambert2_roughness.jpg", True).outputs["Color"], bsdf.inputs["Roughness"])
nt.links.new(tex("lambert2_metallic.jpg", True).outputs["Color"], bsdf.inputs["Metallic"])
nm = nt.nodes.new("ShaderNodeNormalMap")
nt.links.new(tex("lambert2_normal.png", True).outputs["Color"], nm.inputs["Color"])
nt.links.new(nm.outputs["Normal"], bsdf.inputs["Normal"])
body.data.materials.clear()
body.data.materials.append(mat)
for p in body.data.polygons:
    p.use_smooth = True

print("STATS verts", len(body.data.vertices), "faces", len(body.data.polygons),
      "dims", tuple(round(d, 3) for d in body.dimensions))
bpy.ops.export_scene.fbx(filepath=str(OUT / "YetiWarrior_for_Mixamo.fbx"), use_selection=False,
                         path_mode="COPY", embed_textures=True, apply_unit_scale=True, bake_space_transform=False)
bpy.ops.export_scene.gltf(filepath=str(OUT / "yeti_warrior_static.glb"), export_format="GLB")
obj_dir = OUT / "mixamo_obj"
obj_dir.mkdir(exist_ok=True)
bpy.ops.wm.obj_export(filepath=str(obj_dir / "YetiWarrior.obj"), export_materials=True, path_mode="COPY",
                      export_uv=True, export_normals=True, forward_axis="NEGATIVE_Z", up_axis="Y")
print("EXPORTED")
