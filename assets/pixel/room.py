"""The room shell as pieces the game tiles to any floor size: floor tiles, wall segments (a finish each), windows (a view each) and the slab's edge.

Right-wall pieces run along i (the wall at j = 0); left-wall pieces are their mirror image (the wall at i = 0).
"""

import random

from PIL import Image, ImageDraw

from common import HALF_H, HALF_W, OUTLINE, hexc, shade

WALL_H = 118
CAP_H = 6
SLAB_H = 8
WINDOW_TILES = 2.4
WOOD = ['#c99a62', '#c29359', '#cfa26a', '#bf8f57', '#c69760']
FLOOR_VARIANTS = 4

LEFT, RIGHT = 'left', 'right'
# The wall finishes of packages/protocol/src/catalog.ts. Paint is the default look; the game tints every finish with the floor's wall colour.
FINISHES = ['paint', 'brick', 'wood', 'concrete', 'glass']
VIEWS = ['city', 'park', 'sea']
WALL = {LEFT: '#9fc3c9', RIGHT: '#b5d6da'}
WAINSCOT = {LEFT: '#7fa9b0', RIGHT: '#93bcc2'}
RAIL = {LEFT: '#f2efe6', RIGHT: '#f7f4ec'}
BASE = {LEFT: '#5c4a3c', RIGHT: '#6b5847'}
SLAB = {LEFT: '#6e4a2c', RIGHT: '#553820'}
CAP = '#f4f1ea'


def floor_tile(variant):
    """A 64x32 diamond of planks that run along i."""
    rnd = random.Random(7 + variant)
    im = Image.new('RGBA', (HALF_W * 2, HALF_H * 2), (0, 0, 0, 0))
    dr = ImageDraw.Draw(im)
    P = lambda i, j: (round(HALF_W + (i - j) * HALF_W), round((i + j) * HALF_H))  # noqa: E731
    for row in range(4):
        j0, j1 = row / 4, (row + 1) / 4
        joint = 0.2 + rnd.random() * 0.6
        for a, b in [(0, joint), (joint, 1)]:
            c = hexc(rnd.choice(WOOD))
            q = [P(a, j0), P(b, j0), P(b, j1), P(a, j1)]
            dr.polygon(q, fill=c)
            dr.line([q[3], q[2]], fill=shade(c, 0.84))
            dr.line([q[0], q[1]], fill=shade(c, 1.07))
            dr.line([q[1], q[2]], fill=shade(c, 0.8))
    return im


def wall_piece(side, end=False, finish='paint'):
    """One tile of wall along i, WALL_H tall plus its cap. Placed with its top-left at P(i, 0, WALL_H + CAP_H)."""
    h = WALL_H + CAP_H
    im = Image.new('RGBA', (HALF_W, h + HALF_H), (0, 0, 0, 0))
    dr = ImageDraw.Draw(im)
    rnd = random.Random(31)

    def band(z0, z1, col, line=False):
        # Points on the wall at height z: x = u, y = u / 2 + (WALL_H + CAP_H - z).
        q = [(0, h - z0), (HALF_W, HALF_H + h - z0), (HALF_W, HALF_H + h - z1), (0, h - z1)]
        dr.polygon(q, fill=hexc(col))
        return q

    def course(z, col):
        dr.line([(0, h - z), (HALF_W, HALF_H + h - z)], fill=col)

    def joint(u, z0, z1, col):
        dr.line([(u, h - z0 + u // 2), (u, h - z1 + u // 2)], fill=col)

    base = hexc(WALL[side])
    if finish == 'paint':
        band(0, WALL_H, WALL[side])
        for u in (0, 16):
            joint(u, 8, WALL_H, shade(base, 0.96))
        band(8, 40, WAINSCOT[side])
        band(40, 44, RAIL[side])
    elif finish == 'glass':
        # Floor to ceiling glass: dusk sky over a skyline, with a mullion every tile.
        for z0 in range(0, WALL_H, 6):
            t = z0 / WALL_H
            dr.polygon([(0, h - z0), (HALF_W, HALF_H + h - z0), (HALF_W, HALF_H + h - z0 - 6), (0, h - z0 - 6)], fill=(round(56 + 70 * t), round(70 + 80 * t), round(120 + 70 * t), 255))
        for k in range(6):
            u = 2 + k * 5
            top = 8 + rnd.randint(14, 40)
            dr.polygon([(u, h - 8 + u // 2), (u + 4, h - 8 + u // 2 + 2), (u + 4, h - top + u // 2 + 2), (u, h - top + u // 2)], fill=hexc('#2a3470'))
        joint(0, 8, WALL_H, hexc('#dfe9ef'))
        joint(HALF_W - 1, 8, WALL_H, hexc('#dfe9ef'))
        course(WALL_H - 1, hexc('#dfe9ef'))
    else:
        band(0, WALL_H, WALL[side])
        if finish == 'brick':
            for n, z in enumerate(range(8, WALL_H, 6)):
                course(z, shade(base, 0.8))
                for u in range(8 * (n % 2) + 8, HALF_W, 16):
                    joint(u, z, z + 6, shade(base, 0.8))
        elif finish == 'wood':
            for u in range(0, HALF_W, 8):
                joint(u, 8, WALL_H, shade(base, 0.8))
                joint(u + 1, 8, WALL_H, shade(base, 1.08))
        else:
            for _ in range(70):
                u, z = rnd.randint(0, HALF_W - 1), rnd.randint(8, WALL_H - 1)
                dr.point((u, h - z + u // 2), fill=shade(base, rnd.choice([0.88, 1.08])))
            course(70, shade(base, 0.85))
    band(0, 8, BASE[side])
    top = band(WALL_H, h, CAP)
    dr.line([top[3], top[2]], fill=OUTLINE)
    dr.line([top[0], top[1]], fill=OUTLINE)
    dr.line([(0, h), (HALF_W, HALF_H + h)], fill=OUTLINE)
    if end:
        dr.line([(HALF_W - 1, HALF_H + h), (HALF_W - 1, HALF_H)], fill=OUTLINE)
    return im if side == RIGHT else im.transpose(Image.FLIP_LEFT_RIGHT)


def corner_piece():
    """The vertical line where the two walls meet."""
    im = Image.new('RGBA', (2, WALL_H + CAP_H), (0, 0, 0, 0))
    ImageDraw.Draw(im).line([(0, 0), (0, WALL_H + CAP_H)], fill=OUTLINE)
    return im


def slab_piece(side):
    """The floor's edge below one tile: the left face runs down-right, the right face is its mirror."""
    im = Image.new('RGBA', (HALF_W, HALF_H + SLAB_H + 1), (0, 0, 0, 0))
    dr = ImageDraw.Draw(im)
    dr.polygon([(0, 0), (HALF_W, HALF_H), (HALF_W, HALF_H + SLAB_H), (0, SLAB_H)], fill=hexc(SLAB[side]))
    dr.line([(0, 0), (HALF_W, HALF_H)], fill=OUTLINE)
    dr.line([(0, SLAB_H), (HALF_W, HALF_H + SLAB_H)], fill=OUTLINE)
    dr.line([(0, 0), (0, SLAB_H)], fill=OUTLINE)
    dr.line([(HALF_W - 1, HALF_H), (HALF_W - 1, HALF_H + SLAB_H)], fill=OUTLINE)
    if side == RIGHT:
        im = im.transpose(Image.FLIP_LEFT_RIGHT)
    return im


WINDOW_TOP = 108


def window_piece(view='city'):
    """A window on the right wall (a night city, a park by day or the sea): placed with its top-left at P(i, 0, WINDOW_TOP)."""
    w = round(WINDOW_TILES * HALF_W)
    h = WINDOW_TOP - 44 + w // 2 + 1
    im = Image.new('RGBA', (w, h), (0, 0, 0, 0))
    dr = ImageDraw.Draw(im)
    rnd = random.Random(11)

    def Q(u, z):
        return (round(u), round(u / 2 + WINDOW_TOP - z))

    def quad(u0, u1, z0, z1, col, line=False):
        q = [Q(u0, z0), Q(u1, z0), Q(u1, z1), Q(u0, z1)]
        dr.polygon(q, fill=hexc(col), outline=OUTLINE if line else None)

    quad(0, w - 1, 48, 106, '#f4f1ea', line=True)
    if view == 'city':
        quad(4, w - 5, 52, 102, '#1e2550')
        for k in range(7):
            u = 6 + k * (w - 16) / 7
            height = rnd.randint(14, 34)
            quad(u, u + (w - 16) / 7 - 2, 52, 52 + height, '#2f3a78')
            for n in range(3):
                if rnd.random() < 0.6:
                    x, y = Q(u + 3 + 4 * (n % 2), 56 + n * 7 + rnd.randint(0, 3))
                    dr.point([(x, y), (x + 1, y)], fill=hexc('#ffd86b'))
        x, y = Q(w - 14, 94)
        dr.rectangle([x, y, x + 2, y + 2], fill=hexc('#fff6c8'))
    else:
        quad(4, w - 5, 52, 102, '#7fb8ec')
        quad(4, w - 5, 52, 66, '#cfe6fb')
        x, y = Q(w - 16, 92)
        dr.ellipse([x - 3, y - 3, x + 3, y + 3], fill=hexc('#fff6c8'))
        if view == 'park':
            for k in range(7):
                u = 6 + k * (w - 16) / 7
                quad(u, u + (w - 16) / 7 - 2, 52, 52 + rnd.randint(10, 22), ['#2e7d3b', '#3c9a49', '#4fb35a'][k % 3])
            quad(4, w - 5, 52, 58, '#5fc46a')
        else:
            quad(4, w - 5, 52, 74, '#2f7fd0')
            for k in range(5):
                u = 8 + k * (w - 20) / 5
                quad(u, u + 6, 60 + 3 * (k % 3), 61 + 3 * (k % 3), '#cfe6fb')
    dr.line([Q(w / 2, 52), Q(w / 2, 102)], fill=hexc('#f4f1ea'))
    dr.line([Q(4, 77), Q(w - 5, 77)], fill=hexc('#f4f1ea'))
    quad(-2, w + 1, 44, 48, '#d9d4c6')
    return im


def build():
    """All pieces in one atlas. Returns (atlas image, metadata): every entry is [x, y, w, h]."""
    pieces = {f'floor{v}': floor_tile(v) for v in range(FLOOR_VARIANTS)}
    for finish in FINISHES:
        for side in (RIGHT, LEFT):
            pieces[f'wall{side.title()}_{finish}'] = wall_piece(side, finish=finish)
            pieces[f'wall{side.title()}End_{finish}'] = wall_piece(side, end=True, finish=finish)
    pieces.update({'corner': corner_piece(), 'slabLeft': slab_piece(LEFT), 'slabRight': slab_piece(RIGHT)})
    for view in VIEWS:
        pieces[f'windowRight_{view}'] = window_piece(view)
        pieces[f'windowLeft_{view}'] = pieces[f'windowRight_{view}'].transpose(Image.FLIP_LEFT_RIGHT)
    width = 480
    placed, meta = [], {}
    x = y = row_h = 0
    for name, im in pieces.items():
        if x + im.width > width:
            x, y, row_h = 0, y + row_h + 2, 0
        placed.append((im, x, y))
        meta[name] = [x, y, im.width, im.height]
        x += im.width + 2
        row_h = max(row_h, im.height)
    atlas = Image.new('RGBA', (width, y + row_h), (0, 0, 0, 0))
    for im, px, py in placed:
        atlas.alpha_composite(im, (px, py))
    return atlas, {'finishes': FINISHES, 'views': VIEWS, 'pieces': meta, 'wallHeight': WALL_H + CAP_H, 'slabHeight': SLAB_H, 'windowTop': WINDOW_TOP, 'windowTiles': WINDOW_TILES}
