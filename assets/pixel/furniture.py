"""Furniture, each rendered facing the four quarter turns.

Rotation 0 faces +j (down-left), 1 faces +i (down-right), 2 faces -j, 3 faces -i. These match the decor
rotations in the game (a quarter turn about the vertical axis, x -> i and z -> j).

Every kind is authored in its own units, then fitted to a footprint in metres, so a sprite covers the same
floor as the catalog item the game checks placement against.
"""

import math
import random
from functools import cmp_to_key

from PIL import Image, ImageDraw

from common import PX_PER_M, TILE_M, box, hexc, outline, project, shade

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
    'armchair': (0.9, 0.85),
    'side_table': (0.5, 0.5),
    'bench': (1.6, 0.45),
    'beanbag': (0.9, 0.9),
    'meeting_table': (1.9, 1.9),
    'cabinet': (0.5, 0.6),
    'cactus': (0.4, 0.4),
    'planter': (1.4, 0.45),
    'palm': (0.8, 0.8),
    'hanging_plant': (0.5, 0.25),
    'arc_lamp': (1.3, 0.45),
    'table_lamp': (0.45, 0.45),
    'neon_sign': (1.4, 0.08),
    'wall_sconce': (0.3, 0.2),
    'poster': (0.9, 0.05),
    'painting': (1.3, 0.06),
    'clock': (0.5, 0.06),
    'wall_shelf': (1.1, 0.25),
    'world_map': (1.6, 0.04),
    'corkboard': (1.1, 0.05),
    'rug_round': (2.4, 2.4),
    'rug_rect': (3.0, 2.0),
    'rug_runner': (3.2, 0.9),
    'rug_grass': (2.0, 2.0),
    'server_rack': (0.7, 0.9),
    'tv_stand': (1.5, 0.5),
    'printer': (0.7, 0.6),
    'vending': (0.9, 0.8),
    'coffee_machine': (1.0, 0.7),
    'ping_pong': (2.75, 1.55),
    'foosball': (1.45, 0.95),
    'aquarium': (1.3, 0.5),
    'duck': (0.8, 0.9),
    'trophy': (0.6, 0.6),
    'dartboard': (0.6, 0.08),
    # Not in the catalog: what the room itself has (the boss room, the boards, the elevator, the meeting room's screen) and the campus.
    'boss_desk': (2.2, 1.05),
    'task_board': (3.2, 0.1),
    'elevator': (1.9, 0.3),
    'easel': (1.7, 0.66),
    'wall_board': (2.4, 0.06),
    'wall_screen': (2.8, 0.06),
    'tree': (0.8, 0.8),
    'tree_round': (0.9, 0.9),
    'fountain': (1.6, 1.6),
}
# A desk's style (packages/protocol DeskStyle) as layers: the desk by finish, the chairs, then what stands on the desk. Each layer is
# drawn on the desk's own footprint, so they stack at the same anchor.
DESK_KINDS = ['desk_walnut', 'desk_white', 'desk_black', 'monitors_1', 'monitors_2', 'monitors_3',
              'desk_lamp', 'desk_plant', 'desk_books', 'desk_photo', 'desk_figure', 'desk_stationery', 'desk_mug']
FOOTPRINT_M.update({kind: FOOTPRINT_M['desk'] for kind in DESK_KINDS})
FOOTPRINT_M.update({'chair_gaming': FOOTPRINT_M['chair'], 'chair_executive': FOOTPRINT_M['chair']})
ORDER = list(FOOTPRINT_M)
# Wall items hang on the wall: the sprite's anchor is the middle of the footprint edge on the wall, which is where the game
# keeps their position (office3d/decor/placement.ts poseFor), not the footprint's centre.
WALL = {'hanging_plant', 'neon_sign', 'wall_sconce', 'poster', 'painting', 'clock', 'wall_shelf', 'world_map', 'corkboard', 'dartboard',
        'task_board', 'elevator', 'wall_board', 'wall_screen'}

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
# The desk in units where it is 2 wide and 0.9 deep; its top is 26 px up.
DESK_W, DESK_D, TOP = 2.0, 0.9, 26
DESK_FINISH = {
    'desk': dict(body='#e9e2d0', top='#f7f2e4', keys='#f4f4f4', decals=[('f', 0.1, 1.9, 18, 20, '#d6ccb4')]),
    'desk_walnut': dict(body='#6a4530', top='#82583d', keys='#2a2d3a', decals=[
        ('f', 0.1, 1.9, 18, 20, '#4a2f20'), ('f', 0.1, 1.9, 9, 10, '#523624'), ('f', 0.1, 1.9, 3, 4, '#523624'),
        ('f', 0.4, 0.9, 12, 14, '#8c6246'), ('f', 1.1, 1.6, 6, 8, '#8c6246')]),
    'desk_white': dict(body='#f2f3f6', top='#ffffff', keys='#3a3d4a', decals=[
        ('f', 0.1, 1.9, 21, 23, '#b9bec9'), ('dot', 'f', 0.95, 12, '#8a92a3', 4), ('dot', 'f', 1.05, 12, '#8a92a3', 4)]),
    'desk_black': dict(body='#34363d', top='#42454e', keys='#9aa0ad', decals=[
        ('f', 0.1, 1.9, 18, 20, '#1c1d21'), ('f', 0.1, 1.9, 22, 23, '#6a7080'), ('dot', 'f', 0.95, 11, '#c9ced8', 3), ('dot', 'f', 1.05, 11, '#c9ced8', 3)]),
}
for kind, f in DESK_FINISH.items():
    DEFS[kind] = dict(w=DESK_W, d=DESK_D, parts=[
        part(0, 0, DESK_W, DESK_D, TOP, f['body'], top=f['top'], decals=f['decals']),
        part(0.6, 0.45, 0.7, 0.2, 1, f['keys'], z=TOP),
    ])


def monitor(u, v, w, h=20):
    return [part(u + w / 2 - 0.1, v + 0.02, 0.2, 0.1, 3, '#3a3d4a', z=TOP),
            part(u, v, w, 0.14, h, '#3a3d4a', z=TOP + 3, decals=[('b', u + 0.07, u + w - 0.07, TOP + 6, TOP + h, '#1b2a5a')])]


# One monitor stands centred; more share the desk, narrower, the extras to the sides a little forward.
MONITORS = {
    1: monitor(0.55, 0.18, 0.9),
    2: monitor(0.69, 0.18, 0.62, 17) + monitor(1.35, 0.24, 0.62, 17),
    3: monitor(0.69, 0.18, 0.62, 17) + monitor(0.03, 0.24, 0.62, 17) + monitor(1.35, 0.24, 0.62, 17),
}
for n, parts in MONITORS.items():
    DEFS[f'monitors_{n}'] = dict(w=DESK_W, d=DESK_D, parts=parts)
DEFS['desk_lamp'] = dict(w=DESK_W, d=DESK_D, parts=[
    part(0.06, 0.04, 0.18, 0.14, 2, '#2a2d3a', z=TOP),
    part(0.14, 0.09, 0.03, 0.03, 16, '#2a2d3a', z=TOP + 2),
    part(0.04, 0.02, 0.22, 0.18, 5, '#ffe9a8', z=TOP + 17, top='#fff6d0'),
])
DEFS['desk_plant'] = dict(w=DESK_W, d=DESK_D, parts=[
    part(1.72, 0.1, 0.18, 0.16, 6, '#c4673f', z=TOP),
    part(1.7, 0.08, 0.22, 0.2, 9, '#3f8a45', z=TOP + 6, top='#5fc46a'),
    part(1.76, 0.12, 0.1, 0.1, 5, '#4fb35a', z=TOP + 15, top='#7fd88a'),
])
DEFS['desk_books'] = dict(w=DESK_W, d=DESK_D, parts=[
    part(0.08, 0.4, 0.34, 0.24, 4, '#3d63dd', z=TOP),
    part(0.1, 0.41, 0.32, 0.22, 4, '#e5484d', z=TOP + 4),
    part(0.07, 0.4, 0.3, 0.24, 4, '#30a46c', z=TOP + 8),
])
# A frame turned to show its face to the right, its photo a patch of sky.
DEFS['desk_photo'] = dict(w=DESK_W, d=DESK_D, parts=[
    part(1.86, 0.58, 0.05, 0.28, 12, '#2b2f36', z=TOP, decals=[('r', 0.62, 0.82, TOP + 3, TOP + 10, '#8fc1e8')]),
])
DEFS['desk_figure'] = dict(w=DESK_W, d=DESK_D, parts=[
    part(1.7, 0.4, 0.14, 0.14, 8, '#ffcf33', z=TOP),
    part(1.73, 0.43, 0.08, 0.08, 6, '#ffcf33', z=TOP + 8, decals=[('f', 1.75, 1.8, TOP + 11, TOP + 13, '#f76b15')]),
])
DEFS['desk_stationery'] = dict(w=DESK_W, d=DESK_D, parts=[
    part(0.12, 0.66, 0.3, 0.2, 2, '#3d7dd8', z=TOP, top='#e8eefc'),
    part(0.46, 0.7, 0.07, 0.07, 6, '#e2733a', z=TOP),
])
DEFS['desk_mug'] = dict(w=DESK_W, d=DESK_D, parts=[
    part(1.5, 0.66, 0.15, 0.15, 5, '#e24a4a', z=TOP),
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
DEFS['chair_gaming'] = dict(w=0.7, d=0.7, parts=[
    part(0.3, 0.3, 0.1, 0.1, 12, '#2a2d3a'),
    part(0.04, 0.27, 0.62, 0.16, 2, '#2a2d3a'),
    part(0.07, 0.1, 0.56, 0.55, 4, '#23252d', z=12),
    part(0.04, 0.1, 0.62, 0.1, 6, '#e5484d', z=12),
    part(0.1, 0.02, 0.5, 0.1, 40, '#23252d', z=14, decals=[('f', 0.2, 0.28, 16, 38, '#e5484d'), ('f', 0.42, 0.5, 16, 38, '#e5484d')]),
    part(0.17, 0.0, 0.36, 0.12, 8, '#e5484d', z=54),
])
DEFS['chair_executive'] = dict(w=0.7, d=0.7, parts=[
    part(0.3, 0.3, 0.1, 0.1, 12, '#2a2d3a'),
    part(0.04, 0.27, 0.62, 0.16, 2, '#2a2d3a'),
    part(0.07, 0.1, 0.56, 0.55, 5, '#7a4a2a', z=12, top='#8d5a35'),
    part(0.05, 0.1, 0.07, 0.5, 10, '#5a361f', z=17),
    part(0.58, 0.1, 0.07, 0.5, 10, '#5a361f', z=17),
    part(0.1, 0.0, 0.5, 0.14, 50, '#7a4a2a', z=14, top='#8d5a35', decals=[('f', 0.18, 0.52, 22, 24, '#5a361f'), ('f', 0.18, 0.52, 36, 38, '#5a361f')]),
])


def metric(kind, parts):
    """A kind authored in metres on the catalog footprint (heights in pixels), so one metre becomes 1/TILE_M tiles."""
    w, d = FOOTPRINT_M[kind]
    DEFS[kind] = dict(w=w, d=d, parts=parts)


def wall_item(kind, z, h, col, face):
    """A wall item: one slab on the wall, `h` pixels tall from height `z`, with the decals of its face (absolute heights)."""
    w, d = FOOTPRINT_M[kind]
    metric(kind, [part(0, 0, w, d, h, col, z=z, decals=face)])


def stripes(a0, a1, z0, z1, n, col, gap=0.4):
    """`n` bars of colour `col` filling [a0, a1] along a face, each `gap` of the pitch short of the next."""
    step = (a1 - a0) / n
    return [('f', a0 + k * step, a0 + (k + 1) * step - step * gap, z0, z1, col) for k in range(n)]


# Seating and tables.
metric('armchair', [
    part(0, 0, 0.9, 0.22, 30, '#b5654a', decals=[('b', 0.2, 0.7, 14, 26, '#a35a42')]),
    part(0, 0.22, 0.18, 0.63, 20, '#b5654a'),
    part(0.72, 0.22, 0.18, 0.63, 20, '#b5654a'),
    part(0.18, 0.22, 0.54, 0.63, 13, '#c97a5d', decals=[('f', 0.44, 0.46, 2, 12, '#a35a42')]),
])
metric('side_table', [
    part(0.15, 0.15, 0.2, 0.2, 17, '#b9b4a6'),
    part(0.06, 0.06, 0.38, 0.38, 3, '#d9d4c7', z=17, top='#ece8dc'),
])
metric('bench', [
    part(0.1, 0.05, 0.06, 0.35, 12, '#7d8794'),
    part(1.44, 0.05, 0.06, 0.35, 12, '#7d8794'),
    part(0, 0, 1.6, 0.45, 4, '#a07850', z=12, top='#c29566', decals=stripes(0.05, 1.55, 12, 16, 6, '#7a5a38', 0.8)),
])
metric('cabinet', [
    part(0, 0, 0.5, 0.6, 37, '#7d8794', top='#98a2b0', decals=[
        ('f', 0.05, 0.45, 3, 11, '#5f6975'), ('f', 0.05, 0.45, 14, 22, '#5f6975'), ('f', 0.05, 0.45, 25, 33, '#5f6975'),
        ('f', 0.18, 0.32, 6, 7, '#d9dde4'), ('f', 0.18, 0.32, 17, 18, '#d9dde4'), ('f', 0.18, 0.32, 28, 29, '#d9dde4'),
    ]),
])

# Plants and lamps.
metric('planter', [
    part(0, 0, 1.4, 0.45, 14, '#3a3f4b', top='#2b2f3a'),
    part(0.04, 0.04, 1.32, 0.37, 18, '#2e7d3b', z=14, top='#5fc46a', decals=[
        ('f', 0.1 + 0.19 * k, 0.17 + 0.19 * k, 17 + 5 * (k % 3), 20 + 5 * (k % 3), ['#4fb35a', '#1f5f2c', '#7fd88a'][k % 3]) for k in range(7)
    ]),
])
metric('hanging_plant', [
    part(0.08, 0.02, 0.34, 0.21, 9, '#c4673f', z=62, top='#d9825a'),
    part(0.04, 0.03, 0.42, 0.19, 9, '#3c9a49', z=71, top='#5fc46a'),
    part(0.08, 0.1, 0.07, 0.07, 22, '#2e7d3b', z=44, top='#3c9a49'),
    part(0.22, 0.1, 0.06, 0.06, 14, '#4fb35a', z=52, top='#5fc46a'),
    part(0.34, 0.1, 0.07, 0.07, 26, '#2e7d3b', z=40, top='#3c9a49'),
])
metric('arc_lamp', [
    part(0.05, 0.1, 0.28, 0.28, 3, '#2a2d3a'),
    part(0.17, 0.22, 0.05, 0.05, 60, '#2a2d3a', z=3),
    part(0.17, 0.22, 0.85, 0.05, 3, '#2a2d3a', z=62),
    part(0.96, 0.1, 0.3, 0.28, 8, '#ffe9a8', z=56, top='#fff6d0'),
])
metric('table_lamp', [
    part(0.07, 0.07, 0.31, 0.31, 20, '#3d63dd', top='#5b7cee', decals=[('f', 0.1, 0.21, 4, 16, '#2f4fb8')]),
    part(0.2, 0.2, 0.05, 0.05, 6, '#2a2d3a', z=20),
    part(0.1, 0.1, 0.25, 0.25, 9, '#ffe9a8', z=26, top='#fff6d0'),
])
metric('wall_sconce', [
    part(0.1, 0, 0.1, 0.04, 14, '#7d8794', z=59),
    part(0.03, 0.03, 0.24, 0.17, 9, '#ffe9a8', z=66, top='#fff6d0'),
])

# The wall: pictures, shelves, signs.
wall_item('neon_sign', 52, 22, '#1c1830', [
    ('f', 0.04, 1.36, 54, 56, '#ff4fd8'), ('f', 0.04, 1.36, 72, 74, '#ff4fd8'), ('f', 0.04, 0.06, 54, 74, '#ff4fd8'), ('f', 1.34, 1.36, 54, 74, '#ff4fd8'),
    ('f', 0.2, 0.28, 58, 70, '#ff4fd8'), ('f', 0.28, 0.5, 63, 65, '#ff4fd8'), ('f', 0.5, 0.58, 58, 70, '#ff4fd8'),
    ('f', 0.75, 0.83, 58, 70, '#ff4fd8'), ('f', 0.83, 1.1, 66, 68, '#ff4fd8'), ('f', 0.83, 1.1, 58, 60, '#ff4fd8'), ('f', 1.02, 1.1, 58, 66, '#ff4fd8'),
])
wall_item('poster', 45, 30, '#f4f1ea', [
    ('f', 0.05, 0.85, 48, 72, '#3d63dd'), ('f', 0.12, 0.45, 52, 68, '#ffd23f'), ('f', 0.5, 0.78, 50, 60, '#f4f1ea'), ('f', 0.5, 0.78, 62, 70, '#e5484d'),
])
wall_item('painting', 44, 28, '#c9a227', [
    ('f', 0.07, 1.23, 47, 69, '#9fd3f0'), ('f', 0.07, 1.23, 47, 55, '#4fb35a'), ('f', 0.12, 0.62, 55, 61, '#2a9d8f'), ('f', 0.2, 0.5, 61, 65, '#2a9d8f'),
    ('f', 0.62, 1.2, 55, 59, '#1f6f66'), ('f', 0.9, 1.1, 62, 66, '#ffd23f'),
])
metric('wall_shelf', [
    part(0.1, 0.02, 0.06, 0.2, 5, '#5f6975', z=50),
    part(0.94, 0.02, 0.06, 0.2, 5, '#5f6975', z=50),
    part(0, 0, 1.1, 0.25, 3, '#a07850', z=55, top='#c29566'),
    part(0.08, 0.05, 0.35, 0.15, 10, '#3d7dd8', z=58, decals=[('f', 0.1, 0.41, 60, 62, '#f4f1ea')]),
    part(0.5, 0.08, 0.15, 0.1, 5, '#e3b341', z=58, top='#ffe27a'),
    part(0.56, 0.11, 0.03, 0.03, 9, '#e3b341', z=63),
    part(0.82, 0.07, 0.14, 0.14, 5, '#c4673f', z=58),
    part(0.84, 0.09, 0.1, 0.1, 8, '#3c9a49', z=63, top='#5fc46a'),
])
wall_item('world_map', 44, 26, '#3d4a5a', [
    ('f', 0.04, 1.56, 46, 68, '#6fb5d8'), ('f', 0.2, 0.55, 54, 64, '#6bbf6a'), ('f', 0.3, 0.45, 48, 54, '#6bbf6a'),
    ('f', 0.7, 1.05, 56, 66, '#8bc96a'), ('f', 0.85, 1.0, 48, 56, '#8bc96a'), ('f', 1.15, 1.5, 54, 64, '#6bbf6a'),
    ('f', 1.3, 1.4, 48, 52, '#8bc96a'), ('f', 0.38, 0.4, 58, 60, '#e5484d'), ('f', 0.95, 0.97, 60, 62, '#e5484d'), ('f', 1.32, 1.34, 58, 60, '#e5484d'),
])
wall_item('corkboard', 44, 20, '#8a5a34', [
    ('f', 0.05, 1.05, 46, 62, '#c89a5e'), ('f', 0.12, 0.3, 50, 58, '#fff3a8'), ('f', 0.38, 0.55, 53, 61, '#ffd6e0'), ('f', 0.62, 0.8, 49, 57, '#ffffff'), ('f', 0.84, 1.0, 52, 60, '#bfe6ff'),
    ('f', 0.2, 0.22, 57, 59, '#e5484d'), ('f', 0.45, 0.47, 60, 62, '#e5484d'), ('f', 0.7, 0.72, 56, 58, '#e5484d'), ('f', 0.91, 0.93, 59, 61, '#e5484d'),
])

# Tech.
SERVER_UNITS = []
for n in range(8):
    z = 6 + n * 7.5
    SERVER_UNITS += [('f', 0.06, 0.64, z, z + 5.5, '#4a5164'), ('f', 0.12, 0.34, z + 2, z + 3.5, '#2a2f3a'),
                     ('dot', 'f', 0.45, z + 2, ['#5ee06a', '#ffd23f', '#5ee06a', '#8fd3ff'][n % 4], 2), ('dot', 'f', 0.54, z + 2, '#ff6bd6' if n % 3 == 0 else '#5ee06a', 2)]
metric('server_rack', [part(0, 0, 0.7, 0.9, 70, '#2b2f3a', top='#3a4050', decals=SERVER_UNITS)])
metric('tv_stand', [
    part(0.45, 0.05, 0.6, 0.4, 2, '#2a2d3a'),
    part(0.72, 0.2, 0.06, 0.06, 28, '#2a2d3a', z=2),
    part(0.08, 0.2, 1.34, 0.07, 26, '#15161c', z=30, decals=[
        ('f', 0.12, 1.38, 32, 54, '#223a63'), ('f', 0.16, 0.7, 46, 52, '#3d6fb8'), ('f', 0.9, 1.3, 34, 40, '#2c5a8f'), ('f', 0.14, 0.2, 49, 53, '#5b8fd8'),
    ]),
])
metric('printer', [
    part(0, 0, 0.7, 0.6, 20, '#7d8794', top='#98a2b0', decals=[('f', 0.06, 0.64, 3, 16, '#5f6975'), ('f', 0.28, 0.42, 9, 10, '#d9dde4')]),
    part(0.04, 0.04, 0.62, 0.5, 11, '#e9ecf2', z=20, top='#f7f8fb', decals=[
        ('f', 0.1, 0.34, 23, 28, '#1b2a5a'), ('dot', 'f', 0.46, 25, '#5ee06a', 2), ('dot', 'f', 0.54, 25, '#e24a4a', 2), ('f', 0.1, 0.6, 21, 22, '#c9ccd4'),
    ]),
    part(0.14, 0.12, 0.42, 0.3, 4, '#ffffff', z=31),
    part(0.14, 0.36, 0.42, 0.22, 1, '#ffffff', z=29),
])
metric('vending', [part(0, 0, 0.9, 0.8, 66, '#e5484d', top='#f0646a', decals=[
    ('f', 0.04, 0.86, 59, 64, '#ffd23f'), ('f', 0.07, 0.58, 18, 56, '#16202b'),
    *[('f', 0.1 + 0.1 * k, 0.17 + 0.1 * k, 20 + 11 * r, 29 + 11 * r, ['#ffd23f', '#5fb4e0', '#5ee06a', '#ff9ad5', '#f4f1ea'][(k + r) % 5]) for r in range(3) for k in range(5)],
    ('f', 0.64, 0.84, 36, 56, '#b52f35'), ('f', 0.68, 0.8, 48, 54, '#c9ccd4'), ('f', 0.68, 0.8, 38, 46, '#2a2d3a'), ('f', 0.07, 0.58, 4, 13, '#2a2224'),
])])
metric('coffee_machine', [
    part(0, 0, 1.0, 0.7, 28, '#6b4a2f', top='#e3dccb', decals=[('f', 0.06, 0.48, 3, 24, '#5a3d26'), ('f', 0.52, 0.94, 3, 24, '#5a3d26'), ('f', 0.46, 0.48, 12, 16, '#d9c9a8')]),
    part(0.1, 0.1, 0.42, 0.42, 22, '#2a2d3a', z=28, top='#3a3f4b', decals=[
        ('f', 0.06, 0.36, 36, 44, '#c9ccd4'), ('dot', 'f', 0.1, 46, '#e24a4a', 2), ('dot', 'f', 0.2, 46, '#5ee06a', 2), ('f', 0.12, 0.3, 30, 34, '#f4f1ea'),
    ]),
    part(0.62, 0.2, 0.12, 0.12, 6, '#f4f1ea', z=28),
    part(0.8, 0.3, 0.12, 0.12, 6, '#e2733a', z=28),
    part(0.72, 0.08, 0.2, 0.08, 14, '#c9ccd4', z=28),
])

# Fun.
metric('ping_pong', [
    *[part(u, v, 0.08, 0.08, 26, '#2a2d3a') for u in (0.2, 2.47) for v in (0.1, 1.37)],
    part(0, 0.05, 2.75, 1.45, 3, '#2b5fa8', z=26),
    part(0.04, 0.09, 2.67, 0.025, 1, '#f4f1ea', z=29), part(0.04, 1.455, 2.67, 0.025, 1, '#f4f1ea', z=29),
    part(0.04, 0.09, 0.025, 1.37, 1, '#f4f1ea', z=29), part(2.685, 0.09, 0.025, 1.37, 1, '#f4f1ea', z=29),
    part(1.35, 0.0, 0.05, 1.55, 8, '#dfe6ee', z=29, top='#ffffff'),
])
metric('foosball', [
    *[part(u, v, 0.07, 0.07, 18, '#5f6975') for u in (0.06, 1.32) for v in (0.06, 0.82)],
    part(0, 0, 1.45, 0.95, 14, '#8a5a34', z=18, top='#2f8f4a', decals=[('f', 0.05, 1.4, 21, 28, '#6b4426')]),
    *[part(0.22 + 0.25 * k, 0.0, 0.025, 0.95, 2, '#c9ccd4', z=33) for k in range(5)],
    *[part(0.19 + 0.25 * k, 0.28, 0.08, 0.08, 5, '#e24a4a' if k % 2 == 0 else '#3d7dd8', z=34) for k in range(5)],
    *[part(0.19 + 0.25 * k, 0.6, 0.08, 0.08, 5, '#3d7dd8' if k % 2 == 0 else '#e24a4a', z=34) for k in range(5)],
])
metric('aquarium', [
    part(0, 0, 1.3, 0.5, 17, '#3a3f4b', top='#2b2f3a', decals=[('f', 0.06, 0.62, 3, 13, '#2b2f3a'), ('f', 0.68, 1.24, 3, 13, '#2b2f3a')]),
    part(0.03, 0.03, 1.24, 0.44, 27, '#8fd0f0', z=17, top='#bfe6ff', decals=[
        ('f', 0.06, 1.18, 20, 41, '#3f9fd6'), ('f', 0.06, 1.18, 19, 23, '#e3c98a'),
        ('f', 0.2, 0.26, 23, 34, '#2e7d3b'), ('f', 0.26, 0.3, 23, 29, '#4fb35a'), ('f', 0.9, 0.96, 23, 32, '#2e7d3b'),
        ('f', 0.46, 0.56, 31, 34, '#ff9f43'), ('f', 0.56, 0.6, 32, 33, '#ff9f43'), ('f', 0.74, 0.82, 27, 30, '#ffd23f'), ('f', 0.82, 0.85, 28, 29, '#ffd23f'),
        ('dot', 'f', 0.4, 37, '#e6f6ff', 1), ('dot', 'f', 0.42, 39, '#e6f6ff', 1),
    ]),
    part(0, 0, 1.3, 0.5, 3, '#3a3f4b', z=44, top='#4a505e'),
])

# The room's own furniture. Wall items show the +j (or +i) face; their boards and screens are filled in by the game (sticky notes,
# the board's picture, the shared screen) over the flat faces drawn here.
metric('boss_desk', [
    part(0, 0, 2.2, 1.05, 28, '#5e3f2a', top='#7a5236', decals=[
        ('f', 0.12, 0.8, 3, 24, '#4a3022'), ('f', 0.18, 0.74, 8, 9, '#c9a227'), ('f', 0.18, 0.74, 17, 18, '#c9a227'),
        ('f', 1.4, 2.08, 3, 24, '#4a3022'), ('f', 1.46, 2.02, 8, 9, '#c9a227'), ('f', 1.46, 2.02, 17, 18, '#c9a227'),
    ]),
    part(0.45, 0.2, 0.7, 0.1, 20, '#2a2d3a', z=28, decals=[('b', 0.5, 1.1, 31, 46, '#1b2a5a')]),
    part(1.2, 0.2, 0.7, 0.1, 20, '#2a2d3a', z=28, decals=[('b', 1.25, 1.85, 31, 46, '#1b2a5a')]),
    part(0.9, 0.55, 0.7, 0.2, 1, '#f4f4f4', z=28),
    part(1.75, 0.8, 0.3, 0.12, 4, '#e3b341', z=28),
])
wall_item('task_board', 40, 62, '#8a8f9c', [
    ('f', 0.08, 3.12, 43, 99, '#fafafa'),
    *[('f', 0.14 + 0.76 * k, 0.84 + 0.76 * k, 90, 97, c) for k, c in enumerate(['#ffd84d', '#7cc7ff', '#ffa94d', '#8ce99a'])],
    *[('f', 0.14 + 0.76 * k, 0.15 + 0.76 * k, 44, 89, '#d9d6cc') for k in range(5)],
])
wall_item('elevator', 0, 78, '#7d8794', [
    ('f', 0.1, 0.93, 2, 70, '#c9ccd4'), ('f', 0.97, 1.8, 2, 70, '#c9ccd4'), ('f', 0.93, 0.97, 2, 70, '#5f6975'),
    ('f', 0.7, 1.2, 72, 77, '#15161c'), ('dot', 'f', 0.9, 74, '#ffb347', 2), ('dot', 'f', 1.86, 36, '#5ee06a', 2), ('dot', 'f', 1.86, 31, '#e24a4a', 2),
])
metric('easel', [
    part(0.12, 0.28, 0.06, 0.06, 26, '#2a2d3a'), part(1.52, 0.28, 0.06, 0.06, 26, '#2a2d3a'), part(0.82, 0.5, 0.06, 0.06, 40, '#2a2d3a'),
    part(0.05, 0.22, 1.6, 0.06, 50, '#c9ccd4', z=26, decals=[('f', 0.1, 1.6, 30, 72, '#fafafa'), ('f', 0.3, 1.0, 62, 63, '#3d7dd8'), ('f', 0.3, 0.8, 52, 53, '#e5484d')]),
    part(0.15, 0.1, 1.4, 0.14, 3, '#9aa3ad', z=26),
])
wall_item('wall_board', 31, 42, '#c9ccd4', [('f', 0.06, 2.34, 34, 70, '#fafafa'), ('f', 0.3, 1.1, 60, 61, '#3d7dd8'), ('f', 0.3, 0.9, 50, 51, '#e5484d'), ('f', 0.3, 0.7, 42, 43, '#30a46c')])
wall_item('wall_screen', 27, 55, '#1b1e24', [('f', 0.06, 2.74, 30, 78, '#151b26')])

# Drawn as sprites, not boxes: lamps, plants, rugs and the round things. Each draws one rotation of a footprint `fw` x `fd` tiles.
def leaf(dr, bx, by, tx, ty, col, width=3):
    """A frond from (bx, by) to its tip."""
    dx, dy = tx - bx, ty - by
    n = max(1.0, (dx * dx + dy * dy) ** 0.5)
    px, py = -dy / n * width, dx / n * width
    mx, my = bx + dx * 0.45, by + dy * 0.45
    dr.polygon([(bx, by), (mx + px, my + py), (tx, ty), (mx - px, my - py)], fill=hexc(col))


def disc_on_wall(dr, P, rot, fw, fd, z, r, col):
    """A disc of radius `r` metres on the face of a wall item, centred `z` pixels up: the visible plane is j = fd (even turns) or i = fw."""
    pts = []
    for k in range(24):
        t = k * math.pi / 12
        a, h = r / TILE_M * math.cos(t), z + r * PX_PER_M * math.sin(t)
        pts.append(P(fw / 2 + a, fd, h) if rot % 2 == 0 else P(fw, fd / 2 + a, h))
    dr.polygon(pts, fill=hexc(col))


def wall_line(dr, P, rot, fw, fd, z, length, angle, col):
    """A line from the centre of a wall disc, `angle` degrees clockwise from twelve o'clock."""
    a, h = length / TILE_M * math.sin(math.radians(angle)), z + length * PX_PER_M * math.cos(math.radians(angle))
    end = P(fw / 2 + a, fd, h) if rot % 2 == 0 else P(fw, fd / 2 + a, h)
    start = P(fw / 2, fd, z) if rot % 2 == 0 else P(fw, fd / 2, z)
    dr.line([start, end], fill=hexc(col), width=1)


def beanbag(dr, P, fw, fd, rot):
    x, y = P(fw / 2, fd / 2)
    dr.ellipse([x - 23, y - 11, x + 23, y + 11], fill=hexc('#b52f35'))
    dr.rectangle([x - 23, y - 14, x + 23, y], fill=hexc('#e5484d'))
    dr.ellipse([x - 23, y - 26, x + 23, y - 2], fill=hexc('#e5484d'))
    dr.ellipse([x - 15, y - 27, x + 15, y - 13], fill=hexc('#f0646a'))
    dr.line([(x - 9, y - 21), (x + 9, y - 19)], fill=hexc('#b52f35'))
    dr.line([(x - 18, y - 9), (x - 18, y - 2)], fill=hexc('#b52f35'))


def meeting_table(dr, P, fw, fd, rot):
    ci, cj = fw / 2, fd / 2

    def chair(i, j, back):
        box(dr, i - 0.25, j - 0.25, 0.5, 0.5, 12, '#e2733a', P=P)
        bi, bj, bw, bd = {'-j': (i - 0.25, j - 0.25, 0.5, 0.1), '-i': (i - 0.25, j - 0.25, 0.1, 0.5), '+i': (i + 0.15, j - 0.25, 0.1, 0.5), '+j': (i - 0.25, j + 0.15, 0.5, 0.1)}[back]
        box(dr, bi, bj, bw, bd, 14, '#e2733a', z=12, P=P)

    chair(ci, cj - 1.0, '-j')
    chair(ci - 1.0, cj, '-i')
    box(dr, ci - 0.3, cj - 0.3, 0.6, 0.6, 2, '#6b5847', P=P)
    box(dr, ci - 0.1, cj - 0.1, 0.2, 0.2, 22, '#b9b4a6', z=2, P=P)
    x, y = P(ci, cj, 24)
    dr.ellipse([x - 36, y - 14, x + 36, y + 20], fill=hexc('#b9ad94'))
    dr.ellipse([x - 36, y - 18, x + 36, y + 16], fill=hexc('#e8e2d6'))
    dr.ellipse([x - 28, y - 14, x + 28, y + 10], fill=hexc('#f4efe4'))
    chair(ci + 1.0, cj, '+i')
    chair(ci, cj + 1.0, '+j')


def cactus(dr, P, fw, fd, rot):
    ci, cj = fw / 2, fd / 2
    box(dr, ci - 0.2, cj - 0.2, 0.4, 0.4, 11, '#c4673f', P=P)
    x, y = P(ci, cj, 11)
    green, dark, light = hexc('#3c9a49'), hexc('#2e7d3b'), hexc('#7fd88a')
    for box_ in ([x - 11, y - 18, x - 4, y - 14], [x - 11, y - 28, x - 8, y - 14], [x + 4, y - 24, x + 11, y - 20], [x + 8, y - 34, x + 11, y - 20]):
        dr.rectangle(box_, fill=green)
    dr.rectangle([x - 4, y - 36, x + 4, y], fill=green)
    dr.rectangle([x + 1, y - 36, x + 4, y], fill=dark)
    dr.ellipse([x - 4, y - 40, x + 4, y - 32], fill=green)
    for dx, dy in [(-2, -30), (1, -22), (-2, -12), (-9, -22), (9, -29)]:
        dr.point((x + dx, y + dy), fill=light)
    dr.rectangle([x - 1, y - 42, x + 1, y - 40], fill=hexc('#ff6bd6'))


def palm(dr, P, fw, fd, rot):
    ci, cj = fw / 2, fd / 2
    box(dr, ci - 0.3, cj - 0.3, 0.6, 0.6, 16, '#d8d2c4', P=P)
    x, y = P(ci, cj, 16)
    dr.line([(x, y), (x - 2, y - 24), (x + 2, y - 48)], fill=hexc('#8a5a34'), width=3)
    tx, ty = x + 2, y - 50
    for k, (dx, dy) in enumerate([(-28, 8), (28, 8), (-22, -8), (22, -8), (-10, -18), (10, -18), (0, -22)]):
        leaf(dr, tx, ty, tx + dx, ty + dy, ['#2e7d3b', '#3c9a49', '#4fb35a'][k % 3], 4)


def duck(dr, P, fw, fd, rot):
    x, y = P(fw / 2, fd / 2)
    d = [-1, 1, 1, -1][rot]
    dr.polygon([(x - d * 16, y - 18), (x - d * 22, y - 26), (x - d * 12, y - 24)], fill=hexc('#ffcf33'))
    dr.ellipse([x - 18, y - 22, x + 18, y + 4], fill=hexc('#ffcf33'))
    dr.ellipse([x - 12 + d * 2, y - 16, x + 4 + d * 2, y - 4], fill=hexc('#e6b422'))
    dr.ellipse([x + d * 6 - 9, y - 40, x + d * 6 + 9, y - 22], fill=hexc('#ffcf33'))
    if rot in (0, 1):
        dr.rectangle([x + d * 14 - 3, y - 33, x + d * 14 + 3, y - 29], fill=hexc('#ff9f1a'))
        dr.rectangle([x + d * 8 - 1, y - 35, x + d * 8 + 1, y - 33], fill=hexc('#221a1e'))
    dr.point((x + d * 4, y - 28), fill=hexc('#fff3b0'))


def trophy(dr, P, fw, fd, rot):
    ci, cj = fw / 2, fd / 2
    box(dr, ci - 0.3, cj - 0.3, 0.6, 0.6, 20, '#e9ecf2', P=P)
    x, y = P(ci, cj, 20)
    gold, light, dark = hexc('#e3b341'), hexc('#ffe27a'), hexc('#b8860b')
    dr.rectangle([x - 8, y - 3, x + 8, y], fill=dark)
    dr.rectangle([x - 2, y - 14, x + 2, y - 3], fill=gold)
    dr.polygon([(x - 11, y - 38), (x + 11, y - 38), (x + 7, y - 20), (x - 7, y - 20)], fill=gold)
    dr.polygon([(x - 11, y - 38), (x - 6, y - 38), (x - 4, y - 22), (x - 7, y - 20)], fill=light)
    dr.rectangle([x - 14, y - 35, x - 11, y - 29], fill=dark)
    dr.rectangle([x + 11, y - 35, x + 14, y - 29], fill=dark)
    dr.rectangle([x - 1, y - 33, x + 1, y - 29], fill=light)


def clock(dr, P, fw, fd, rot):
    z = 75
    disc_on_wall(dr, P, rot, fw, fd, z, 0.25, '#2a2d3a')
    if rot in (0, 1):
        disc_on_wall(dr, P, rot, fw, fd, z, 0.215, '#f7f4ec')
        wall_line(dr, P, rot, fw, fd, z, 0.17, 60, '#221a1e')
        wall_line(dr, P, rot, fw, fd, z, 0.11, 300, '#221a1e')
        disc_on_wall(dr, P, rot, fw, fd, z, 0.02, '#e24a4a')


def dartboard(dr, P, fw, fd, rot):
    z = 61
    disc_on_wall(dr, P, rot, fw, fd, z, 0.3, '#221a1e')
    if rot in (0, 1):
        for r, col in [(0.26, '#e9e4d2'), (0.2, '#e24a4a'), (0.15, '#2f8f4a'), (0.09, '#e24a4a'), (0.04, '#2f8f4a')]:
            disc_on_wall(dr, P, rot, fw, fd, z, r, col)


def rug_round(dr, P, fw, fd, rot):
    x, y = P(fw / 2, fd / 2)
    rx, ry = 45.25 * fw / 2, 22.6 * fw / 2
    dr.ellipse([x - rx, y - ry + 2, x + rx, y + ry + 2], fill=hexc('#8a6a3a'))
    for s, col in [(1, '#c9a46a'), (0.9, '#e8d3a3'), (0.8, '#c9a46a'), (0.58, '#b8884a'), (0.5, '#c9a46a'), (0.3, '#e8d3a3')]:
        dr.ellipse([x - rx * s, y - ry * s, x + rx * s, y + ry * s], fill=hexc(col))


def rug_quad(dr, P, i0, j0, i1, j1, col, z=0):
    dr.polygon([P(i0, j0, z), P(i1, j0, z), P(i1, j1, z), P(i0, j1, z)], fill=hexc(col))


def rug_rect(dr, P, fw, fd, rot):
    rug_quad(dr, P, 0, 0, fw, fd, '#3d4866', z=-2)
    rug_quad(dr, P, 0, 0, fw, fd, '#5b6b8c')
    rug_quad(dr, P, 0.12, 0.12, fw - 0.12, fd - 0.12, '#e8e2d6')
    rug_quad(dr, P, 0.2, 0.2, fw - 0.2, fd - 0.2, '#5b6b8c')
    long_i = fw >= fd
    n = 7
    for k in range(n):
        if k % 2 == 0:
            continue
        a, b = (0.2 + (fw - 0.4) * k / n, 0.2 + (fw - 0.4) * (k + 1) / n) if long_i else (0.2 + (fd - 0.4) * k / n, 0.2 + (fd - 0.4) * (k + 1) / n)
        if long_i:
            rug_quad(dr, P, a, 0.2, b, fd - 0.2, '#7d8fb5')
        else:
            rug_quad(dr, P, 0.2, a, fw - 0.2, b, '#7d8fb5')


def rug_runner(dr, P, fw, fd, rot):
    rug_quad(dr, P, 0, 0, fw, fd, '#5a2f80', z=-2)
    rug_quad(dr, P, 0, 0, fw, fd, '#8e4ec6')
    rug_quad(dr, P, 0.09, 0.09, fw - 0.09, fd - 0.09, '#e8dcc0')
    rug_quad(dr, P, 0.15, 0.15, fw - 0.15, fd - 0.15, '#8e4ec6')
    long_i = fw >= fd
    length, width = (fw, fd) if long_i else (fd, fw)
    for k in range(int((length - 0.4) / 0.55)):
        c = 0.4 + 0.55 * k + 0.1
        hl, hw = 0.17, min(0.18, width / 2 - 0.2)
        ci, cj = (c, width / 2) if long_i else (width / 2, c)
        dr.polygon([P(ci - (hl if long_i else 0), cj - (0 if long_i else hl)), P(ci + (0 if long_i else hw), cj + (hw if long_i else 0)),
                    P(ci + (hl if long_i else 0), cj + (0 if long_i else hl)), P(ci - (0 if long_i else hw), cj - (hw if long_i else 0))], fill=hexc('#c996ee'))


def rug_grass(dr, P, fw, fd, rot):
    rug_quad(dr, P, 0, 0, fw, fd, '#2e7d3b', z=-3)
    rug_quad(dr, P, 0, 0, fw, fd, '#4fb35a')
    rug_quad(dr, P, 0.08, 0.08, fw - 0.08, fd - 0.08, '#5fc46a')
    rnd = random.Random(23)
    for _ in range(46):
        x, y = P(0.15 + rnd.random() * (fw - 0.3), 0.15 + rnd.random() * (fd - 0.3))
        dr.line([(x, y), (x, y - 2)], fill=hexc(rnd.choice(['#3c9a49', '#7fd88a', '#8fe39a'])))


def tree(dr, P, fw, fd, rot, crown=1.0):
    x, y = P(fw / 2, fd / 2)
    dr.rectangle([x - 2, y - 14, x + 2, y], fill=hexc('#6b4a2c'))
    for dx, dy, r, c in [(0, -24, 12, '#2e7d3b'), (-7, -18, 8, '#3c9a49'), (7, -17, 8, '#2e7d3b'), (0, -33, 7, '#4fb35a')]:
        r = round(r * crown)
        dr.ellipse([x + dx * crown - r, y + dy * crown - r, x + dx * crown + r, y + dy * crown + r], fill=hexc(c))


def tree_round(dr, P, fw, fd, rot):
    tree(dr, P, fw, fd, rot, crown=1.2)


def fountain(dr, P, fw, fd, rot):
    ci, cj = fw / 2, fd / 2
    box(dr, ci - 0.8, cj - 0.8, 1.6, 1.6, 8, '#c9ccd4', P=P)
    box(dr, ci - 0.62, cj - 0.62, 1.24, 1.24, 2, '#5fb4e0', z=8, P=P)
    box(dr, ci - 0.2, cj - 0.2, 0.4, 0.4, 14, '#c9ccd4', z=8, P=P)


DRAWN = {
    'tree': tree, 'tree_round': tree_round, 'fountain': fountain,
    'beanbag': beanbag, 'meeting_table': meeting_table, 'cactus': cactus, 'palm': palm, 'duck': duck, 'trophy': trophy, 'clock': clock, 'dartboard': dartboard,
    'rug_round': rug_round, 'rug_rect': rug_rect, 'rug_runner': rug_runner, 'rug_grass': rug_grass,
}
SPECIAL = {'lamp', 'ficus', 'plant', *DRAWN}


def special(kind, dr, P, fw, fd, rot):
    ci, cj = fw / 2, fd / 2
    x, y = P(ci, cj)
    if kind in DRAWN:
        DRAWN[kind](dr, P, fw, fd, rot)
    elif kind == 'lamp':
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
    """One rotation: (cropped image, anchor x, anchor y, footprint i, footprint j). The anchor is the footprint's centre, or for a wall item the middle of its edge on the wall."""
    w, d, parts = fitted(kind)
    size, ox, oy = 300, 150, 170
    P = lambda i, j, z=0: project(i, j, z, ox, oy)  # noqa: E731
    layer = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    dr = ImageDraw.Draw(layer)
    fw, fd = (w, d) if rot % 2 == 0 else (d, w)
    if kind in SPECIAL:
        special(kind, dr, P, fw, fd, rot)
    else:
        placed = []
        for p in parts:
            c = [turn(rot, w, d, p['u'], p['v']), turn(rot, w, d, p['u'] + p['w'], p['v'] + p['d'])]
            i0, i1 = sorted([c[0][0], c[1][0]])
            j0, j1 = sorted([c[0][1], c[1][1]])
            placed.append((i0, j0, i1, j1, p))

        def behind(a, b):
            eps = 1e-6
            # A part that ends below where another begins is under it, wherever they stand (legs under a tabletop's rods).
            if a[4]['z'] + a[4]['h'] <= b[4]['z'] + eps:
                return -1
            if b[4]['z'] + b[4]['h'] <= a[4]['z'] + eps:
                return 1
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
    ax, ay = P(*[(fw / 2, 0), (0, fd / 2), (fw / 2, fd), (fw, fd / 2)][rot]) if kind in WALL else P(fw / 2, fd / 2)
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
