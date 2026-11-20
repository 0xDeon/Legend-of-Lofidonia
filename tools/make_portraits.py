"""Head-and-shoulders portraits from hero cutouts: python tools/make_portraits.py"""
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "assets" / "heroes"
OUT = ROOT / "public" / "portraits"


def portrait(src: Path, dst: Path, size: int = 256) -> None:
    im = Image.open(src).convert("RGBA")
    im = im.crop(im.getbbox())
    w, h = im.size
    side = min(w, int(h * 0.5))
    left = (w - side) // 2
    im = im.crop((left, 0, left + side, side))
    im = im.resize((size, size), Image.LANCZOS)
    im.save(dst, optimize=True)


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    for p in sorted(SRC.glob("*.png")):
        portrait(p, OUT / p.name)
        print("PORTRAIT", p.stem)
