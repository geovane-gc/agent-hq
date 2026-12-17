import { useEffect, useRef } from 'react';
import type { FloorTheme } from '@agent-hq/protocol';
import type { LoadedAtlas } from './atlas.ts';
import { project, sceneSize, type PixelFloor } from './layout.ts';
import { DEFAULT_WALL_COLOR, FLOOR_LOOK } from './look.ts';

// The room around the world: floor, walls, windows and the slab's edge, painted once on a canvas from the atlas's pieces, in the
// floor's style: the planks tinted by the floor material, the walls by their finish and colour, the windows by their view.

const FLOORS = ['floor0', 'floor1', 'floor2', 'floor3'] as const;

const parse = (hex: string): [number, number, number] => [1, 3, 5].map((n) => parseInt(hex.slice(n, n + 2), 16)) as [number, number, number];

/** A piece of the room atlas as a canvas of its own. */
function cut(atlas: LoadedAtlas, name: string): HTMLCanvasElement {
  const [sx, sy, w, h] = atlas.room.pieces[name];
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  c.getContext('2d')!.drawImage(atlas.roomImage, sx, sy, w, h, 0, 0, w, h);
  return c;
}

/** Floor planks under a colour. */
function tintedFloor(piece: HTMLCanvasElement, color: string, alpha: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = piece.width;
  c.height = piece.height;
  const ctx = c.getContext('2d')!;
  ctx.drawImage(piece, 0, 0);
  ctx.globalCompositeOperation = 'source-atop';
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, c.width, c.height);
  return c;
}

/** A wall piece scaled colour by colour, from the default wall colour to the floor's. */
function scaledWall(piece: HTMLCanvasElement, color: string): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = piece.width;
  c.height = piece.height;
  const ctx = c.getContext('2d')!;
  ctx.drawImage(piece, 0, 0);
  const to = parse(color), from = parse(DEFAULT_WALL_COLOR);
  const image = ctx.getImageData(0, 0, c.width, c.height);
  for (let n = 0; n < image.data.length; n += 4) {
    for (let k = 0; k < 3; k++) image.data[n + k] = Math.min(255, Math.round((image.data[n + k] * to[k]) / from[k]));
  }
  ctx.putImageData(image, 0, 0);
  return c;
}

/** `open`: no wall on the left, as on the balcony, which has only its facade. */
export function Shell({ atlas, layout, theme, open }: { atlas: LoadedAtlas; layout: Pick<PixelFloor, 'size' | 'windows'>; theme: FloorTheme; open?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const size = layout.size;
  const scene = sceneSize(size);
  // The world changes all the time, the room around it rarely.
  const shell = `${size.i}x${size.j} ${layout.windows.right} ${layout.windows.left} ${theme.floor} ${theme.wall} ${theme.wallColor} ${theme.view} ${!!open}`;
  useEffect(() => {
    const ctx = canvas.current!.getContext('2d')!;
    ctx.clearRect(0, 0, scene.w, scene.h);
    ctx.imageSmoothingEnabled = false;
    const { wallHeight, windowTop, windowTiles } = atlas.room;
    const pieces = new Map<string, HTMLCanvasElement>();
    const piece = (name: string) => { let c = pieces.get(name); if (!c) { c = cut(atlas, name); pieces.set(name, c); } return c; };
    const put = (c: CanvasImageSource, [x, y]: [number, number]) => ctx.drawImage(c, x, y);

    const look = FLOOR_LOOK[theme.floor];
    const floorOf = (name: string, alt: boolean) => (look.alpha ? tintedFloor(piece(name), alt && look.alt ? look.alt : look.color, look.alpha) : piece(name));
    const floors = new Map<string, HTMLCanvasElement>();
    for (let j = 0; j < size.j; j++) {
      for (let i = 0; i < size.i; i++) {
        const [x, y] = project(size, i, j);
        const name = FLOORS[(i * 7 + j * 13) % FLOORS.length];
        const alt = (i + j) % 2 === 1;
        const k = `${name}${alt}`;
        let c = floors.get(k);
        if (!c) { c = floorOf(name, alt); floors.set(k, c); }
        put(c, [x - 32, y]);
      }
    }
    const finish = theme.wall;
    const wall = (name: string) => {
      const k = `${name}_${finish}`;
      let c = pieces.get(`tinted:${k}`);
      if (!c) {
        c = finish === 'glass' || theme.wallColor.toLowerCase() === DEFAULT_WALL_COLOR ? piece(k) : scaledWall(piece(k), theme.wallColor);
        pieces.set(`tinted:${k}`, c);
      }
      return c;
    };
    for (let i = 0; i < size.i; i++) put(wall(i === size.i - 1 ? 'wallRightEnd' : 'wallRight'), project(size, i, 0, wallHeight));
    if (!open) for (let j = 0; j < size.j; j++) put(wall(j === size.j - 1 ? 'wallLeftEnd' : 'wallLeft'), [project(size, 0, j + 1)[0], project(size, 0, j, wallHeight)[1]]);
    if (!open) put(piece('corner'), (([x, y]) => [x - 1, y] as [number, number])(project(size, 0, 0, wallHeight)));
    for (const c of layout.windows.right) put(piece(`windowRight_${theme.view}`), project(size, c - windowTiles / 2, 0, windowTop));
    if (!open) for (const c of layout.windows.left) put(piece(`windowLeft_${theme.view}`), [project(size, 0, c + windowTiles / 2)[0], project(size, 0, c - windowTiles / 2, windowTop)[1]]);
    for (let i = 0; i < size.i; i++) put(piece('slabLeft'), project(size, i, size.j));
    for (let j = 0; j < size.j; j++) put(piece('slabRight'), [project(size, size.i, j + 1)[0], project(size, size.i, j)[1]]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [atlas, shell]);
  return <canvas ref={canvas} className="px-shell" width={scene.w} height={scene.h} />;
}
