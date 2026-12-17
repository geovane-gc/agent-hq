// The balcony in tiles: a deck outside the front wall, hot desks along the facade for the repo agents that are summoned, and the
// railing where the rest smoke. Pure, like layout.ts. A desk or a smoking spot belongs to a crew member by its index.

import { AGENT_J, type Size } from './layout.ts';
import type { Point } from './walk.ts';

export const DECK_W = 12;
/** Desks along the facade per row, nearest the door first, and smoking spots along the railing per line. */
const DESK_COLUMNS = [8.3, 3.7, 10.5, 1.5];
const SPOTS_PER_LINE = 7;
const DESK_ROW = 2.8;

export interface Hot { index: number; i: number; j: number }

export interface BalconyLayout {
  size: Size;
  desks: Hot[];
  spots: Point[];
  benches: Point[];
  /** The sliding door in the facade (the back wall), over these tiles in i. */
  door: { i0: number; i1: number };
  windows: { right: number[]; left: number[] };
  blocked: Uint8Array;
}

const deskJ = (row: number) => 1.35 + DESK_ROW * row;

export function layoutBalcony(crew: number): BalconyLayout {
  const rows = Math.ceil(crew / DESK_COLUMNS.length);
  const lines = Math.ceil(crew / SPOTS_PER_LINE);
  const lastFront = crew ? deskJ(rows - 1) + 0.5 : 1;
  const firstLine = lastFront + 1.9;
  const D = Math.max(6, Math.ceil(firstLine + 0.8 * Math.max(0, lines - 1) + 1.2));
  const size = { i: DECK_W, j: D };
  const desks = Array.from({ length: crew }, (_, n) => ({ index: n, i: DESK_COLUMNS[n % DESK_COLUMNS.length], j: deskJ(Math.floor(n / DESK_COLUMNS.length)) }));
  const spots = Array.from({ length: crew }, (_, n) => ({ i: 1.2 + 1.6 * (n % SPOTS_PER_LINE) + (Math.floor(n / SPOTS_PER_LINE) % 2) * 0.8, j: firstLine + 0.8 * Math.floor(n / SPOTS_PER_LINE) }));
  const benches = crew ? [] : [{ i: 3.2, j: D - 0.8 }, { i: 8.8, j: D - 0.8 }];
  const blocked = new Uint8Array(size.i * size.j);
  const block = (i: number, j: number, hi: number, hj: number) => {
    for (let tj = 0; tj < size.j; tj++) for (let ti = 0; ti < size.i; ti++) if (ti + 0.8 > i - hi && ti + 0.2 < i + hi && tj + 0.8 > j - hj && tj + 0.2 < j + hj) blocked[tj * size.i + ti] = 1;
  };
  for (const d of desks) block(d.i, d.j, 0.8, 0.4);
  for (const b of benches) block(b.i, b.j, 1, 0.3);
  return { size, desks, spots, benches, door: { i0: 5, i1: 7 }, windows: { right: [2.4, 9.6], left: [] }, blocked };
}

/** Where a crew member sits at its desk: in the chair behind it. */
export const chairOf = (d: Hot): Point => ({ i: d.i, j: d.j + AGENT_J });
