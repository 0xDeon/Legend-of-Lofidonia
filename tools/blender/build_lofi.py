"""Build "Lofi", the main yeti hero, from the rigged Frosty body.

blender -b --factory-startup -P tools/blender/build_lofi.py -- IN_rigged_frosty.glb OUT.glb [PREVIEW.png]

Body: Frosty's texture recoloured to the Lofi palette (white fur with pale-blue shading, blue skin).
Head: the Lofi face built from simple shapes (blue face plate, big heavy-lidded eyes, wide flat
lips, light muzzle, nose, round ears, small horns), skinned 100% to the Head bone.
Character faces -Y in this file.
"""
import colorsys
import math
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

argv = sys.argv[sys.argv.index("--") + 1:]
inp, out = argv[0], argv[1]
preview = argv[2] if len(argv) > 2 else None

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=inp)
arm = next(o for o in bpy.context.scene.objects if o.type == "ARMATURE")
body = next(o for o in bpy.context.scene.objects if o.type == "MESH")


def hexrgb(h):
    h = h.lstrip("#")
    return tuple(int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))


# ---------- recolour the body texture ----------
FUR_SHADOW = np.array(hexrgb("#b4c4e6"))
FUR_LIGHT = np.array(hexrgb("#ffffff"))
SKIN_DARK = np.array(hexrgb("#3d5ea6"))
SKIN_LIGHT = np.array(hexrgb("#7fa2e4"))
CLAW = np.array(hexrgb("#2c3f72"))
for img in bpy.data.images:
    w, h = img.size
    if not w or 'normal' in img.name.lower() or 'metallic' in img.name.lower() or 'rough' in img.name.lower():
        continue
    px = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(px)
    px = px.reshape(-1, 4)
    rgb = px[:, :3]
    mx = rgb.max(1)
    mn = rgb.min(1)
    v = mx
    s = np.where(mx > 1e-4, (mx - mn) / np.maximum(mx, 1e-4), 0)
    r, g, b = rgb[:, 0], rgb[:, 1], rgb[:, 2]
    pink = (r > b * 1.08) & (r > g * 1.12) & (r > 0.42) & (s > 0.12)
    teal = (g > r * 1.3) & (g > b * 1.02) & (s > 0.3)
    dark = (v < 0.03) & ~pink
    fur = ~(pink | teal | dark)
    t = np.clip((v - 0.12) / 0.55, 0, 1) ** 0.6
    out_rgb = rgb.copy()
    out_rgb[fur] = FUR_SHADOW + (FUR_LIGHT - FUR_SHADOW) * t[fur, None]
    ts = np.clip((v - 0.3) / 0.6, 0, 1)
    out_rgb[pink] = SKIN_DARK + (SKIN_LIGHT - SKIN_DARK) * ts[pink, None]
    out_rgb[teal] = CLAW
    out_rgb[dark] = CLAW * 0.8 + 0.05
    px[:, :3] = out_rgb
    img.pixels.foreach_set(px.ravel())
    img.pack()
    print("RECOLOUR", img.name, "fur", int(fur.sum()), "skin", int(pink.sum()))

# ---------- the Lofi head ----------
MATS = {}


def mat(name, col, rough=0.75):
    if name in MATS:
        return MATS[name]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (*hexrgb(col), 1)
    bsdf.inputs["Roughness"].default_value = rough
    MATS[name] = m
    return m


parts = []


def ellipsoid(name, centre, radii, col, rough=0.75, rot=(0, 0, 0), cut_below=None, cut_above=None, seg=40):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=seg, ring_count=seg // 2, radius=1, location=(0, 0, 0))
    o = bpy.context.object
    o.name = name
    me = o.data
    bm = bmesh.new()
    bm.from_mesh(me)
    if cut_below is not None or cut_above is not None:
        # cut in unit-sphere space: keep z >= cut_below (eyelid caps) or z <= cut_above
        if cut_below is not None:
            bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=(0, 0, cut_below), plane_no=(0, 0, 1), clear_inner=True)
        if cut_above is not None:
            bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=(0, 0, cut_above), plane_no=(0, 0, 1), clear_outer=True)
    bmesh.ops.scale(bm, vec=radii, verts=bm.verts)
    bmesh.ops.rotate(bm, verts=bm.verts, cent=(0, 0, 0), matrix=Matrix.Rotation(rot[0], 3, "X") @ Matrix.Rotation(rot[1], 3, "Y") @ Matrix.Rotation(rot[2], 3, "Z"))
    bmesh.ops.translate(bm, verts=bm.verts, vec=centre)
    bm.to_mesh(me)
    bm.free()
    for f in me.polygons:
        f.use_smooth = True
    me.materials.append(mat(name.split(".")[0] + "_m" if False else col, col, rough))
    parts.append(o)
    return o


def cone(centre, r, h, col, tilt):
    bpy.ops.mesh.primitive_cone_add(vertices=24, radius1=r, radius2=0.004, depth=h, location=centre)
    o = bpy.context.object
    o.rotation_euler = tilt
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=False)
    for f in o.data.polygons:
        f.use_smooth = True
    o.data.materials.append(mat(col, col, 0.6))
    parts.append(o)
    return o


BLUE = "#3e66c0"
BLUE_DARK = "#284c9c"
MUZZLE = "#b9c0d0"
WHITE = "#f7f9ff"
BLACK = "#11131a"

FZ = 1.63  # face centre height
FY = -0.42  # face plate centre depth (front is -Y)

ellipsoid("face", (0, FY - 0.03, FZ + 0.02), (0.225, 0.13, 0.2), BLUE)
ellipsoid("muzzle", (0, FY - 0.09, FZ - 0.16), (0.19, 0.11, 0.11), MUZZLE)
# lips: wide and flat, lower lip fuller (the Lofi frown)
ellipsoid("lip_up", (0, FY - 0.17, FZ - 0.11), (0.2, 0.06, 0.036), BLUE, 0.5)
ellipsoid("lip_lo", (0, FY - 0.165, FZ - 0.158), (0.185, 0.065, 0.045), BLUE_DARK, 0.5)
# nose with two nostrils
ellipsoid("nose", (0, FY - 0.185, FZ - 0.04), (0.055, 0.04, 0.035), BLUE, 0.5)
for sx in (-1, 1):
    ellipsoid("nostril", (sx * 0.022, FY - 0.222, FZ - 0.046), (0.011, 0.006, 0.009), BLACK, 0.4, seg=16)
# eyes: big white eyeballs, pupils glancing to the side, heavy blue upper lids, small lower lids
for sx in (-1, 1):
    ex, ey, ez, er = sx * 0.105, FY - 0.115, FZ + 0.06, 0.085
    ellipsoid("eye", (ex, ey, ez), (er, er * 0.8, er), WHITE, 0.25)
    ellipsoid("pupil", (ex + 0.03, ey - er * 0.76, ez - 0.012), (0.045, 0.016, 0.048), BLACK, 0.2, seg=24)
    lid = ellipsoid("lid", (ex, ey + 0.002, ez), (er * 1.1, er * 0.9, er * 1.1), BLUE_DARK, 0.6, cut_below=-0.05)
    ellipsoid("lid_lo", (ex, ey - 0.002, ez), (er * 1.06, er * 0.84, er * 1.06), BLUE, 0.6, cut_above=-0.62)
    
    # ears: round, blue, darker inside
    ellipsoid("ear", (sx * 0.26, FY + 0.03, FZ + 0.02), (0.045, 0.075, 0.095), BLUE, 0.6)
    ellipsoid("ear_in", (sx * 0.27, FY - 0.015, FZ + 0.02), (0.03, 0.03, 0.065), BLUE_DARK, 0.6, seg=24)
    # small horns poking out of the crown fur
    cone((sx * 0.14, FY + 0.12, FZ + 0.25), 0.04, 0.12, "#c9d6f2", (math.radians(-15), math.radians(sx * 25), 0))

for i in range(14):
    a = math.radians(-100 + i * 200 / 13)
    r = 0.235
    c = Vector((math.sin(a) * r, FY + 0.03, FZ + 0.03 + math.cos(a) * r * 1.05))
    ln = 0.05 + 0.035 * ((i * 7) % 5) / 4
    cone(tuple(c + Vector((0, 0.05, 0))), 0.04, ln, WHITE, (math.radians(-20), a + math.radians(((i * 5) % 3 - 1) * 12), 0))
    parts[-1].location = c + Vector((math.sin(a), 0, math.cos(a))) * ln * 0.35
    bpy.context.view_layer.objects.active = parts[-1]
    bpy.ops.object.transform_apply(location=True, rotation=False, scale=False)
bpy.ops.object.select_all(action="DESELECT")
for p in parts:
    p.select_set(True)
bpy.context.view_layer.objects.active = parts[0]
bpy.ops.object.join()
head = bpy.context.object
head.name = "lofi_head"
# Lofi has a big head: scale it up around the neck so it stays attached
pivot = Vector((0, FY + 0.12, FZ - 0.22))
for v in head.data.vertices:
    v.co = pivot + (v.co - pivot) * 1.38
grp = head.vertex_groups.new(name="Head")
grp.add(list(range(len(head.data.vertices))), 1.0, "REPLACE")
head.parent = arm
mod = head.modifiers.new("Armature", "ARMATURE")
mod.object = arm
print("HEAD verts", len(head.data.vertices))

if preview:
    sc = bpy.context.scene
    sc.render.engine = "BLENDER_EEVEE_NEXT" if "BLENDER_EEVEE_NEXT" in [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items] else "BLENDER_EEVEE"
    sc.render.resolution_x, sc.render.resolution_y = 800, 800
    sc.view_settings.view_transform = "Standard"
    sc.world = bpy.data.worlds.new("w")
    sc.world.use_nodes = True
    sc.world.node_tree.nodes["Background"].inputs[0].default_value = (0.55, 0.65, 0.85, 1)
    sc.world.node_tree.nodes["Background"].inputs[1].default_value = 1.2
    sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
    sun.data.energy = 3
    sun.rotation_euler = (math.radians(50), 0, math.radians(-30))
    sc.collection.objects.link(sun)
    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    sc.collection.objects.link(cam)
    cam.data.type = "ORTHO"
    sc.camera = cam
    for tag, loc, rot, scale, z in [("face", (0, -6, FZ), (math.pi / 2, 0, 0), 0.9, FZ), ("body", (0, -6, 1.0), (math.pi / 2, 0, 0), 2.4, 1.0),
                                    ("side", (5, -3, FZ), (math.pi / 2, 0, math.radians(59)), 1.0, FZ)]:
        cam.location = loc
        cam.rotation_euler = rot
        cam.data.ortho_scale = scale
        sc.render.filepath = f"{preview}_{tag}.png"
        bpy.ops.render.render(write_still=True)

bpy.ops.object.select_all(action="DESELECT")
arm.select_set(True)
body.select_set(True)
head.select_set(True)
bpy.ops.export_scene.gltf(filepath=out, export_format="GLB", use_selection=True, export_animations=False,
                          export_image_format="JPEG", export_jpeg_quality=90)
print("LOFI", out)
