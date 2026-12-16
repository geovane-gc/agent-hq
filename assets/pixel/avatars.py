"""The 3/4-view staff sprites: one 40x72 frame per pose, one sheet per look, stacked into one atlas.

Row 0: type1 type2 wave1 wave2 idle err1 err2 smoke. Row 1: walk toward the camera. Row 2: walk away.
"""

from PIL import Image, ImageDraw

from common import hexc, outline, shade

FRAME_W, FRAME_H = 40, 72
ROW0 = ['type1', 'type2', 'wave1', 'wave2', 'idle', 'err1', 'err2', 'smoke']

LOOKS = {
    'ada': dict(hair='#e2733a', skin='#f2c9a0', shirt='#4fb35a', pants='#3d4a9e', style='long'),
    'linus': dict(hair='#f2d16b', skin='#f5d3b3', shirt='#5fb4e0', pants='#2d2f45', style='spiky'),
    'grace': dict(hair='#3b2a20', skin='#b87a52', shirt='#a98ae8', pants='#4a3c2a', style='bun', glasses=True),
    'ken': dict(hair='#2a2224', skin='#e8b48f', shirt='#e86a6a', pants='#3d4a9e', style='short'),
    'margaret': dict(hair='#8a5ad8', skin='#f2c9a0', shirt='#f2c94c', pants='#5a4632', style='curly'),
    'reviewer': dict(hair='#d64545', skin='#f2c9a0', shirt='#3a3d4a', pants='#2d2f45', style='cap'),
    'planner': dict(hair='#c9ccd4', skin='#c68a5e', shirt='#2a9d8f', pants='#3a3d4a', style='short', glasses=True),
    'tester': dict(hair='#2a2224', skin='#8d5a3b', shirt='#f28c38', pants='#2d2f45', style='curly'),
}


def frame(c, view, pose):
    """view: 'front' faces down-left, 'back' faces up-right."""
    im = Image.new('RGBA', (FRAME_W, FRAME_H), (0, 0, 0, 0))
    a = ImageDraw.Draw(im)
    H, S, T, P = hexc(c['hair']), hexc(c['skin']), hexc(c['shirt']), hexc(c['pants'])
    SH = hexc('#2a2224')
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
        if c.get('glasses'):
            a.rectangle([12, 17, 15, 21], outline=SH)
            a.rectangle([18, 17, 21, 21], outline=SH)
            a.line([(15, 19), (18, 19)], fill=SH)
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
        elif st == 'spiky':
            a.rounded_rectangle([9, 6, 30, 13], radius=3, fill=H)
            a.rectangle([25, 10, 30, 19], fill=H)
            for k in range(5):
                a.polygon([(9 + k * 4, 8), (14 + k * 4, 8), (13 + k * 4, 0)], fill=H)
        elif st == 'curly':
            for cx, cy in [(12, 9), (18, 5), (25, 6), (29, 11), (29, 18), (27, 24), (9, 13), (22, 3)]:
                a.ellipse([cx - 5, cy - 5, cx + 5, cy + 5], fill=H)
        elif st == 'cap':
            a.rounded_rectangle([9, 4, 30, 12], radius=4, fill=H)
            a.rectangle([3, 10, 14, 12], fill=shade(H, 0.8))
            a.rectangle([25, 10, 30, 18], fill=hexc('#3b2a20'))
    else:
        a.rectangle([10, 10, 14, 28], fill=Sd)
        a.rectangle([24, 18, 26, 22], fill=shade(S, 0.8))
        if st == 'long':
            a.rounded_rectangle([8, 4, 31, 30], radius=6, fill=H)
            a.rectangle([10, 20, 29, 40], fill=H)
        elif st == 'curly':
            for cx, cy in [(12, 9), (18, 5), (25, 6), (29, 12), (12, 18), (20, 14), (28, 20), (14, 25), (22, 24)]:
                a.ellipse([cx - 5, cy - 5, cx + 5, cy + 5], fill=H)
        elif st == 'bun':
            a.rounded_rectangle([9, 5, 30, 26], radius=6, fill=H)
            a.ellipse([12, 0, 22, 9], fill=H)
        elif st == 'spiky':
            a.rounded_rectangle([9, 6, 30, 24], radius=4, fill=H)
            for k in range(5):
                a.polygon([(9 + k * 4, 8), (14 + k * 4, 8), (10 + k * 4, 0)], fill=H)
        elif st == 'cap':
            a.rounded_rectangle([9, 4, 30, 12], radius=4, fill=H)
            a.rectangle([10, 12, 30, 24], fill=hexc('#3b2a20'))
            a.rectangle([27, 9, 34, 11], fill=shade(H, 0.8))
        else:
            a.rounded_rectangle([9, 5, 30, 24], radius=5, fill=H)
        a.rectangle([25, 17, 27, 23], fill=S)
    a.point([(13, 7), (14, 7)], fill=shade(H, 1.4))
    return outline(im)


def sheet(look):
    s = Image.new('RGBA', (FRAME_W * 8, FRAME_H * 3), (0, 0, 0, 0))
    for k, pose in enumerate(ROW0):
        s.alpha_composite(frame(look, 'front', pose), (k * FRAME_W, 0))
    for k, pose in enumerate(['walk1', 'walk2', 'stand']):
        s.alpha_composite(frame(look, 'front', pose), (k * FRAME_W, FRAME_H))
        s.alpha_composite(frame(look, 'back', pose), (k * FRAME_W, FRAME_H * 2))
    return s


def build():
    """Every look's sheet stacked top to bottom. Returns (atlas image, metadata)."""
    names = list(LOOKS)
    atlas = Image.new('RGBA', (FRAME_W * 8, FRAME_H * 3 * len(names)), (0, 0, 0, 0))
    for n, name in enumerate(names):
        atlas.alpha_composite(sheet(LOOKS[name]), (0, n * FRAME_H * 3))
    return atlas, {'frame': [FRAME_W, FRAME_H], 'sheetHeight': FRAME_H * 3, 'names': names}
