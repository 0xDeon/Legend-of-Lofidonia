"""The in-game wardrobes: every outfit piece fitted to each playable base body, its named outfits and piece names.

python tools/build_wardrobes.py   -> public/models/outfits/wardrobe/female/outfit.json, male/outfit.json

Each wardrobe is an outfit kit (src/characters/outfits/kit.ts) listing pieces from the kits fitted to its body; every
piece's JSON names that body in "base", so a piece never goes on a body it was not fitted to.
"""
import json
import os

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "public", "models", "outfits")
OUT = os.path.join(ROOT, "wardrobe")

# body: (base glb, sex letter of the MakeHuman pieces, {kit folder: piece id prefix} of the Mixamo outfits on it).
# Men wear men's clothes and women women's: Mercenary (Maria) is a woman's outfit, Samurai (Kachujin) a man's.
BODIES = {
    "female": ("/models/chars/eve_base.glb", "f", {"eve": "eve", "maria": "maria", "exo": "exo"}),
    "male": ("/models/chars/exo_base.glb", "m", {"on_exo/exo": "exo_x", "on_exo/kachujin": "kachujin_x"}),
}
EXTRA = {"male": ["on_exo/mpfb_short02", "on_exo/mpfb_short04"]}
MH = {
    "female": ["jeans", "shorts", "sport", "office", "boots", "sneakers"],
    "male": ["denim", "parka", "suit", "overalls", "boots", "oxfords"],
}
CLOTHING = ("torso", "legs", "feet", "hands", "accessory")
MIXAMO = {
    "female": [("maria", "Mercenary", "maria"), ("exo", "Exo Suit", "exo")],
    "male": [("exo", "Exo Suit", "exo"), ("kachujin", "Samurai", "kachujin")],
}
# named outfits: (id, name, [MakeHuman pieces, by name or name_slot]); a bare name wears all of that garment
MH_OUTFITS = {
    "female": [
        ("casual", "Casual", ["jeans", "sneakers"]),
        ("summer", "Summer", ["shorts", "sneakers"]),
        ("sport", "Sport", ["sport", "sneakers"]),
        ("office", "Office", ["office", "boots"]),
    ],
    "male": [
        ("casual", "Casual", ["denim", "boots"]),
        ("rugged", "Rugged", ["parka", "denim_legs", "boots"]),
        ("formal", "Formal", ["suit", "oxfords"]),
        ("worker", "Worker", ["overalls", "boots"]),
    ],
}
NAMES = {
    "mh_denim_{s}_torso": "Denim shirt", "mh_denim_{s}_legs": "Jeans", "mh_parka_{s}_torso": "Parka",
    "mh_suit_{s}_torso": "Suit jacket", "mh_suit_{s}_legs": "Suit trousers", "mh_overalls_{s}_torso": "Work shirt",
    "mh_overalls_{s}_legs": "Overalls", "mh_oxfords_{s}_feet": "Oxford shoes", "mh_boots_{s}_feet": "Work boots",
    "mh_jeans_{s}_torso": "Blue tee", "mh_jeans_{s}_legs": "Jeans", "mh_shorts_{s}_torso": "Rose tee",
    "mh_shorts_{s}_legs": "Denim shorts", "mh_sport_{s}_torso": "Red tee", "mh_sport_{s}_legs": "Leggings",
    "mh_office_{s}_torso": "Striped blouse", "mh_office_{s}_legs": "Pencil skirt", "mh_sneakers_{s}_feet": "Sneakers",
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
    paths += [p for n in MH[body] for p in pieces_in(f"mh/{body}/{n}")]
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
    for oid, name, kit in MIXAMO[body]:
        outfits.append({"id": oid, "name": name, "pieces": clothes(mixamo_prefix(mixamo, kit))})
    for oid, name, ps in MH_OUTFITS[body]:
        wear = [i for p in ps for i in ([f"mh_{p.replace('_', f'_{s}_')}"] if "_" in p else clothes(f"mh_{p}_{s}"))]
        outfits.append({"id": oid, "name": name, "pieces": wear})
    for o in outfits:
        missing = [p for p in o["pieces"] if p not in ids]
        if missing or not o["pieces"]:
            raise SystemExit(f"{body} outfit {o['id']}: missing {missing}")

    names = {k.format(s=s): v for k, v in NAMES.items() if k.format(s=s) in ids}
    for oid, name, kit in MIXAMO[body]:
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
