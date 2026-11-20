"""Look of each yeti hero: palette + gear (see build_yeti.GEAR)."""

HEROES = {
    "frost-1": {
        "palette": {"fur": "#d9e0ea", "fur_tip": "#f4f7fb", "skin": "#7aa2e3", "muzzle": "#9dbcef", "nose": "#2a3b6a", "eyes": "#3a7be0"},
        "bulk": 1.18,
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
