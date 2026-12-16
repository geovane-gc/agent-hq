"""Shared pixel-art helpers: colours, the dark outline and the 2:1 isometric projection."""

from PIL import Image, ImageChops, ImageFilter

OUTLINE = (34, 26, 30, 255)
# Half a tile on screen: i runs down-right, j runs down-left, z straight up.
HALF_W, HALF_H = 32, 16
# Pixels of height per metre. Avatars are 62 px tall.
PX_PER_M = 35
# One tile is this many metres. Keep it equal to TILE_M in apps/web/src/pixel/layout.ts.
TILE_M = 0.8


def hexc(h, a=255):
    h = h.lstrip('#')
    return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16), a)


def shade(c, f):
    return tuple(max(0, min(255, round(v * f))) for v in c[:3]) + (c[3],)


def outline(im, col=OUTLINE):
    """Wraps the opaque pixels of `im` in a one pixel outline."""
    a = im.getchannel('A').point(lambda v: 255 if v > 0 else 0)
    ring = ImageChops.subtract(a.filter(ImageFilter.MaxFilter(3)), a)
    o = Image.new('RGBA', im.size, col)
    o.putalpha(ring)
    out = Image.new('RGBA', im.size, (0, 0, 0, 0))
    out.alpha_composite(o)
    out.alpha_composite(im)
    return out


def project(i, j, z=0, ox=0, oy=0):
    return (round(ox + (i - j) * HALF_W), round(oy + (i + j) * HALF_H - z))


def box(dr, i, j, a, b, h, col, z=0, top=None, P=project):
    """An isometric box with its back corner at tile (i, j), `a` long in i and `b` in j, `h` pixels tall."""
    col = hexc(col) if isinstance(col, str) else col
    tc = hexc(top) if isinstance(top, str) else (top or shade(col, 1.12))
    t0, t1, t2, t3 = P(i, j, z + h), P(i + a, j, z + h), P(i + a, j + b, z + h), P(i, j + b, z + h)
    b1, b2, b3 = P(i + a, j, z), P(i + a, j + b, z), P(i, j + b, z)
    dr.polygon([b3, b2, t2, t3], fill=col)
    dr.polygon([b2, b1, t1, t2], fill=shade(col, 0.78))
    dr.polygon([t0, t1, t2, t3], fill=tc)
    for p, q in [(t0, t1), (t1, b1), (b1, b2), (b2, b3), (b3, t3), (t3, t0)]:
        dr.line([p, q], fill=OUTLINE)
    dr.line([t3, t2], fill=shade(tc, 1.18))
    dr.line([t2, t1], fill=shade(tc, 0.9))
    dr.line([t2, b2], fill=shade(col, 0.6))
