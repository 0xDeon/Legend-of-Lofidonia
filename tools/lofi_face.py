"""Lofi face: one set of feature positions drives both the painted texture and the sculpted 3D face.

python tools/lofi_face.py OUT.png   -> OUT.png (RGBA, alpha = face outline) and OUT.json (features)
Coordinates are normalised to the face's bounding box: u 0..1 left to right (as seen), v 0..1 top to bottom.
"""
import json
import sys

from PIL import Image, ImageDraw

S = 1024
K = 4
W = S * K
BLUE = (88, 132, 200)
BLUE_D = (58, 98, 168)
GREY = (190, 194, 204)
INK = (16, 18, 26)
WHITE = (250, 250, 250)

F = {
    # eyes: big, side by side, bulging (they shape the top edge of the face)
    "eyes": [{"u": 0.30, "v": 0.33, "ru": 0.165, "rv": 0.135}, {"u": 0.70, "v": 0.32, "ru": 0.165, "rv": 0.135}],
    "nose": {"u": 0.5, "v": 0.53, "ru": 0.085, "rv": 0.065},
    # wide duck-bill lips: upper lip band and fuller lower lip
    "lips": {"u0": 0.08, "u1": 0.92, "top": 0.62, "mid": 0.715, "bot": 0.83},
    "chin": {"u": 0.5, "v": 0.86, "ru": 0.3, "rv": 0.14},
    # face outline (clockwise), humps over the eyes, flared mouth corners, tapered chin
    "outline": [
        [0.05, 0.40], [0.08, 0.22], [0.18, 0.12], [0.31, 0.10], [0.43, 0.15], [0.5, 0.20], [0.57, 0.14],
        [0.69, 0.09], [0.82, 0.11], [0.92, 0.21], [0.95, 0.40], [0.95, 0.55], [1.0, 0.66], [0.99, 0.75],
        [0.9, 0.86], [0.76, 0.94], [0.5, 0.98], [0.24, 0.94], [0.1, 0.86], [0.01, 0.75], [0.0, 0.66], [0.05, 0.55],
    ],
}


def P(u, v):
    return (u * W, v * W)


def smooth_closed(pts, n=12):
    """Catmull-Rom through closed control points -> dense polygon."""
    out = []
    m = len(pts)
    for i in range(m):
        p0, p1, p2, p3 = pts[(i - 1) % m], pts[i], pts[(i + 1) % m], pts[(i + 2) % m]
        for k in range(n):
            t = k / n
            t2, t3 = t * t, t * t * t
            out.append(tuple(0.5 * ((2 * p1[j]) + (-p0[j] + p2[j]) * t + (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * t2
                                    + (-p0[j] + 3 * p1[j] - 3 * p2[j] + p3[j]) * t3) for j in range(2)))
    return [P(u, v) for u, v in out]


def curve(pts, n=40):
    """Quadratic-ish open curve through points (Catmull-Rom, ends clamped)."""
    ext = [pts[0]] + pts + [pts[-1]]
    out = []
    for i in range(1, len(ext) - 2):
        p0, p1, p2, p3 = ext[i - 1], ext[i], ext[i + 1], ext[i + 2]
        for k in range(n + 1):
            t = k / n
            t2, t3 = t * t, t * t * t
            out.append(tuple(0.5 * ((2 * p1[j]) + (-p0[j] + p2[j]) * t + (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * t2
                                    + (-p0[j] + 3 * p1[j] - 3 * p2[j] + p3[j]) * t3) for j in range(2)))
    return [P(u, v) for u, v in out]


def stroke(d, pts, w):
    d.line(pts, fill=INK, width=int(w * K), joint="curve")
    for x, y in (pts[0], pts[-1]):
        r = w * K / 2
        d.ellipse((x - r, y - r, x + r, y + r), fill=INK)


def ell(c, ru, rv):
    x, y = P(c[0], c[1])
    return (x - ru * W, y - rv * W, x + ru * W, y + rv * W)


img = Image.new("RGB", (W, W), BLUE)
d = ImageDraw.Draw(img)
outline = smooth_closed(F["outline"])

# grey chin and muzzle under the lips
ch = F["chin"]
d.ellipse(ell((ch["u"], ch["v"]), ch["ru"], ch["rv"]), fill=GREY)
L = F["lips"]
d.ellipse(ell((0.5, 0.8), 0.34, 0.12), fill=GREY)

# eyes
for i, e in enumerate(F["eyes"]):
    c = (e["u"], e["v"])
    d.ellipse(ell(c, e["ru"], e["rv"]), fill=WHITE)
    # big pupils glancing slightly to the side, low in the eye
    pu = (e["u"] + 0.035, e["v"] + 0.035)
    d.ellipse(ell(pu, 0.062, 0.07), fill=INK)
    d.ellipse(ell((pu[0] + 0.022, pu[1] - 0.025), 0.016, 0.016), fill=WHITE)
    # heavy droopy upper lid: covers the top ~45% of the eye
    lid_v = e["v"] - e["rv"] * 0.12
    lid = curve([[e["u"] - e["ru"] * 1.05, lid_v + 0.01], [e["u"], lid_v - 0.01], [e["u"] + e["ru"] * 1.05, lid_v + 0.015]])
    top = [P(e["u"] + e["ru"] * 1.1, e["v"] - e["rv"] * 1.2), P(e["u"] - e["ru"] * 1.1, e["v"] - e["rv"] * 1.2)]
    d.polygon(lid + top, fill=BLUE)
    d.ellipse(ell(c, e["ru"], e["rv"]), outline=INK, width=int(7 * K))
    d.polygon(lid + top, fill=BLUE)
    d.arc(ell(c, e["ru"], e["rv"]), 200, 340, fill=INK, width=int(7 * K))
    stroke(d, lid, 11)
    # lower lid line and the Lofi brow folds
    stroke(d, curve([[e["u"] - e["ru"] * 0.7, e["v"] + e["rv"] * 1.12], [e["u"], e["v"] + e["rv"] * 1.32], [e["u"] + e["ru"] * 0.7, e["v"] + e["rv"] * 1.1]]), 6)
    for k, lift in enumerate((0.07, 0.115)):
        w = 0.85 - k * 0.2
        stroke(d, curve([[e["u"] - e["ru"] * w, e["v"] - e["rv"] - lift + 0.03], [e["u"], e["v"] - e["rv"] - lift],
                         [e["u"] + e["ru"] * w, e["v"] - e["rv"] - lift + 0.035]]), 7 - k * 1.5)

# nose: rounded snout with two nostrils
n = F["nose"]
d.ellipse(ell((n["u"], n["v"]), n["ru"], n["rv"]), fill=BLUE, outline=INK, width=int(7 * K))
for dx in (-0.033, 0.033):
    d.ellipse(ell((n["u"] + dx, n["v"] + 0.012), 0.017, 0.012), fill=INK)

# lips: wide upper band and full lower lip
up = curve([[L["u0"], L["mid"]], [0.3, L["top"] + 0.01], [0.5, L["top"] + 0.025], [0.7, L["top"]], [L["u1"], L["mid"] - 0.005]])
mid = curve([[L["u1"], L["mid"]], [0.5, L["mid"] + 0.015], [L["u0"], L["mid"]]])
low = curve([[L["u0"], L["mid"]], [0.3, L["bot"]], [0.5, L["bot"] + 0.01], [0.7, L["bot"]], [L["u1"], L["mid"]]])
d.polygon(low + list(reversed(mid)), fill=BLUE_D)
d.polygon(up + mid, fill=BLUE)
for c_ in (up, low):
    stroke(d, c_, 9)
stroke(d, mid, 10)

# face outline: thin ink edge, then the alpha mask cuts everything outside it
d.line(outline + [outline[0]], fill=INK, width=int(9 * K), joint="curve")
mask = Image.new("L", (W, W), 0)
ImageDraw.Draw(mask).polygon(outline, fill=255)
img = img.convert("RGBA")
img.putalpha(mask)
img = img.resize((S, S), Image.LANCZOS)
out = sys.argv[1] if len(sys.argv) > 1 else "lofi_face.png"
img.save(out)
json.dump(F, open(out.rsplit(".", 1)[0] + ".json", "w"), indent=1)
print("FACE", out)
