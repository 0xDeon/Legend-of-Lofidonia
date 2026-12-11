"""The in-game wardrobes: every outfit piece fitted to each playable base body, its named outfits and piece names.

python tools/build_wardrobes.py   -> public/models/outfits/wardrobe/female/outfit.json, male/outfit.json

Each wardrobe is an outfit kit (src/characters/outfits/kit.ts) listing pieces from the kits fitted to its body; every
piece's JSON names that body in "base", so a piece never goes on a body it was not fitted to.
"""
import json
import os

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "public", "models", "outfits")
OUT = os.path.join(ROOT, "wardrobe")

# body: (base glb, sex letter of the MakeHuman pieces, {kit folder: piece id prefix} of the Mixamo outfits on it)
BODIES = {
    "female": ("/models/chars/eve_base.glb", "f", {"eve": "eve", "maria": "maria", "kachujin": "kachujin", "exo": "exo"}),
    "male": ("/models/chars/exo_base.glb", "m", {"on_exo/exo": "exo_x", "on_exo/maria": "maria_x",
                                                 "on_exo/kachujin": "kachujin_x"}),
}
EXTRA = {"male": ["on_exo/mpfb_short02", "on_exo/mpfb_short04"]}
MH = ["denim", "parka", "suit", "skirt", "boots", "oxfords"]
CLOTHING = ("torso", "legs", "feet", "hands", "accessory")
# named outfits: (id, name, [piece ids]); {x} is the Mixamo prefix, {s} the MakeHuman sex letter
MIXAMO = [("exo", "Exo Suit", "exo"), ("maria", "Mercenary", "maria"), ("kachujin", "Samurai", "kachujin")]
MH_OUTFITS = [
    ("casual", "Casual", ["mh_denim_{s}_torso", "mh_denim_{s}_legs", "mh_boots_{s}_feet"]),
    ("rugged", "Rugged", ["mh_parka_{s}_torso", "mh_denim_{s}_legs", "mh_boots_{s}_feet"]),
    ("formal", "Formal", ["mh_suit_{s}_torso", "mh_suit_{s}_legs", "mh_oxfords_{s}_feet"]),
    ("town", "Town", ["mh_denim_{s}_torso", "mh_skirt_{s}_legs", "mh_oxfords_{s}_feet"]),
]
NAMES = {
    "mh_denim_{s}_torso": "Denim shirt", "mh_denim_{s}_legs": "Jeans", "mh_parka_{s}_torso": "Parka",
    "mh_suit_{s}_torso": "Suit jacket", "mh_suit_{s}_legs": "Suit trousers", "mh_skirt_{s}_legs": "Pencil skirt",
    "mh_boots_{s}_feet": "Work boots", "mh_oxfords_{s}_feet": "Oxford shoes",
    "eve_jacket": "Wanderer jacket", "eve_skirt_tights": "Skirt and tights", "eve_boots": "Wanderer boots",
    "eve_gloves": "Wanderer gloves", "eve_belt": "Belt", "eve_head": "Eve", "eve_hair": "Eve's hair",
    "exo_x_head": "Exo", "mpfb_short02_hair": "Short swept", "mpfb_short04_hair": "Short crop",
}
SLOT_WORD = {"torso": "top", "legs": "trousers", "feet": "boots", "hands": "gloves", "hair": "hair", "head": "head"}


def pieces_in(folder):
    with open(os.path.join(ROOT, folder, "outfit.json")) as f:
        kit = json.load(f)
    return [os.path.join(folder, p).replace("\\", "/") for p in kit["pieces"]]


def piece(path):
    with open(os.path.join(ROOT, path)) as f:
        return json.load(f)


def build(body):
    base, s, mixamo = BODIES[body]
    paths = [p for k in mixamo for p in pieces_in(k)] + [p for k in EXTRA.get(body, []) for p in pieces_in(k)]
    paths += [p for n in MH for p in pieces_in(f"mh/{body}/{n}")]
    data = {p: piece(p) for p in paths}
    for p, d in data.items():
        if d.get("base") != base:
            raise SystemExit(f"{p}: fitted to {d.get('base')}, not {base}")
    ids = {d["id"]: d for d in data.values()}

    def clothes(prefix):
        return [i for i, d in ids.items() if i.startswith(prefix + "_") and d["slot"] in CLOTHING]

    outfits = []
    if body == "female":
        outfits.append({"id": "wanderer", "name": "Wanderer", "pieces": clothes("eve")})
    for oid, name, kit in MIXAMO:
        outfits.append({"id": oid, "name": name, "pieces": clothes(mixamo_prefix(mixamo, kit))})
    for oid, name, ps in MH_OUTFITS:
        outfits.append({"id": oid, "name": name, "pieces": [p.format(s=s) for p in ps]})
    for o in outfits:
        missing = [p for p in o["pieces"] if p not in ids]
        if missing or not o["pieces"]:
            raise SystemExit(f"{body} outfit {o['id']}: missing {missing}")

    names = {k.format(s=s): v for k, v in NAMES.items() if k.format(s=s) in ids}
    for oid, name, kit in MIXAMO:
        for i in ids:
            pre = mixamo_prefix(mixamo, kit) + "_"
            if i.startswith(pre) and i not in names:
                names[i] = f"{name} {SLOT_WORD.get(ids[i]['slot'], ids[i]['slot'])}"
    if body == "female":
        default = [i for i in ids if i.startswith("eve_")]
    else:
        default = ["exo_x_head", "mpfb_short02_hair"] + clothes("exo_x")
    return {"skeleton": "mixamo", "base": base, "pieces": ["../../" + p for p in paths], "default": default,
            "outfits": outfits, "names": names}


def mixamo_prefix(mixamo, kit):
    return next(v for k, v in mixamo.items() if k.split("/")[-1] == kit)


def main():
    for body in BODIES:
        w = build(body)
        os.makedirs(os.path.join(OUT, body), exist_ok=True)
        with open(os.path.join(OUT, body, "outfit.json"), "w", newline="\n") as f:
            json.dump(w, f, indent=2)
            f.write("\n")
        print(body, len(w["pieces"]), "pieces,", len(w["outfits"]), "outfits")


if __name__ == "__main__":
    main()
