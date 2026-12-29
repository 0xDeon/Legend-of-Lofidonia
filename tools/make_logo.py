"""Draw the Lophidonia wordmark as SVG: letters in Lofi's blue skin and white fur, with the broken
blade Dawnsplitter as the first I. Usage: python tools/make_logo.py public/brand/logo.svg"""
import random
import sys

G = {
    'L': (116, [[(0, 0), (46, 0), (46, 154), (116, 154), (104, 200), (0, 200)]]),
    'O': (142, [[(32, 0), (110, 0), (142, 32), (142, 168), (110, 200), (32, 200), (0, 168), (0, 32)],
                [(56, 44), (86, 44), (96, 54), (96, 146), (86, 156), (56, 156), (46, 146), (46, 54)]]),
    'P': (134, [[(0, 0), (104, 0), (134, 30), (134, 104), (104, 134), (46, 134), (46, 200), (0, 200)],
                [(46, 44), (80, 44), (88, 52), (88, 84), (80, 92), (46, 92)]]),
    'H': (142, [[(0, 0), (46, 0), (46, 78), (96, 78), (96, 0), (142, 0), (142, 200), (96, 200), (96, 122), (46, 122), (46, 200), (0, 200)]]),
    'D': (142, [[(0, 0), (102, 0), (142, 40), (142, 160), (102, 200), (0, 200)],
                [(46, 44), (82, 44), (96, 58), (96, 142), (82, 156), (46, 156)]]),
    'N': (146, [[(0, 0), (46, 0), (100, 92), (100, 0), (146, 0), (146, 200), (100, 200), (46, 108), (46, 200), (0, 200)]]),
    'I': (46, [[(0, 0), (46, 0), (46, 200), (0, 200)]]),
    'A': (158, [[(52, 0), (106, 0), (158, 200), (110, 200), (102, 166), (56, 166), (48, 200), (0, 200)],
                [(65, 126), (93, 126), (79, 62)]]),
}
GAP, BLADE = 20, 92
random.seed(7)

x, letters, blade_x = 0, [], 0
for i, ch in enumerate('LOPHIDONIA'):
    if i == 4:
        blade_x = x + BLADE / 2
        x += BLADE + GAP
        continue
    w, polys = G[ch]
    letters.append((x, w, polys))
    x += w + GAP
total = x - GAP


def warp(px, py):
    """Letters grow toward both ends."""
    t = (px - blade_x) / (total / 2)
    return px, 100 + (py - 100) * (1 + 0.24 * t * t)


def path(points):
    return 'M' + 'L'.join(f'{a:.1f} {b:.1f}' for a, b in points) + 'Z'


def spikes(x0, x1, base, lo, hi, step):
    """A zigzag of fur from x0 to x1."""
    out, px = [], x0
    while px < x1 - 1:
        nx = min(x1, px + random.uniform(step * 0.7, step * 1.3))
        out += [(px, base), ((px + nx) / 2 + random.uniform(-3, 3), base + random.uniform(lo, hi))]
        px = nx
    return out + [(x1, base)]


body, tufts, fur = [], [], []
clips = []
for n, (ox, w, polys) in enumerate(letters):
    d = ''.join(path([warp(ox + a, b) for a, b in p]) for p in polys)
    # tufts standing on the flat top edges
    tuft = ''
    top = [p for p in polys[0]]
    for (ax, ay), (bx, by) in zip(top, top[1:]):
        if ay == by == 0:
            tuft += path([warp(ox + a, b) for a, b in spikes(ax, bx, 3, -20, -9, 15)])
    body.append(d)
    tufts.append(tuft)
    clips.append(f'<clipPath id="c{n}"><path d="{d}" clip-rule="evenodd"/></clipPath>')
    fringe = [(-5, -30)] + spikes(-5, w + 5, 50, 12, 34, 17) + [(w + 5, -30)]
    under = [(a, b + 9) for a, b in fringe]
    fur.append(f'<g clip-path="url(#c{n})"><path d="{path([warp(ox + a, b) for a, b in under])}" fill="#2f56a8"/>'
               f'<path d="{path([warp(ox + a, b) for a, b in fringe])}" fill="#fff"/>'
               f'<path d="{path([warp(ox + a, b) for a, b in [(-5, 172), (w + 5, 160), (w + 5, 260), (-5, 260)]])}" fill="#3a66bd"/></g>'
               f'<path d="{tuft}" fill="#fff"/>')

bx = blade_x
# Dawnsplitter: hilt, then three shards with clean breaks between them


def P(pts):
    return path([(bx + a, b) for a, b in pts])


guard = P([(-54, -62), (-40, -44), (40, -44), (54, -62), (46, -22), (16, -12), (-16, -12), (-46, -22)])
grip = P([(-9, -96), (9, -96), (9, -42), (-9, -42)])
pommel = P([(0, -134), (18, -114), (0, -94), (-18, -114)])
shards = [
    [(-25, -12), (25, -12), (25, 62), (-25, 88)],
    [(-25, 102), (25, 76), (25, 168), (-25, 150)],
    [(-25, 164), (25, 182), (25, 250), (0, 304), (-25, 250)],
]
sword = [grip, guard, pommel] + [P(s) for s in shards]
light = [
    [(-25, -12), (0, -12), (0, 75), (-25, 88)],
    [(-25, 102), (0, 89), (0, 159), (-25, 150)],
    [(-25, 164), (0, 173), (0, 304), (-25, 250)],
]
silhouette = ''.join(body) + ''.join(tufts) + ''.join(sword)
pad = 46
vb = f'{-pad} {-134 - pad} {total + 2 * pad} {304 + 134 + 2 * pad}'
svg = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="{vb}" role="img" aria-label="Lophidonia">
<defs>{''.join(clips)}</defs>
<g fill="#0b1233" stroke="#0b1233" stroke-width="34" stroke-linejoin="round"><path transform="translate(0 12)" d="{silhouette}"/><path d="{silhouette}"/></g>
<path d="{''.join(body)}" fill="#4f7fd6" fill-rule="evenodd"/>
{''.join(fur)}
<path d="{grip}" fill="#7a4a22"/><path d="{guard}{pommel}" fill="#f2cf3a"/>
<path d="{P([(-46, -22), (46, -22), (16, -12), (-16, -12)])}{P([(0, -134), (18, -114), (0, -94)])}" fill="#c9971c"/>
<path d="{''.join(P(s) for s in shards)}" fill="#e0a81f"/>
<path d="{''.join(P(s) for s in light)}" fill="#fff3b0"/>
</svg>'''
open(sys.argv[1], 'w', encoding='utf8', newline='\n').write(svg)
