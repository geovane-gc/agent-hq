"""The 3/4-view avatars: one 40x72 frame per pose, one sheet per hair style, stacked into one atlas.

Row 0: type1 type2 wave1 wave2 idle err1 err2 smoke. Row 1: walk toward the camera. Row 2: walk away.

The sheets are templates: hair, skin, shirt and trousers are drawn in marker colours (and their shades), which the game swaps
for a player's or an agent's own colours when it loads (apps/web/src/pixel/avatar.ts). The metadata lists every marker colour
in the sheets and the shade of its role it stands for.
"""

from PIL import Image, ImageDraw

from common import hexc, outline, shade

FRAME_W, FRAME_H = 40, 72
ROW0 = ['type1', 'type2', 'wave1', 'wave2', 'idle', 'err1', 'err2', 'smoke']

STYLES = ['short', 'long', 'bun', 'bald']
# Marker colours of the roles. Every shade the sprites use (see `frame`) stays distinct, between roles too (build checks).
ROLES = {'hair': '#aa14aa', 'skin': '#1496b4', 'shirt': '#1eaa28', 'pants': '#b4780a'}
TEMPLATE = dict(hair=ROLES['hair'], skin=ROLES['skin'], shirt=ROLES['shirt'], pants=ROLES['pants'])


def frame(c, view, pose):
    """view: 'front' faces down-left, 'back' faces up-right."""
    im = Image.new('RGBA', (FRAME_W, FRAME_H), (0, 0, 0, 0))
    a = ImageDraw.Draw(im)
    H, S, T, P = hexc(c['hair']), hexc(c['skin']), hexc(c['shirt']), hexc(c['pants'])
    SH = hexc('#2a2224')
    bald = c['style'] == 'bald'
    Td, Sd = shade(T, 0.8), shade(S, 0.88)
    if pose == 'walk1':
        legs = [(12, 51, 17, 65, -2), (21, 51, 25, 63, 1)]
    elif pose == 'walk2':
        legs = [(14, 51, 19, 63, 1), (20, 51, 25, 65, 2)]
    else:
        legs = [(14, 51, 19, 65, 0), (20, 51, 25, 65, 0)]
    for k, (x0, y0, x1, y1, dx) in enumerate(legs):
        a.rectangle([x0 + dx, y0, x1 + dx, y1], fill=P if k == 0 else shade(P, 0.82))
        a.rectangle([x0 + dx - 1, y1 + 1, x1 + dx, y1 + 3], fill=SH)

    def arm(x0, y0, x1, y1, col, hand=True):
        a.rectangle([x0, y0, x1, y1], fill=col)
        if hand:
            a.rectangle([x0, y1 + 1, x1, y1 + 3], fill=Sd if col != T else S)

    # the arm behind the torso
    if view == 'front':
        if pose in ('err1', 'err2'):
            arm(27, 18, 30, 33, Td, False)
            a.rectangle([26, 13 + (pose == 'err2'), 29, 17 + (pose == 'err2')], fill=Sd)
        else:
            arm(26, 33, 29, 46, Td)
    else:
        arm(10, 33, 13, 45 + (2 if pose == 'walk1' else -1) if pose in ('walk1', 'walk2') else 46, Td)
    # torso
    a.rectangle([12, 31, 27, 51], fill=T)
    if view == 'front':
        a.rectangle([23, 31, 27, 51], fill=Td)
        a.rectangle([13, 31, 17, 32], fill=shade(T, 0.7))
    else:
        a.rectangle([12, 31, 16, 51], fill=Td)
    a.rectangle([12, 49, 27, 51], fill=shade(P, 0.7))
    # the arm in front of the torso
    if view == 'front':
        if pose == 'type1':
            a.rectangle([11, 32, 14, 40], fill=T)
            a.rectangle([7, 39, 12, 42], fill=T)
            a.rectangle([4, 40, 7, 43], fill=S)
        elif pose == 'type2':
            a.rectangle([11, 32, 14, 40], fill=T)
            a.rectangle([7, 40, 12, 43], fill=T)
            a.rectangle([4, 42, 7, 45], fill=S)
        elif pose in ('wave1', 'wave2'):
            o = 0 if pose == 'wave1' else 3
            a.rectangle([9, 22, 12, 34], fill=T)
            a.rectangle([6 - o, 14, 10 - o, 22], fill=T)
            a.rectangle([5 - o, 9, 9 - o, 14], fill=S)
        elif pose in ('err1', 'err2'):
            e = 1 if pose == 'err2' else 0
            a.rectangle([9, 18, 12, 33], fill=T)
            a.rectangle([9, 13 + e, 12, 17 + e], fill=S)
        elif pose == 'smoke':
            a.rectangle([11, 32, 14, 38], fill=T)
            a.rectangle([11, 26, 14, 32], fill=T)
            a.rectangle([11, 23, 14, 26], fill=S)
            a.rectangle([6, 24, 10, 24], fill=hexc('#f4f4f4'))
            a.point([(6, 24)], fill=hexc('#ff7a3a'))
        elif pose in ('walk1', 'walk2'):
            arm(11, 32, 14, 44 + (2 if pose == 'walk2' else -1), T)
        else:
            arm(11, 32, 14, 46, T)
    else:
        arm(26, 32, 29, 44 + (2 if pose == 'walk2' else -1) if pose in ('walk1', 'walk2') else 46, T)
    # neck and head
    a.rectangle([17, 28, 22, 31], fill=Sd)
    a.rounded_rectangle([10, 8, 29, 29], radius=5, fill=S)
    st = c['style']
    if view == 'front':
        a.rectangle([25, 10, 29, 28], fill=Sd)
        a.rectangle([22, 18, 24, 22], fill=shade(S, 0.8))
        a.rectangle([13, 18, 14, 20], fill=SH)
        a.rectangle([19, 18, 20, 20], fill=SH)
        a.point([(13, 18), (19, 18)], fill=hexc('#ffffff'))
        a.rectangle([9, 21, 10, 22], fill=S)
        a.rectangle([13, 25, 16, 25], fill=shade(S, 0.68))
        a.point([(11, 23), (19, 23)], fill=hexc('#f29a8a'))
        if st == 'short':
            a.rounded_rectangle([9, 5, 30, 13], radius=4, fill=H)
            a.rectangle([24, 10, 30, 21], fill=H)
            a.rectangle([10, 12, 15, 14], fill=H)
        elif st == 'long':
            a.rounded_rectangle([8, 4, 31, 14], radius=5, fill=H)
            a.rectangle([23, 10, 31, 40], fill=H)
            a.rectangle([9, 12, 13, 16], fill=H)
            a.rectangle([10, 13, 18, 14], fill=H)
        elif st == 'bun':
            a.ellipse([20, 0, 30, 9], fill=H)
            a.rounded_rectangle([9, 5, 30, 13], radius=5, fill=H)
            a.rectangle([25, 10, 30, 22], fill=H)
    else:
        a.rectangle([10, 10, 14, 28], fill=Sd)
        a.rectangle([24, 18, 26, 22], fill=shade(S, 0.8))
        if st == 'long':
            a.rounded_rectangle([8, 4, 31, 30], radius=6, fill=H)
            a.rectangle([10, 20, 29, 40], fill=H)
        elif st == 'bun':
            a.rounded_rectangle([9, 5, 30, 26], radius=6, fill=H)
            a.ellipse([12, 0, 22, 9], fill=H)
        elif st == 'short':
            a.rounded_rectangle([9, 5, 30, 24], radius=5, fill=H)
        a.rectangle([25, 17, 27, 23], fill=S)
    if not bald:
        a.point([(13, 7), (14, 7)], fill=shade(H, 1.4))
    return outline(im)


def sheet(style):
    look = dict(TEMPLATE, style=style)
    s = Image.new('RGBA', (FRAME_W * 8, FRAME_H * 3), (0, 0, 0, 0))
    for k, pose in enumerate(ROW0):
        s.alpha_composite(frame(look, 'front', pose), (k * FRAME_W, 0))
    for k, pose in enumerate(['walk1', 'walk2', 'stand']):
        s.alpha_composite(frame(look, 'front', pose), (k * FRAME_W, FRAME_H))
        s.alpha_composite(frame(look, 'back', pose), (k * FRAME_W, FRAME_H * 2))
    return s


def palette(atlas):
    """Every opaque colour of the atlas that is a shade of a role's marker: {role: [[r, g, b, factor], ...]}."""
    shades = [round(f / 100, 2) for f in range(60, 150)]
    seen = {px[:3] for px in atlas.getdata() if px[3] == 255}
    found = {}
    for role, hexcol in ROLES.items():
        base = hexc(hexcol)
        for f in shades:
            rgb = shade(base, f)[:3]
            if rgb in seen:
                found.setdefault(rgb, []).append((role, f))
    # A colour that two roles or two shades could be would be swapped wrongly.
    clash = {rgb: who for rgb, who in found.items() if len(who) > 1}
    assert not clash, f'ambiguous marker shades: {clash}'
    out = {role: [] for role in ROLES}
    for rgb, [(role, f)] in sorted(found.items()):
        out[role].append([*rgb, f])
    return out


def build():
    """Every style's sheet stacked top to bottom. Returns (atlas image, metadata)."""
    atlas = Image.new('RGBA', (FRAME_W * 8, FRAME_H * 3 * len(STYLES)), (0, 0, 0, 0))
    for n, style in enumerate(STYLES):
        atlas.alpha_composite(sheet(style), (0, n * FRAME_H * 3))
    return atlas, {'frame': [FRAME_W, FRAME_H], 'sheetHeight': FRAME_H * 3, 'styles': STYLES, 'palette': palette(atlas)}
