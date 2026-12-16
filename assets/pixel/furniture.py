"""Furniture, each rendered facing the four quarter turns.

Rotation 0 faces +j (down-left), 1 faces +i (down-right), 2 faces -j, 3 faces -i. These match the decor
rotations in the game (a quarter turn about the vertical axis, x -> i and z -> j).

Every kind is authored in its own units, then fitted to a footprint in metres, so a sprite covers the same
floor as the catalog item the game checks placement against.
"""

from functools import cmp_to_key

from PIL import Image, ImageDraw

from common import TILE_M, box, hexc, outline, project, shade

# Footprints in metres, as in packages/protocol/src/catalog.ts. The desk and the chair are not catalog items.
FOOTPRINT_M = {
    'sofa': (2.05, 0.9),
    'table': (1.0, 1.0),
    'lamp': (0.45, 0.45),
    'arcade': (0.75, 0.8),
    'desk': (1.28, 0.64),
    'shelf': (1.2, 0.4),
    'cooler': (0.45, 0.45),
    'ficus': (0.6, 0.6),
    'plant': (0.5, 0.5),
    'chair': (0.56, 0.56),
}
ORDER = ['sofa', 'table', 'lamp', 'arcade', 'desk', 'shelf', 'cooler', 'ficus', 'plant', 'chair']

# Which face a decal is on, seen after a quarter turn (only +i and +j faces are visible).
VISIBLE = {
    0: {'r': '+i', 'f': '+j', 'l': '-i', 'b': '-j'},
    1: {'f': '+i', 'r': '-j', 'b': '-i', 'l': '+j'},
    2: {'f': '-j', 'r': '-i', 'b': '+j', 'l': '+i'},
    3: {'f': '-i', 'r': '+j', 'b': '+i', 'l': '-j'},
}


def turn(rot, w, d, u, v):
    return [(u, v), (v, w - u), (w - u, d - v), (d - v, u)][rot]


def part(u, v, w, d, h, col, z=0, top=None, decals=()):
    return dict(u=u, v=v, w=w, d=d, h=h, z=z, col=col, top=top, decals=list(decals))


# Decal: (side, a0, a1, z0, z1, colour). Dot: ('dot', side, a, z, colour, size). Sides: f(ront) b(ack) r(ight) l(eft).
DEFS = {}
DEFS['sofa'] = dict(w=3.2, d=1.3, parts=[
    part(0.3, 0, 2.6, 0.45, 30, '#3d6fd6', decals=[('b', 0.4, 2.8, 6, 24, '#3360c0')]),
    part(0.3, 0.45, 2.6, 0.85, 12, '#4a7fe8', decals=[('f', 1.15, 1.17, 2, 11, '#3360c0'), ('f', 2.05, 2.07, 2, 11, '#3360c0')]),
    part(0, 0, 0.3, 1.3, 20, '#3d6fd6'),
    part(2.9, 0, 0.3, 1.3, 20, '#3d6fd6'),
])
DEFS['table'] = dict(w=1.6, d=0.9, parts=[
    part(0, 0, 1.6, 0.9, 10, '#8a5a34', top='#b07a4c'),
    part(0.4, 0.3, 0.18, 0.18, 5, '#ffffff', z=10),
    part(0.95, 0.25, 0.45, 0.35, 1, '#e2733a', z=10),
])
DEFS['desk'] = dict(w=2.0, d=0.9, parts=[
    part(0, 0, 2, 0.9, 26, '#e9e2d0', top='#f7f2e4', decals=[('f', 0.1, 1.9, 18, 20, '#d6ccb4')]),
    part(0.55, 0.18, 0.9, 0.14, 20, '#3a3d4a', z=29, decals=[('b', 0.62, 1.38, 32, 46, '#1b2a5a')]),
    part(0.9, 0.2, 0.2, 0.1, 3, '#3a3d4a', z=26),
    part(0.6, 0.45, 0.7, 0.2, 1, '#f4f4f4', z=26),
    part(1.6, 0.5, 0.15, 0.15, 5, '#e24a4a', z=26),
])
SHELF_BOOKS = ['#e2733a', '#3d7dd8', '#4fb35a', '#f2c94c', '#9b5de5', '#e24a4a', '#2a9d8f']
DEFS['shelf'] = dict(w=1.8, d=0.55, parts=[
    part(0, 0, 1.8, 0.55, 64, '#8a5a34', decals=[
        ('f', 0.08 + k * 0.24, 0.24 + k * 0.24, 10 + s * 18, 23 + s * 18 - (k % 3), SHELF_BOOKS[(k + s) % 7])
        for s in range(3) for k in range(7)
    ] + [('b', 0.1, 1.7, 6, 58, '#6b4426')]),
])
DEFS['cooler'] = dict(w=0.55, d=0.55, parts=[
    part(0, 0, 0.55, 0.55, 34, '#e9ecf2', decals=[('dot', 'f', 0.2, 22, '#3d7dd8', 3), ('dot', 'f', 0.36, 22, '#e24a4a', 2)]),
    part(0.1, 0.1, 0.35, 0.35, 22, '#8fd0f0', z=34),
])
DEFS['arcade'] = dict(w=0.75, d=0.8, parts=[
    part(0, 0, 0.75, 0.6, 62, '#5b3fa8', top='#7a5cc8', decals=[
        ('f', 0.04, 0.71, 52, 60, '#ffd23f'), ('f', 0.06, 0.69, 29, 49, '#111118'), ('f', 0.12, 0.63, 31, 47, '#1b2a5a'),
        ('dot', 'f', 0.2, 42, '#ff6bd6', 2), ('dot', 'f', 0.32, 42, '#ff6bd6', 2), ('dot', 'f', 0.45, 38, '#5ee06a', 2),
        ('dot', 'f', 0.25, 35, '#ffd23f', 2), ('dot', 'f', 0.55, 44, '#8fd3ff', 2),
        ('f', 0.28, 0.47, 6, 15, '#2a2224'), ('r', 0.08, 0.5, 18, 50, '#ff6bd6'), ('l', 0.08, 0.5, 18, 50, '#ff6bd6'),
        ('b', 0.15, 0.6, 10, 50, '#4a3290'), ('b', 0.2, 0.55, 40, 44, '#2a2224'), ('b', 0.2, 0.55, 32, 36, '#2a2224'),
    ]),
    part(0, 0.6, 0.75, 0.2, 5, '#2a2d3a', z=22, decals=[
        ('dot', 'f', 0.25, 26, '#e2382b', 2), ('dot', 'f', 0.45, 26, '#ffd23f', 2), ('dot', 'f', 0.58, 26, '#5fb4e0', 2),
    ]),
])
DEFS['chair'] = dict(w=0.7, d=0.7, parts=[
    part(0.3, 0.3, 0.1, 0.1, 12, '#2a2d3a'),
    part(0.04, 0.27, 0.62, 0.16, 2, '#2a2d3a'),
    part(0.07, 0.1, 0.56, 0.55, 4, '#e2733a', z=12),
    part(0.07, 0.02, 0.56, 0.1, 26, '#e2733a', z=14),
])
# Drawn as sprites, not boxes: a lamp, and two plants.
SPECIAL = {'lamp': (0.35, 0.35), 'ficus': (0.6, 0.6), 'plant': (0.5, 0.5)}


def special(kind, dr, P, ci, cj):
    x, y = P(ci, cj)
    if kind == 'lamp':
        dr.rectangle([x - 6, y - 3, x + 6, y + 1], fill=hexc('#2a2d3a'))
        dr.line([(x, y), (x, y - 52)], fill=hexc('#2a2d3a'), width=2)
        dr.polygon([(x - 8, y - 52), (x + 8, y - 52), (x + 5, y - 66), (x - 5, y - 66)], fill=hexc('#ffe9a8'))
    elif kind == 'ficus':
        box(dr, ci - 0.3, cj - 0.3, 0.6, 0.6, 20, '#e8e1d0', P=P)
        x, y = P(ci, cj, 20)
        dr.line([(x, y), (x, y - 40)], fill=hexc('#5a3d22'), width=2)
        for k, (dx, dy) in enumerate([(-10, -44), (10, -38), (-12, -28), (11, -22), (0, -54), (-6, -14)]):
            dr.ellipse([x + dx - 8, y + dy - 5, x + dx + 8, y + dy + 5], fill=hexc(['#2e7d3b', '#3c9a49', '#4fb35a'][k % 3]))
    elif kind == 'plant':
        box(dr, ci - 0.25, cj - 0.25, 0.5, 0.5, 15, '#3d7dd8', P=P)
        x, y = P(ci, cj, 15)
        for dx, dy, r, c in [(0, -12, 9, '#2e7d3b'), (-8, -7, 6, '#3c9a49'), (8, -8, 6, '#2e7d3b'), (-3, -21, 6, '#4fb35a'), (5, -18, 5, '#3c9a49'), (0, -28, 4, '#5fc46a')]:
            dr.ellipse([x + dx - r, y + dy - r, x + dx + r, y + dy + r], fill=hexc(c))


def fitted(kind):
    """The kind's footprint in tiles and, for box kinds, its parts stretched to cover it."""
    metres_w, metres_d = FOOTPRINT_M[kind]
    w, d = round(metres_w / TILE_M, 3), round(metres_d / TILE_M, 3)
    if kind in SPECIAL:
        return w, d, []
    src = DEFS[kind]
    su, sv = w / src['w'], d / src['d']
    parts = []
    for p in src['parts']:
        decals = []
        for dc in p['decals']:
            if dc[0] == 'dot':
                _, side, a, z, col, size = dc
                decals.append(('dot', side, a * (su if side in 'fb' else sv), z, col, size))
            else:
                side, a0, a1, z0, z1, col = dc
                s = su if side in 'fb' else sv
                decals.append((side, a0 * s, a1 * s, z0, z1, col))
        parts.append(dict(p, u=p['u'] * su, v=p['v'] * sv, w=p['w'] * su, d=p['d'] * sv, decals=decals))
    return w, d, parts


def face_point(p, side, a):
    if side == 'f':
        return (a, p['v'] + p['d'])
    if side == 'b':
        return (a, p['v'])
    if side == 'r':
        return (p['u'] + p['w'], a)
    return (p['u'], a)


def render(kind, rot):
    """One rotation: (cropped image, anchor x, anchor y, footprint i, footprint j). The anchor is the footprint's centre."""
    w, d, parts = fitted(kind)
    size, ox, oy = 300, 150, 170
    P = lambda i, j, z=0: project(i, j, z, ox, oy)  # noqa: E731
    layer = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    dr = ImageDraw.Draw(layer)
    fw, fd = (w, d) if rot % 2 == 0 else (d, w)
    if kind in SPECIAL:
        special(kind, dr, P, fw / 2, fd / 2)
    else:
        placed = []
        for p in parts:
            c = [turn(rot, w, d, p['u'], p['v']), turn(rot, w, d, p['u'] + p['w'], p['v'] + p['d'])]
            i0, i1 = sorted([c[0][0], c[1][0]])
            j0, j1 = sorted([c[0][1], c[1][1]])
            placed.append((i0, j0, i1, j1, p))

        def behind(a, b):
            eps = 1e-6
            if a[2] <= b[0] + eps or a[3] <= b[1] + eps:
                return -1
            if b[2] <= a[0] + eps or b[3] <= a[1] + eps:
                return 1
            return -1 if a[4]['z'] < b[4]['z'] else 1

        for i0, j0, i1, j1, p in sorted(placed, key=cmp_to_key(behind)):
            box(dr, i0, j0, i1 - i0, j1 - j0, p['h'], p['col'], z=p['z'], top=p['top'], P=P)
            for dc in p['decals']:
                if dc[0] == 'dot':
                    _, side, a, z, col, s = dc
                    if VISIBLE[rot][side] not in ('+i', '+j'):
                        continue
                    i, j = turn(rot, w, d, *face_point(p, side, a))
                    x, y = P(i, j, z)
                    dr.rectangle([x, y, x + s - 1, y + s - 1], fill=hexc(col))
                    continue
                side, a0, a1, z0, z1, col = dc
                if VISIBLE[rot][side] not in ('+i', '+j'):
                    continue
                pts = []
                for a, z in [(a0, z0), (a1, z0), (a1, z1), (a0, z1)]:
                    i, j = turn(rot, w, d, *face_point(p, side, a))
                    pts.append(P(i, j, z))
                dr.polygon(pts, fill=hexc(col))
    layer = outline(layer)
    bb = layer.getbbox()
    ax, ay = P(fw / 2, fd / 2)
    return layer.crop(bb), ax - bb[0], ay - bb[1], fw, fd


def desk_led():
    """Where the desk's status light sits, relative to the footprint centre of the unturned desk."""
    w, d, _ = fitted('desk')
    P = lambda i, j, z=0: project(i, j, z)  # noqa: E731
    lx, ly = P(w / 2, 0.32 * d / DEFS['desk']['d'], 38)
    cx, cy = P(w / 2, d / 2)
    return [lx - cx, ly - cy]


def build():
    """Every kind in four rotations, packed into one atlas. Returns (atlas image, metadata)."""
    width = 640
    placed, meta = [], {}
    x = y = row_h = 0
    for kind in ORDER:
        meta[kind] = {'rot': []}
        for rot in range(4):
            cell, ax, ay, fw, fd = render(kind, rot)
            if x + cell.width > width:
                x, y, row_h = 0, y + row_h + 2, 0
            placed.append((cell, x, y))
            meta[kind]['rot'].append([x, y, cell.width, cell.height, ax, ay, round(fw, 3), round(fd, 3)])
            x += cell.width + 2
            row_h = max(row_h, cell.height)
    atlas = Image.new('RGBA', (width, y + row_h), (0, 0, 0, 0))
    for cell, cx, cy in placed:
        atlas.alpha_composite(cell, (cx, cy))
    meta['desk']['led'] = desk_led()
    return atlas, meta
