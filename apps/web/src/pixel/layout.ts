// The Pixel view's floor plan: a pure function from the world to tiles, plus the isometric maths between tiles and
// screen pixels. Everything the game stores is in metres on the 3D floor plan (office3d/layout.ts); this is the one
// place that turns those into tiles.

import type { Floor, FloorTheme, ID, Snapshot } from '@agent-hq/protocol';
import { catalogItem } from '@agent-hq/protocol/catalog';
import { fixtures, floorPlan, windowSpots, type FloorPlan, type Rect } from '../office3d/layout.ts';
import { ART, type PixelKind } from './look.ts';

/** Metres per tile. Keep equal to TILE_M in assets/pixel/common.py: the sprites are fitted to it. */
export const TILE_M = 0.8;
/** Half a tile on screen (2:1 isometric). i runs down-right (the game's x), j down-left (z). */
export const HALF_W = 32;
export const HALF_H = 16;
/** Pixels of height per metre. */
export const PX_PER_M = 35;

/** Room around the floor diamond: above it for the walls and tall furniture, and the slab's edge below. */
const MARGIN = 24;
const HEADROOM = 160;
const SLAB = 16;

export type Quarter = 0 | 1 | 2 | 3;
export interface Size { i: number; j: number }
export interface Tile { i: number; j: number }

export interface PixelDesk {
  /** Slot on the floor: the nth staff agent (oldest first) sits at desk n. */
  index: number;
  agentId: ID | null;
  /** Centre of the desk. The agent sits behind it (towards -j). */
  i: number;
  j: number;
}

export interface PixelProp {
  id: ID;
  itemId: string;
  /** The sprite for it, or null: drawn as a plain box of its footprint. */
  kind: PixelKind | null;
  /** Centre of the footprint. */
  i: number;
  j: number;
  quarter: Quarter;
  color: string | null;
  /** Part of the room (the lounge, corner plants): not a decoration, so it can't be picked. */
  fixed: boolean;
}

export interface PixelFloor {
  plan: FloorPlan;
  size: Size;
  desks: PixelDesk[];
  decor: PixelProp[];
  /** Window centres along the right wall (i) and the left wall (j); none on glass walls. */
  windows: { right: number[]; left: number[] };
}

export const toTile = (plan: Rect, x: number, z: number): Tile => ({ i: (x - plan.minX) / TILE_M, j: (z - plan.minZ) / TILE_M });
export const toMeters = (plan: Rect, t: Tile): { x: number; z: number } => ({ x: plan.minX + t.i * TILE_M, z: plan.minZ + t.j * TILE_M });

const quarter = (turns: number) => (((turns % 4) + 4) % 4) as Quarter;

/** What the room has built in, drawn like decorations: the lounge and the corner plants (see office3d/layout.ts colliders). */
function fixedProps(plan: FloorPlan, theme: FloorTheme): Array<{ id: string; itemId: string; x: number; z: number }> {
  const f = fixtures(plan);
  const [lx, , lz] = f.lounge;
  return [
    ...(theme.lounge ? [
      { id: 'sofa', itemId: 'sofa', x: lx, z: lz - 0.95 },
      { id: 'table', itemId: 'coffee_table', x: lx, z: lz + 0.25 },
      { id: 'lamp', itemId: 'floor_lamp', x: lx - 1.45, z: lz - 1.1 },
    ] : []),
    ...(theme.plants ? f.plants.map((p, n) => ({ id: `plant${n}`, itemId: p.tall ? 'plant_tall' : 'plant', x: p.position[0], z: p.position[2] })) : []),
  ];
}

export function layoutPixelFloor(world: Snapshot, floor: Floor): PixelFloor {
  const plan = floorPlan(floor.desks);
  const staff = world.agents.filter((a) => a.floorId === floor.id && a.kind !== 'repo').sort((a, b) => a.createdAt - b.createdAt);
  const spots = floor.theme.wall === 'glass' ? { back: [], left: [] } : windowSpots(plan);
  return {
    plan,
    size: { i: Math.ceil((plan.maxX - plan.minX) / TILE_M), j: Math.ceil((plan.maxZ - plan.minZ) / TILE_M) },
    desks: plan.slots.map((slot) => ({ index: slot.index, agentId: staff[slot.index]?.id ?? null, ...toTile(plan, slot.position[0], slot.position[2]) })),
    decor: [
      ...fixedProps(plan, floor.theme).map((p) => ({ id: `fixed:${p.id}`, itemId: p.itemId, kind: ART[p.itemId] ?? null, ...toTile(plan, p.x, p.z), quarter: 0 as Quarter, color: null, fixed: true })),
      ...world.decor.filter((d) => d.floorId === floor.id && catalogItem(d.itemId)).map((d) => ({
        id: d.id, itemId: d.itemId, kind: ART[d.itemId] ?? null, ...toTile(plan, d.x, d.z), quarter: quarter(d.rotation), color: d.color, fixed: false,
      })),
    ],
    windows: {
      right: spots.back.map((x) => toTile(plan, x, plan.minZ).i),
      left: spots.left.map((z) => toTile(plan, plan.minX, z).j),
    },
  };
}

// ---------------------------------------------------------------- screen

export const sceneSize = (s: Size) => ({ w: (s.i + s.j) * HALF_W + MARGIN * 2, h: HEADROOM + (s.i + s.j) * HALF_H + SLAB + MARGIN });

/** Scene pixel of tile corner (i, j) at height z pixels. */
export function project(s: Size, i: number, j: number, z = 0): [number, number] {
  return [Math.round(MARGIN + s.j * HALF_W + (i - j) * HALF_W), Math.round(HEADROOM + (i + j) * HALF_H - z)];
}

/** The tile under a scene pixel, on the floor. */
export function unproject(s: Size, x: number, y: number): Tile {
  const u = (x - MARGIN - s.j * HALF_W) / HALF_W;
  const v = (y - HEADROOM) / HALF_H;
  return { i: (u + v) / 2, j: (v - u) / 2 };
}

/** Painter's order: what is nearer the viewer (larger i + j) is drawn later. Rugs lie under everything. */
export const depthOf = (i: number, j: number, flat = false) => (flat ? -1e6 : 0) + i + j;
