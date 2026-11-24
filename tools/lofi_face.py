"""Draw the Lofi face texture (front projection of the head): python tools/lofi_face.py OUT.png

Canvas maps x -> head width, y -> head height (top at 0). Outside the face plate is fur white.
"""
import sys

from PIL import Image, ImageDraw

S = 1024
K = 4  # supersample
W = S * K
BLUE = (88, 132, 200)
BLUE_D = (62, 104, 176)
GREY = (196, 199, 207)
FUR = (245, 247, 252)
INK = (18, 20, 28)
WHITE = (250, 250, 250)


def p(*xy):
    return [v * K for v in xy]


def bez(pts, n=40):
    """Cubic bezier through 4 control points -> polyline."""
    (x0, y0), (x1, y1), (x2, y2), (x3, y3) = pts
    out = []
    for i in range(n + 1):
        t = i / n
        a, b, c, d = (1 - t) ** 3, 3 * (1 - t) ** 2 * t, 3 * (1 - t) * t ** 2, t ** 3
        out.append(((a * x0 + b * x1 + c * x2 + d * x3) * K, (a * y0 + b * y1 + c * y2 + d * y3) * K))
    return out


def line(d, pts, w):
    d.line(pts, fill=INK, width=w * K, joint="curve")
    for x, y in (pts[0], pts[-1]):
        r = w * K / 2
        d.ellipse((x - r, y - r, x + r, y + r), fill=INK)


img = Image.new("RGB", (W, W), FUR)
d = ImageDraw.Draw(img)

# face plate: wide brow, rounded cheeks, chin
plate = (bez([(150, 300), (150, 130), (874, 130), (874, 300)])
         + bez([(874, 300), (930, 560), (860, 860), (700, 900)])
         + bez([(700, 900), (560, 930), (460, 930), (324, 900)])
         + bez([(324, 900), (164, 860), (94, 560), (150, 300)]))
d.polygon(plate, fill=BLUE)
# grey muzzle around mouth and chin
muzzle = (bez([(250, 640), (300, 560), (724, 560), (774, 640)])
          + bez([(774, 640), (820, 800), (720, 900), (512, 910)])
          + bez([(512, 910), (304, 900), (204, 800), (250, 640)]))
d.polygon(muzzle, fill=GREY)
mask = Image.new("L", (W, W), 0)
ImageDraw.Draw(mask).polygon(plate, fill=255)

# eyes: big whites, pupils glancing right, heavy blue upper lids
for cx, cy in ((362, 410), (652, 400)):
    rx, ry = 128, 92
    d.ellipse(p(cx - rx, cy - ry, cx + rx, cy + ry), fill=WHITE, outline=INK, width=10 * K)
    d.ellipse(p(cx + 18, cy - 8, cx + 98, cy + 66), fill=INK)
    d.ellipse(p(cx + 40, cy + 4, cx + 58, cy + 22), fill=WHITE)
    lidline = bez([(cx - rx - 4, cy + 6), (cx - rx + 30, cy - 28), (cx + rx - 30, cy - 30), (cx + rx + 4, cy + 4)])
    d.polygon(lidline + [((cx + rx + 8) * K, (cy - ry - 12) * K), ((cx - rx - 8) * K, (cy - ry - 12) * K)], fill=BLUE)
    d.arc(p(cx - rx, cy - ry, cx + rx, cy + ry), 180, 360, fill=INK, width=10 * K)
    line(d, lidline, 13)
    # lower lid and the fold lines above
    line(d, bez([(cx - rx + 30, cy + ry - 6), (cx - 40, cy + ry + 22), (cx + 40, cy + ry + 22), (cx + rx - 30, cy + ry - 10)]), 8)
    line(d, bez([(cx - rx + 10, cy - ry - 20), (cx - 40, cy - ry - 60), (cx + 40, cy - ry - 62), (cx + rx - 10, cy - ry - 24)]), 8)
    line(d, bez([(cx - rx + 40, cy - ry - 52), (cx - 20, cy - ry - 80), (cx + 30, cy - ry - 82), (cx + rx - 40, cy - ry - 56)]), 6)

# nose: rounded snout with two nostrils
nose = bez([(440, 540), (430, 470), (594, 470), (584, 540)]) + bez([(584, 540), (600, 600), (424, 600), (440, 540)])
d.polygon(nose, fill=BLUE)
d.line(nose + [nose[0]], fill=INK, width=9 * K, joint="curve")
for nx in (482, 542):
    d.ellipse(p(nx - 15, 538, nx + 15, 560), fill=INK)

# lips: wide, flat, with a fuller lower lip (the Lofi pout)
upper = bez([(250, 690), (330, 630), (694, 630), (774, 690)]) + bez([(774, 690), (700, 712), (324, 712), (250, 690)])
lower = bez([(262, 700), (330, 712), (694, 712), (762, 700)]) + bez([(762, 700), (760, 800), (264, 800), (262, 700)])
d.polygon(lower, fill=BLUE_D)
d.polygon(upper, fill=BLUE)
d.line(lower + [lower[0]], fill=INK, width=10 * K, joint="curve")
d.line(upper + [upper[0]], fill=INK, width=10 * K, joint="curve")
line(d, bez([(256, 694), (380, 716), (644, 716), (768, 694)]), 11)
line(d, bez([(420, 772), (470, 786), (556, 786), (604, 772)]), 5)

img = img.convert("RGBA")
img.putalpha(mask)
img = img.resize((S, S), Image.LANCZOS)
img.save(sys.argv[1] if len(sys.argv) > 1 else "lofi_face.png")
print("FACE", sys.argv[1] if len(sys.argv) > 1 else "lofi_face.png")
