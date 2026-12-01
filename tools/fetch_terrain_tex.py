"""Download the terrain ground textures (all CC0) and pack them into two texture-array strips.

python tools/fetch_terrain_tex.py
Sources: Poly Haven (polyhaven.com) and ambientCG (ambientcg.com), CC0.
Writes public/world/tex/terrain_diff.jpg and terrain_nor.jpg: LAYER_SIZE wide, one layer per
LAYER_SIZE-tall band, in the order of LAYERS in src/world/splat.ts.
"""
import io
import json
import urllib.request
import zipfile
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "assets" / "terrain"
OUT = ROOT / "public" / "world" / "tex"
UA = {"User-Agent": "lophidonia-dev"}
LAYER_SIZE = 1024

# game layer -> ("ph", poly haven id) | ("acg", ambientCG id)
LAYERS = [
    ("grass", ("ph", "grass_ground")),
    ("dirt", ("ph", "forest_ground_04")),
    ("rock", ("ph", "aerial_rocks_02")),
    ("snow", ("ph", "snow_02")),
    ("beach", ("ph", "coast_sand_01")),
    ("dune", ("ph", "aerial_beach_01")),
    ("sandstone", ("ph", "rock_boulder_cracked")),
    ("cracked", ("ph", "dry_ground_01")),
    ("mud", ("ph", "brown_mud_leaves_01")),
    ("moss", ("ph", "forest_leaves_02")),
    ("ice", ("acg", "Ice002")),
    ("scree", ("ph", "rocks_ground_02")),
]


def get(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=300) as r:
        return r.read()


def fetch(name, src):
    d = SRC / name
    d.mkdir(parents=True, exist_ok=True)
    diff, nor = d / "diff.jpg", d / "nor.jpg"
    if diff.exists() and nor.exists():
        return diff, nor
    kind, ident = src
    if kind == "ph":
        files = json.loads(get(f"https://api.polyhaven.com/files/{ident}"))
        diff.write_bytes(get(files["Diffuse"]["2k"]["jpg"]["url"]))
        nor.write_bytes(get(files["nor_gl"]["2k"]["jpg"]["url"]))
    else:
        z = zipfile.ZipFile(io.BytesIO(get(f"https://ambientcg.com/get?file={ident}_2K-JPG.zip")))
        for n in z.namelist():
            if n.endswith("_Color.jpg"):
                diff.write_bytes(z.read(n))
            elif n.endswith("_NormalGL.jpg"):
                nor.write_bytes(z.read(n))
    print("GOT", name, ident)
    return diff, nor


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    strips = {k: Image.new("RGB", (LAYER_SIZE, LAYER_SIZE * len(LAYERS))) for k in ("diff", "nor")}
    for i, (name, src) in enumerate(LAYERS):
        diff, nor = fetch(name, src)
        for k, p in (("diff", diff), ("nor", nor)):
            im = Image.open(p).convert("RGB").resize((LAYER_SIZE, LAYER_SIZE), Image.LANCZOS)
            strips[k].paste(im, (0, i * LAYER_SIZE))
    strips["diff"].save(OUT / "terrain_diff.jpg", quality=90)
    strips["nor"].save(OUT / "terrain_nor.jpg", quality=95)
    print("packed", len(LAYERS), "layers")


if __name__ == "__main__":
    main()
