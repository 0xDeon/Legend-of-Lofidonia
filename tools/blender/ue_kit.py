"""Outfit kits for the story cast (build_char.py heroes on the UE game skeleton): one base body per Universal Base
Character, every hero's clothes and gear cut into slot pieces that fit it.

blender -b --factory-startup -P tools/blender/ue_kit.py -- OUT_DIR BASE_DIR [HERO ...]   (default: the whole CAST)

Writes:
  BASE_DIR/ubc_<body>_base.glb   the body on the game skeleton, cut into regions, skin texture greyed (the kit tints
                                 it), a morph `bulk` (build_yeti.bulk as a shape: weight = bulk - 1) and fit_<piece id>
                                 morphs for every piece made on it
  OUT_DIR/pieces/<id>.glb|json   one piece per slot per hero, each with its own `bulk` morph so it broadens with the body
  OUT_DIR/<hero>/outfit.json     the hero's kit: its base, skin tint, bulk and eyes; every piece of its body, its own
                                 pieces as the default outfit
  OUT_DIR/kit_report.json        triangles, coverage and texture bytes per piece

Pieces of one body fit every hero on it (they differ only in bulk and tint); pieces never move between bodies.
"""
import json
import os
import sys
from collections import defaultdict

import bpy
from mathutils import Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import body_regions  # noqa: E402
import build_char as bc  # noqa: E402
import fitlib  # noqa: E402
from build_yeti import GEAR, weights_of, main_bone  # noqa: E402
from cast_specs import CAST  # noqa: E402
from eve_kit import export, pack_glb, tris  # noqa: E402

SKELETON = "ue"
HIDE_AT = 0.9
NEVER_HIDES = {"head": ["head", "neck"], "hair": ["head", "neck"]}
SLOT_OF = {
    "tunic": "torso", "shirt": "torso", "robe": "torso", "breastplate": "torso", "apron": "torso",
    "trousers": "legs", "boots": "feet", "greaves": "feet", "sandals": "feet",
    "gloves": "hands", "gauntlets": "hands", "wraps": "hands",
    "hood": "head", "horns": "head", "hair": "hair",
}
BULK_BONES = ("spine_02", "spine_03", "clavicle_", "upperarm_", "lowerarm_", "neck_01")
MAX_PX = 1024
MAX_TRIS = 15000


def bulk_key(obj, rig):
    """build_yeti.bulk at amount 2 as a shape key: weight w gives bulk 1 + w."""
    bones = {b.name: (rig.matrix_world @ b.head_local, rig.matrix_world @ b.tail_local) for b in rig.data.bones}
    mw = obj.matrix_world
    inv = mw.inverted().to_3x3()
    if not obj.data.shape_keys:
        obj.shape_key_add(name="Basis", from_mix=False)
    key = obj.shape_key_add(name="bulk", from_mix=False)
    for k, v, w in zip(key.data, obj.data.vertices, weights_of(obj)):
        mb = main_bone(w)
        if not mb.startswith(BULK_BONES):
            continue
        p = mw @ v.co
        h, t = bones[mb]
        ax = t - h
        f = max(0.0, min(1.0, (p - h).dot(ax) / max(ax.length_squared, 1e-9)))
        k.co = v.co + inv @ (p - (h + ax * f))


def greyed(obj, keep):
    bc.tint(obj, "#ffffff", keep)


def new_objects(before):
    return [o for o in bpy.context.scene.objects if o.name not in before and o.type == "MESH"]


def join(objs, name):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active
    o.name = o.data.name = name
    # flat-coloured: vertex colours (black where a joined part had none) and the body's spare UV sets go
    for a in list(o.data.color_attributes):
        o.data.color_attributes.remove(a)
    for uv in list(o.data.uv_layers)[1:]:
        o.data.uv_layers.remove(uv)
    if tris(o) > MAX_TRIS:
        d = o.modifiers.new("decimate", "DECIMATE")
        d.ratio = MAX_TRIS / tris(o)
        bpy.ops.object.modifier_move_to_index(modifier=d.name, index=0)
        bpy.ops.object.modifier_apply(modifier=d.name)
    return o


def hero_parts(char_id, rig, body, hair):
    """The hero's clothes and gear on the unbulked body, by slot."""
    spec = CAST[char_id]
    by_slot = defaultdict(list)

    def made(slot, fn):
        before = {o.name for o in bpy.context.scene.objects}
        fn()
        by_slot[slot] += new_objects(before)

    for name, color, opts in spec["layers"]:
        made(SLOT_OF[name], lambda: bc.layer(body, name, color, opts))
    for name, kwargs in spec.get("gear", []):
        made(SLOT_OF.get(name, "accessory"), lambda: GEAR[name](body, rig, **kwargs))
    if spec.get("horns"):
        made("head", lambda: bc.horns(body, rig, **spec["horns"]))
    if spec.get("cape"):
        made("accessory", lambda: bc.cape(body, rig, **spec["cape"]))
    if spec.get("hair"):
        h = hair.copy()
        h.data = hair.data.copy()
        bpy.context.collection.objects.link(h)
        by_slot["hair"].append(h)
    return {slot: join(objs, f"{char_id}_{slot}") for slot, objs in by_slot.items()}


def build(out_dir, base_dir, heroes):
    os.makedirs(os.path.join(out_dir, "pieces"), exist_ok=True)
    report = {"bases": {}, "pieces": {}}
    for kind in ("female", "male"):
        cast = [h for h in heroes if CAST[h]["body"] == kind]
        if not cast:
            continue
        rig, body, extras = bc.load(kind)
        hair = next(o for o in extras if any(s.material and "Hair" in s.material.name for s in o.material_slots))
        eyes = [o for o in extras if o is not hair and o.vertex_groups]
        greyed(body, 0.9)
        greyed(hair, 1.1)
        pieces = {}
        for h in cast:
            for slot, o in hero_parts(h, rig, body, hair).items():
                pieces[(h, slot)] = o
        bpy.data.objects.remove(hair, do_unlink=True)
        regions = body_regions.assign(body, SKELETON, body.data.materials[0])
        cover, hides = {}, {}
        for (h, slot), o in pieces.items():
            cover[o.name] = fitlib.coverage(body, rig, o)
            hides[o.name] = sorted({r for r, c in cover[o.name].items() if c >= HIDE_AT} - set(NEVER_HIDES.get(slot, [])))
        names = {g.index: g.name[7:] for g in body.vertex_groups if g.name.startswith("region_")}
        regions_of = [{names[g.group] for g in v.groups if g.group in names} for v in body.data.vertices]
        bulk_key(body, rig)
        for (h, slot), o in pieces.items():
            if slot == "hair":
                continue
            delta = fitlib.radial_fit(body, rig, [o], only={i for i, rs in enumerate(regions_of) if rs - set(hides[o.name])}, apply=False)
            moved = sum(d.length > 1e-6 for d in delta)
            print("FIT", o.name, "moves", moved)
            if moved:
                key = body.shape_key_add(name="fit_" + o.name, from_mix=False)
                for k, d in zip(key.data, delta):
                    k.co += d
        for o in pieces.values():
            bulk_key(o, rig)
        for img in bpy.data.images:
            w, hgt = img.size
            if max(w, hgt) > MAX_PX:
                s = MAX_PX / max(w, hgt)
                img.scale(int(w * s), int(hgt * s))

        base_name = f"ubc_{kind}_base"
        export([rig, body, *eyes], os.path.join(base_dir, base_name + ".glb"), "GLB", False)
        report["bases"][base_name] = {"tris": tris(body) + sum(tris(e) for e in eyes), "regions": regions,
                                      "bytes": os.path.getsize(os.path.join(base_dir, base_name + ".glb"))}
        ids = []
        for (h, slot), o in pieces.items():
            pid = o.name
            gl = os.path.join(out_dir, "pieces", pid + ".gltf")
            export([rig, o], gl, "GLTF_SEPARATE", False, export_texture_dir="textures")
            j = pack_glb(gl, os.path.join(out_dir, "pieces", pid + ".glb"))
            data = {"id": pid, "slot": slot, "glb": f"{pid}.glb", "skeleton": SKELETON, "base": f"/models/chars/{base_name}.glb",
                    "hides": hides[pid], "tris": tris(o)}
            if slot == "hair":
                data["tint"] = CAST[h]["hair"]
            with open(os.path.join(out_dir, "pieces", pid + ".json"), "w") as f:
                json.dump(data, f, indent=2)
            imgs = [i.get("uri") for i in j.get("images", [])]
            report["pieces"][pid] = {**data, "coverage": {r: round(c, 3) for r, c in sorted(cover[pid].items())}, "images": imgs,
                                     "texture_bytes": sum(4 * w * hh * 4 // 3 for i in bpy.data.images for w, hh in [i.size]
                                                          if any(u and os.path.splitext(os.path.basename(u))[0] == i.name for u in imgs))}
            ids.append(pid)
            print("PIECE", pid, slot, "tris", tris(o), "hides", hides[pid])
        for h in cast:
            spec = CAST[h]
            kit = {"skeleton": SKELETON, "base": f"/models/chars/{base_name}.glb",
                   "body": {"tint": spec["skin"], "morphs": {"bulk": round(spec.get("bulk", 1.0) - 1, 3)}, **({"eyes": spec["eyes"]} if spec.get("eyes") else {})},
                   "pieces": [f"../pieces/{p}.json" for p in ids], "default": [p for p in ids if p.startswith(h + "_")]}
            os.makedirs(os.path.join(out_dir, h), exist_ok=True)
            with open(os.path.join(out_dir, h, "outfit.json"), "w") as f:
                json.dump(kit, f, indent=2)
    with open(os.path.join(out_dir, "kit_report.json"), "w") as f:
        json.dump(report, f, indent=1)
    print("KIT DONE")


if __name__ == "__main__":
    a = sys.argv[sys.argv.index("--") + 1:]
    build(a[0], a[1], a[2:] or list(CAST))
