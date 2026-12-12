"""An MPFB (MakeHuman, CC0) hair or clothing asset for a base body made by rebase_body.py --body: the same MPFB human,
wearing the asset, posed the same way, the asset baked and written as a plain mesh GLB (no rig) for
fit_outfit.py --garment SLOT --no-align.

blender -b -P tools/blender/mpfb_asset.py -- BASE.glb male|female ASSET.mhclo OUT.glb [Hair|Clothes] [own|target]

ASSET.mhclo: an asset of the MakeHuman system assets (CC0), its .obj, .mhmat and textures beside it. Needs the
MPFB extension. Prints how far the rebuilt body lies from BASE's body: it should be ~0.
own (default): BASE's joints are the human's own (rebase_body.py --body, exo_base); target: the human was scaled and
posed onto BASE's skeleton (eve_kit.make_body, eve_base).
"""
import os
import sys

import bpy
import numpy as np
from mathutils import Matrix
from mathutils.kdtree import KDTree

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import eve_kit  # noqa: E402

args = sys.argv[sys.argv.index("--") + 1:]
base, sex, mhclo, out = args[:4]
kind = args[4] if len(args) > 4 else "Hair"
joints = args[5] if len(args) > 5 else "own"

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=base)
arm = next(o for o in bpy.context.scene.objects if o.type == "ARMATURE")
ref = max((o for o in bpy.context.scene.objects if o.type == "MESH"), key=lambda o: len(o.data.vertices))
for pb in arm.pose.bones:
    pb.matrix_basis = Matrix()
bpy.context.view_layer.update()

hs, ts = eve_kit.mpfb()
macro = ts.get_default_macro_info_dict()
macro.update(eve_kit.MALE if sex == "male" else eve_kit.FEMALE)
human = hs.create_human(macro_detail_dict=macro, detailed_helpers=True, extra_vertex_groups=False)
rig = hs.add_builtin_rig(human, "mixamo")
asset = hs.add_mhclo_asset(mhclo, human, asset_type=kind, subdiv_levels=0, material_type="MAKESKIN")
for o in (human, asset):
    for m in o.modifiers:
        if m.type == "ARMATURE":
            m.use_deform_preserve_volume = False
# posed as BASE's body was baked: onto its own joints (rebase_body --body) or onto BASE's skeleton (eve_kit)
eve_kit.pose_to(rig, arm, own_joints=joints == "own")

body = eve_kit.baked_copy(human, "check")
body.data.transform(body.matrix_world)
kd = KDTree(len(ref.data.vertices))
for i, v in enumerate(ref.data.vertices):
    kd.insert(ref.matrix_world @ v.co, i)
kd.balance()
d = np.array([kd.find(v.co)[2] for v in body.data.vertices])
print("BODY OFFSET mean", round(float(d.mean()), 5), "max", round(float(d.max()), 5))

baked = eve_kit.baked_copy(asset, os.path.splitext(os.path.basename(mhclo))[0])
baked.data.transform(baked.matrix_world)
baked.matrix_world = Matrix()
baked.vertex_groups.clear()

# MakeSkin node groups do not reach glTF: a plain material with the asset's texture and its alpha
folder = os.path.dirname(mhclo)
with open(os.path.splitext(mhclo)[0] + ".mhmat") as f:
    tex = next(line.split(None, 1)[1].strip() for line in f if line.startswith("diffuseTexture"))
mat = bpy.data.materials.new(baked.name)
mat.use_nodes = True
nt = mat.node_tree
bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
img = nt.nodes.new("ShaderNodeTexImage")
img.image = bpy.data.images.load(os.path.join(folder, tex))
nt.links.new(img.outputs["Color"], bsdf.inputs["Base Color"])
bsdf.inputs["Roughness"].default_value = 0.7
# alpha only where the texture has some (hair cards): an opaque garment exported as blended sorts its inner layers
# (a shirt under a jacket, pocket linings) over its outer ones, and costs a transparent pass
px = np.empty(img.image.size[0] * img.image.size[1] * 4, np.float32)
img.image.pixels.foreach_get(px)
if img.image.channels == 4 and float((px[3::4] < 0.5).mean()) > 0.001:
    nt.links.new(img.outputs["Alpha"], bsdf.inputs["Alpha"])
    mat.surface_render_method = "DITHERED"
baked.data.materials.clear()
baked.data.materials.append(mat)

for o in list(bpy.context.scene.objects):
    if o is not baked:
        bpy.data.objects.remove(o, do_unlink=True)
bpy.ops.export_scene.gltf(filepath=out, export_format="GLB", use_selection=False, export_animations=False)
print("ASSET", baked.name, len(baked.data.polygons), "faces ->", out)
