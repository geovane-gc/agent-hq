"""What lies beyond the balcony: a night sky over a skyline, one image the game places behind the deck."""

import random

from PIL import Image, ImageDraw

from common import hexc

WIDTH, HEIGHT = 760, 520


def skyline():
    im = Image.new('RGBA', (WIDTH, HEIGHT), (0, 0, 0, 255))
    dr = ImageDraw.Draw(im)
    for y in range(HEIGHT):
        t = y / HEIGHT
        dr.line([(0, y), (WIDTH, y)], fill=(round(22 + 30 * t), round(24 + 20 * t), round(60 + 40 * t), 255))
    rnd = random.Random(11)
    for _ in range(90):
        dr.point([(rnd.randint(0, WIDTH - 1), rnd.randint(0, 260))], fill=(255, 255, 230, 255))
    dr.ellipse([620, 40, 656, 76], fill=hexc('#fff6c8'))
    dr.ellipse([632, 36, 664, 70], fill=(28, 30, 70, 255))
    for k in range(27):
        x = k * 30 - 10
        h = rnd.randint(110, 330)
        dr.rectangle([x, HEIGHT - h, x + 28, HEIGHT], fill=hexc(rnd.choice(['#2f3a78', '#2a336b', '#36428a'])))
        for w in range(int(h / 14) * 3):
            if rnd.random() < 0.45:
                wx, wy = x + 4 + (w % 3) * 8, HEIGHT - h + 8 + (w // 3) * 14
                dr.rectangle([wx, wy, wx + 2, wy + 3], fill=hexc('#ffd86b'))
    return im
