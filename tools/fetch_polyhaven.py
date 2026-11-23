"""Download CC0 Poly Haven assets for the world (textures, HDRI, models).

python tools/fetch_polyhaven.py
Writes into assets/polyhaven/ (sources) and public/world/ (game-ready textures + sky).
"""
import json
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "assets" / "polyhaven"
PUB = ROOT / "public" / "world"
UA = {"User-Agent": "lophidonia-dev"}

TEXTURES = {  # game name -> poly haven id
    "grass": "grass_ground",
    "forest": "forest_ground_04",
    "rock": "aerial_rocks_02",
    "snow": "snow_02",
    "sand": "coast_sand_rocks_02",
}
MAPS = {"diff": "Diffuse", "nor_gl": "nor_gl", "rough": "Rough"}
HDRI = "kloofendal_48d_partly_cloudy_puresky"
MODELS = ["antique_katana_01", "kite_shield", "ornate_war_hammer", "wooden_axe_02", "rock_moss_set_01", "rock_moss_set_02", "boulder_01", "fir_sapling", "pine_sapling_small", "tree_stump_01",
          "fern_02", "dead_tree_trunk_02"]


def get_json(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as r:
        return json.load(r)


def fetch(url, dest):
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.exists() and dest.stat().st_size > 0:
        return
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=300) as r, open(dest, "wb") as f:
        while chunk := r.read(1 << 20):
            f.write(chunk)
    print("GOT", dest.relative_to(ROOT))


def main():
    for name, pid in TEXTURES.items():
        files = get_json(f"https://api.polyhaven.com/files/{pid}")
        for short, key in MAPS.items():
            entry = files.get(key) or files.get(key.lower())
            if not entry:
                print("MISSING", pid, key)
                continue
            f = entry["2k"]["jpg"] if "jpg" in entry["2k"] else entry["2k"]["png"]
            fetch(f["url"], PUB / "tex" / f"{name}_{short}.jpg")
    files = get_json(f"https://api.polyhaven.com/files/{HDRI}")
    fetch(files["hdri"]["2k"]["hdr"]["url"], PUB / "sky.hdr")
    for m in MODELS:
        files = get_json(f"https://api.polyhaven.com/files/{m}")
        g = files["gltf"]["1k"]["gltf"]
        fetch(g["url"], SRC / m / f"{m}.gltf")
        for rel, inc in g.get("include", {}).items():
            fetch(inc["url"], SRC / m / rel)


main()
