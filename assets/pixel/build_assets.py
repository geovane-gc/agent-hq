"""Builds the pixel-art sprites of the Pixel view: avatars, furniture, the room shell and the view from the balcony, plus the atlas that locates them.

Needs Python 3 with Pillow (pip install pillow). Run from the repository root:

    python3 assets/pixel/build_assets.py --out apps/web/public/pixel

or `npm run pixel`. The output is deterministic, so unchanged art leaves no diff.

Conventions: 2:1 isometric, a tile is 64x32 px and TILE_M metres wide (common.py, apps/web/src/pixel/layout.ts);
i runs down-right (the game's x), j down-left (z), z straight up.
"""

import argparse
import json
import os

import avatars
import furniture
import room
import scenery

parser = argparse.ArgumentParser()
parser.add_argument('--out', default='apps/web/public/pixel')
out = os.path.abspath(parser.parse_args().out)
os.makedirs(out, exist_ok=True)

avatar_img, avatar_meta = avatars.build()
furniture_img, furniture_meta = furniture.build()
room_img, room_meta = room.build()
for name, img in [('avatars', avatar_img), ('furniture', furniture_img), ('room', room_img)]:
    img.save(os.path.join(out, f'{name}.png'), optimize=True)

scenery.skyline().save(os.path.join(out, 'skyline.png'), optimize=True)

with open(os.path.join(out, 'atlas.json'), 'w') as f:
    json.dump({'avatars': avatar_meta, 'furniture': furniture_meta, 'room': room_meta}, f, separators=(',', ':'))
    f.write('\n')
print(f'pixel assets written to {out}')
