"""Look of each yeti hero: palette + gear (see build_yeti.GEAR)."""

HEROES = {
    "frost-1": {
        "palette": {"fur": "#d9e0ea", "fur_tip": "#f4f7fb", "skin": "#6f97dc", "muzzle": "#a9c2ea", "lips": "#5d86d0", "nose": "#1d2b55"},
        "bulk": 1.3,
        "fur_length": 1.15,
        "gear": [
            ("scarf", {"color": "#2f6fd0"}),
            ("strap", {"color": "#5b3a24", "buckle": "#c9d3e0"}),
            ("belt", {"color": "#5b3a24", "buckle": "#c9d3e0"}),
            ("pauldron", {"side": "L", "color": "#cfe3ff", "trim": "#9fb4d6", "crystal": "#8fd8ff"}),
            ("bracer", {"side": "L", "color": "#5b3a24"}),
            ("bracer", {"side": "R", "color": "#5b3a24"}),
            ("chest_emblem", {"color": "#c9d3e0", "gem": "#59b6ff"}),
        ],
    },
}
