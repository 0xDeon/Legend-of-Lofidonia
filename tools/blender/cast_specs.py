"""Look of each character in the story cast, built by build_char.py on the Universal Base Character.

body: "male" | "female". bulk: >1 broadens chest, shoulders and arms. hair: hex tint, or None for bald.
layers: clothing and armour cut from the body's own surface (see build_char.LAYERS for the regions).
gear: pieces from build_yeti.GEAR (scarf, strap, belt, pauldron, bracer, chest_emblem).
extras: horns, cape, glowing eyes.
"""

CAST = {
    # ---- joins the party: ranger of the Greenwood
    "rhea": {
        "body": "female", "bulk": 1.0, "skin": "#c98f6b", "hair": "#7a2e1f",
        "layers": [
            ("tunic", "#3f6b3a", {}),
            ("trousers", "#5a4330", {}),
            ("boots", "#2e2620", {}),
            ("gloves", "#4a3424", {}),
            ("hood", "#2f5530", {}),
        ],
        "gear": [
            ("belt", {"color": "#4a3424", "buckle": "#c9b27a"}),
            ("strap", {"color": "#4a3424", "buckle": "#c9b27a"}),
            ("bracer", {"side": "L", "color": "#5b3a24"}),
        ],
    },
    # ---- joins the party: wandering monk and healer
    "odo": {
        "body": "male", "bulk": 1.12, "skin": "#8a5a3c", "hair": None,
        "layers": [
            ("robe", "#c97a24", {}),
            ("trousers", "#7a4f22", {}),
            ("wraps", "#e8dcc0", {}),
            ("sandals", "#5b3a24", {}),
        ],
        "gear": [
            ("belt", {"color": "#a8322a", "buckle": "#e0c16a"}),
            ("scarf", {"color": "#a8322a"}),
        ],
    },
    # ---- final boss: wore a stolen face the night the princess fell
    "malvoryn": {
        "body": "male", "bulk": 1.35, "skin": "#6e1c26", "hair": None, "eyes": "#ff7a1a",
        "layers": [
            ("breastplate", "#1d1a24", {"metal": 0.8, "rough": 0.35}),
            ("trousers", "#14121a", {}),
            ("greaves", "#26222e", {"metal": 0.8, "rough": 0.35}),
            ("gauntlets", "#26222e", {"metal": 0.8, "rough": 0.35}),
        ],
        "gear": [
            ("pauldron", {"side": "L", "color": "#2a2633", "trim": "#8a1f2a", "crystal": "#ff5a2a"}),
            ("pauldron", {"side": "R", "color": "#2a2633", "trim": "#8a1f2a", "crystal": "#ff5a2a"}),
            ("chest_emblem", {"color": "#8a1f2a", "gem": "#ff5a2a"}),
            ("belt", {"color": "#2a2633", "buckle": "#8a1f2a"}),
        ],
        "horns": {"color": "#141218", "size": 1.6},
        "cape": {"color": "#5a0f1a", "length": 0.95},
    },
    # ---- the demon lord's lieutenant
    "vexra": {
        "body": "female", "bulk": 1.05, "skin": "#5b4a7a", "hair": "#e8e6f0", "eyes": "#c86bff",
        "layers": [
            ("breastplate", "#2b2236", {"metal": 0.7, "rough": 0.4}),
            ("trousers", "#17131f", {}),
            ("boots", "#2b2236", {"metal": 0.6, "rough": 0.45}),
            ("gloves", "#2b2236", {"metal": 0.6, "rough": 0.45}),
        ],
        "gear": [
            ("pauldron", {"side": "R", "color": "#3a2f4a", "trim": "#c86bff", "crystal": "#c86bff"}),
            ("belt", {"color": "#3a2f4a", "buckle": "#c86bff"}),
            ("bracer", {"side": "L", "color": "#3a2f4a", "trim": "#c86bff"}),
        ],
        "horns": {"color": "#1c1626", "size": 0.9},
        "cape": {"color": "#2a1840", "length": 0.7},
    },
    # ---- the old smith who knows where the pieces of the sword lie
    "hollis": {
        "body": "male", "bulk": 1.18, "skin": "#e0b08a", "hair": "#9a9a9a",
        "layers": [
            ("shirt", "#b9b1a0", {}),
            ("apron", "#6b4a2b", {"rough": 0.9}),
            ("trousers", "#4a4a52", {}),
            ("boots", "#3a2a1e", {}),
            ("gloves", "#3a2a1e", {}),
        ],
        "gear": [
            ("belt", {"color": "#3a2a1e", "buckle": "#b8b8b8"}),
            ("bracer", {"side": "R", "color": "#3a2a1e"}),
        ],
    },
}
