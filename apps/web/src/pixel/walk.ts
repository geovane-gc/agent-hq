// Walking in the Pixel view: paths over the floor's tiles around whatever stands on them, and the steps along a path.
// Pure, so the same maths gives the avatar its route and the voice its distances (a tile is TILE_M metres, see layout.ts).

import type { Size, Tile } from './layout.ts';

export interface Grid { size: Size; blocked: Uint8Array }
export interface Point { i: number; j: number }

export const inside = (g: Grid, i: number, j: number) => i >= 0 && j >= 0 && i < g.size.i && j < g.size.j;
export const isFree = (g: Grid, i: number, j: number) => inside(g, i, j) && !g.blocked[j * g.size.i + i];

/** The tile under a point. */
export const tileAt = (p: Point): Tile => ({ i: Math.floor(p.i), j: Math.floor(p.j) });
/** The middle of a tile. */
export const centreOf = (t: Tile): Point => ({ i: t.i + 0.5, j: t.j + 0.5 });

/** The free tile nearest to `t` (itself when free), or null when the floor has none. */
export function nearestFree(g: Grid, t: Tile): Tile | null {
  let best: Tile | null = null;
  let bestD = Infinity;
  for (let j = 0; j < g.size.j; j++) {
    for (let i = 0; i < g.size.i; i++) {
      const d = Math.hypot(i - t.i, j - t.j);
      if (d < bestD && isFree(g, i, j)) { best = { i, j }; bestD = d; }
    }
  }
  return best;
}

const MOVES: Array<[number, number]> = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

/**
 * The shortest walk between two free tiles, the tiles' centres in order, `from` left out (A*, eight directions, a diagonal
 * never cuts a blocked corner). Empty when `to` cannot be reached.
 */
export function findPath(g: Grid, from: Tile, to: Tile): Point[] {
  if (!isFree(g, to.i, to.j) || !isFree(g, from.i, from.j)) return [];
  const key = (i: number, j: number) => j * g.size.i + i;
  const cost = new Map<number, number>([[key(from.i, from.j), 0]]);
  const came = new Map<number, number>();
  const open: Array<{ i: number; j: number; f: number }> = [{ ...from, f: 0 }];
  const h = (i: number, j: number) => { const dx = Math.abs(i - to.i), dy = Math.abs(j - to.j); return Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy); };
  while (open.length) {
    let k = 0;
    for (let n = 1; n < open.length; n++) if (open[n].f < open[k].f) k = n;
    const cur = open.splice(k, 1)[0];
    if (cur.i === to.i && cur.j === to.j) {
      const out: Point[] = [];
      for (let at = key(cur.i, cur.j); at !== key(from.i, from.j); at = came.get(at)!) out.unshift(centreOf({ i: at % g.size.i, j: Math.floor(at / g.size.i) }));
      return out;
    }
    for (const [di, dj] of MOVES) {
      const i = cur.i + di, j = cur.j + dj;
      if (!isFree(g, i, j)) continue;
      if (di && dj && !(isFree(g, cur.i + di, cur.j) && isFree(g, cur.i, cur.j + dj))) continue;
      const c = cost.get(key(cur.i, cur.j))! + (di && dj ? Math.SQRT2 : 1);
      if (c >= (cost.get(key(i, j)) ?? Infinity)) continue;
      cost.set(key(i, j), c);
      came.set(key(i, j), key(cur.i, cur.j));
      open.push({ i, j, f: c + h(i, j) });
    }
  }
  return [];
}

/** Walks `distance` tiles along `path` from `at`: where that ends, what is left of the path and the way it went last. */
export function advance(at: Point, path: Point[], distance: number): { at: Point; path: Point[]; heading: Point | null } {
  let here = at;
  let left = distance;
  let heading: Point | null = null;
  let n = 0;
  while (n < path.length && left > 0) {
    const di = path[n].i - here.i, dj = path[n].j - here.j;
    const d = Math.hypot(di, dj);
    if (d <= left) {
      if (d > 1e-9) heading = { i: di / d, j: dj / d };
      here = path[n];
      left -= d;
      n++;
    } else {
      here = { i: here.i + (di / d) * left, j: here.j + (dj / d) * left };
      heading = { i: di / d, j: dj / d };
      left = 0;
    }
  }
  return { at: here, path: path.slice(n), heading };
}

/** The game's yaw for a heading, as the first-person view sent it (a character faces -z at yaw 0: yaw = atan2(-x, -z)). */
export const yawOf = (h: Point) => Math.atan2(-h.i, -h.j);
/** The heading of a yaw. */
export const headingOf = (yaw: number): Point => ({ i: -Math.sin(yaw), j: -Math.cos(yaw) });

/** Which frames show a heading: the sheet faces down-left (front) and up-right (back); the other two are their mirror images. */
export function facing(h: Point): { back: boolean; mirror: boolean } {
  const back = h.i + h.j < 0;
  const right = h.i - h.j;
  return { back, mirror: back ? right < 0 : right > 0 };
}
