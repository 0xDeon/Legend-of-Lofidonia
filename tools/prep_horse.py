"""Game copy of the riding horse: the Sketchfab glTF untouched (re-exporting it breaks its clips),
textures shrunk to MAX_PX; JPEG for everything but the mane's colour map, which keeps its alpha.

python tools/prep_horse.py assets/horse/henry public/models/animals/stallion [MAX_PX]

Source: "Horse" by henrysteve973, CC-BY-4.0 (see docs/models.md).
"""
import json
import os
import shutil
import sys

from PIL import Image

src, out = sys.argv[1], sys.argv[2]
max_px = int(sys.argv[3]) if len(sys.argv) > 3 else 2048
os.makedirs(os.path.join(out, "textures"), exist_ok=True)
g = json.load(open(os.path.join(src, "scene.gltf")))
for img in g["images"]:
    uri = img["uri"]
    im = Image.open(os.path.join(src, uri))
    if max(im.size) > max_px:
        k = max_px / max(im.size)
        im = im.resize((round(im.width * k), round(im.height * k)), Image.LANCZOS)
    keep_alpha = "Hair_baseColor" in uri
    name = os.path.splitext(uri)[0] + (".png" if keep_alpha else ".jpg")
    if keep_alpha:
        im.save(os.path.join(out, name), optimize=True)
    else:
        im.convert("RGB").save(os.path.join(out, name), quality=90)
    img["uri"] = name
    img.pop("mimeType", None)
json.dump(g, open(os.path.join(out, "scene.gltf"), "w"), separators=(",", ":"))
shutil.copy(os.path.join(src, "scene.bin"), os.path.join(out, "scene.bin"))
shutil.copy(os.path.join(src, "license.txt"), os.path.join(out, "license.txt"))
print("horse ->", out)
