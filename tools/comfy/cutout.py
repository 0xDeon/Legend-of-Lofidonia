"""Cut a single character out of an image (rembg) and square-pad it.

py -3.12 tools/comfy/cutout.py IN.png OUT.png
Keeps only the largest connected shape, so stray text, logos and scenery fragments are dropped.
"""
import sys

import numpy as np
from PIL import Image
from rembg import new_session, remove

_session = None


def largest_component(alpha: np.ndarray) -> np.ndarray:
    h, w = alpha.shape
    labels = np.zeros((h, w), np.int32)
    cur, best, best_n = 0, 0, 0
    for y in range(0, h, 2):
        for x in range(0, w, 2):
            if alpha[y, x] and not labels[y, x]:
                cur += 1
                stack = [(y, x)]
                labels[y, x] = cur
                n = 0
                while stack:
                    yy, xx = stack.pop()
                    n += 1
                    for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                        ny, nx = yy + dy, xx + dx
                        if 0 <= ny < h and 0 <= nx < w and alpha[ny, nx] and not labels[ny, nx]:
                            labels[ny, nx] = cur
                            stack.append((ny, nx))
                if n > best_n:
                    best, best_n = cur, n
    return labels == best


def cutout(src: str, dst: str) -> None:
    global _session
    _session = _session or new_session("isnet-general-use")
    im = Image.open(src).convert("RGB")
    if max(im.size) < 1024:
        s = 1024 / max(im.size)
        im = im.resize((int(im.width * s), int(im.height * s)), Image.LANCZOS)
    a = np.array(remove(im, session=_session))
    keep = largest_component(a[..., 3] > 40)
    a[..., 3] = np.where(keep, a[..., 3], 0)
    out = Image.fromarray(a)
    out = out.crop(out.getbbox())
    side = int(max(out.size) * 1.1)
    sq = Image.new("RGBA", (side, side), (0, 0, 0, 0))
    sq.paste(out, ((side - out.width) // 2, (side - out.height) // 2))
    sq.save(dst)


if __name__ == "__main__":
    for i in range(1, len(sys.argv) - 1, 2):
        cutout(sys.argv[i], sys.argv[i + 1])
        print("CUT", sys.argv[i + 1], flush=True)
