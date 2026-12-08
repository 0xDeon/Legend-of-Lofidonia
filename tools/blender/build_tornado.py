"""Build the tornado spell's meshes: a twisting funnel, the debris cloud round its foot and the cloud collar at its top.

blender -b --factory-startup -P tools/blender/build_tornado.py -- public/models/fx/tornado.glb
Every piece is one unit across and sits on the origin; the game scales them and puts the dirty see-through
material on. UV u runs round each piece and v runs up it, so a texture scrolled along v climbs the funnel.
"""
import math
import sys
from pathlib import Path

import bmesh
import bpy
from mathutils import Vector, noise

out = Path(sys.argv[sys.argv.index("--") + 1])
out.parent.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)


def zup(p):
    x, y, z = p
    return (x, -z, y)


def lathe(name, rings, segs, shape):
    """shape(h, a) -> (x, up, z) in glTF axes: a surface of revolution, h 0..1 up it, a 0..2pi round it."""
    me = bpy.data.meshes.new(name)
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    grid = [[bm.verts.new(zup(shape(r / rings, 2 * math.pi * (s % segs) / segs))) for s in range(segs)] for r in range(rings + 1)]
    for r in range(rings):
        for s in range(segs):
            s2 = (s + 1) % segs
            f = bm.faces.new((grid[r][s], grid[r][s2], grid[r + 1][s2], grid[r + 1][s]))
            for loop, (uu, vv) in zip(f.loops, ((s, r), (s + 1, r), (s + 1, r + 1), (s, r + 1))):
                loop[uv].uv = (uu / segs, 1 - vv / rings)
    bm.normal_update()
    bm.to_mesh(me)
    bm.free()
    for p in me.polygons:
        p.use_smooth = True
    o = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(o)
    return o


def lumps(x, y, z, scale, amount):
    return 1 + amount * noise.noise(Vector((x * scale, y * scale, z * scale)))


def funnel(h, a):
    # a thin rope at the ground flaring into a wide cone at the cloud, leaning and bending as it climbs
    r = 0.07 + 0.16 * h + 0.77 * h ** 2.6
    r *= lumps(math.cos(a) * 2, math.sin(a) * 2, h * 7, 1.3, 0.16 * (0.3 + h))
    cx = 0.22 * math.sin(h * math.pi * 1.15) * (1 - h * 0.4)
    cz = 0.08 * math.sin(h * math.pi * 2.3)
    return (cx + math.cos(a) * r, h, cz + math.sin(a) * r)


def skirt(h, a):
    # a squat, churning cloud of dust round the foot, open underneath
    r = 1 - 0.75 * h ** 1.6
    r *= lumps(math.cos(a) * 3, math.sin(a) * 3, h * 3, 1.1, 0.28)
    y = 0.4 * math.sin(h * math.pi * 0.5) * lumps(math.cos(a) * 4, h, math.sin(a) * 4, 1.0, 0.35)
    return (math.cos(a) * r, y, math.sin(a) * r)


def collar(h, a):
    # the low lowering of the cloud base the funnel hangs from: a flat, ragged disc
    r = math.sin(h * math.pi * 0.5)
    r *= lumps(math.cos(a) * 2.5, math.sin(a) * 2.5, 0, 1.2, 0.22)
    y = -0.12 * (1 - h) ** 2 + 0.05 * noise.noise(Vector((math.cos(a) * 4, math.sin(a) * 4, h * 3)))
    return (math.cos(a) * r, y, math.sin(a) * r)


lathe("funnel", 40, 48, funnel)
lathe("skirt", 8, 40, skirt)
lathe("collar", 12, 64, collar)

bpy.ops.export_scene.gltf(
    filepath=str(out),
    export_format="GLB",
    export_materials="NONE",
    export_normals=True,
    export_texcoords=True,
    export_apply=True,
)
print("wrote", out)
