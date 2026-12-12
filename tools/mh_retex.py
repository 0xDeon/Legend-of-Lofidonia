"""Retexture unpacked MakeHuman tees: paint out the MakeHuman logo on the back and give each suit its own colour.

python tools/mh_retex.py CLOTHES_DIR   (the OUT_DIR/clothes of fetch_mh_assets.py; run after every unpack)
"""
import colorsys
import os
import sys

from PIL import Image

# hue shift (turns) and saturation / value scale for the tee of each suit; None keeps its colour
TEES = {
    "female_casualsuit01": None,
    "female_casualsuit02": (0.36, 0.8, 0.95),
    "female_sportsuit01": (0.42, 1.1, 0.7),
}
LOGO = (1460, 340, 1790, 650)
PATCH_DX = -330


def in_tee(x, y):
    return y < 880 or (x > 1480 and 1160 < y < 1720)


def main():
    root = sys.argv[1]
    for name, shift in TEES.items():
        path = os.path.join(root, name, f"{name}_diffuse.png")
        if not os.path.exists(path):
            continue
        im = Image.open(path)
        mode = im.mode
        rgb = im.convert("RGB")
        x0, y0, x1, y1 = LOGO
        rgb.paste(rgb.crop((x0 + PATCH_DX, y0, x1 + PATCH_DX, y1)), (x0, y0))
        if shift:
            dh, ks, kv = shift
            px = rgb.load()
            for y in range(rgb.height):
                for x in range(rgb.width):
                    if not in_tee(x, y):
                        continue
                    r, g, b = px[x, y]
                    h, s, v = colorsys.rgb_to_hsv(r / 255, g / 255, b / 255)
                    if s < 0.15:
                        continue
                    r, g, b = colorsys.hsv_to_rgb((h + dh) % 1, min(1, s * ks), min(1, v * kv))
                    px[x, y] = (int(r * 255), int(g * 255), int(b * 255))
        if mode == "RGBA":
            rgb.putalpha(im.getchannel("A"))
        rgb.save(path)
        print("retextured", name)


if __name__ == "__main__":
    main()
