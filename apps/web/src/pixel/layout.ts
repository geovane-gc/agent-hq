// The Pixel view's floor plan: a pure function from the world to tiles, plus the isometric maths between tiles and
// screen pixels. Everything the game stores is in metres on the 3D floor plan (office3d/layout.ts); this is the one
// place that turns those into tiles.

import type { Floor, FloorTheme, ID, Snapshot } from '@agent-hq/protocol';
import { catalogItem, type CatalogItem } from '@agent-hq/protocol/catalog';
import { itemRect, type Pose } from '../office3d/decor/placement.ts';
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
/** Pixels above the floor that the tallest things (staff at their desks, trees, racks) reach: the framing leaves room for them. */
const TALLEST = 80;
/** Half the distance between the two desks of a pod, in tiles: they stand side by side, a hand's width apart. */
const POD_HALF = 0.85;

export type Quarter = 0 | 1 | 2 | 3;
export interface Size { i: number; j: number }
export interface Tile { i: number; j: number }

/** A footprint in tiles. */
export interface TileRect { i0: number; j0: number; i1: number; j1: number }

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
  /** The floor under each pod of desks, its chairs and staff. */
  pods: TileRect[];
  decor: PixelProp[];
  /** What the room is lived in: the pods, the lounge and the decorations, without the corner plants and the empty floor around them. */
  occupied: TileRect;
  /** Window centres along the right wall (i) and the left wall (j); none on glass walls. */
  windows: { right: number[]; left: number[] };
}

export const toTile = (plan: Rect, x: number, z: number): Tile => ({ i: (x - plan.minX) / TILE_M, j: (z - plan.minZ) / TILE_M });
export const toMeters = (plan: Rect, t: Tile): { x: number; z: number } => ({ x: plan.minX + t.i * TILE_M, z: plan.minZ + t.j * TILE_M });

const quarter = (turns: number) => (((turns % 4) + 4) % 4) as Quarter;

/** What an item covers on the floor, in tiles. */
export function tileRect(plan: Rect, entry: CatalogItem, pose: Pose): TileRect {
  const r = itemRect(entry, pose);
  const a = toTile(plan, r.minX, r.minZ);
  const b = toTile(plan, r.maxX, r.maxZ);
  return { i0: a.i, j0: a.j, i1: b.i, j1: b.j };
}

const union = (rects: TileRect[]): TileRect => ({
  i0: Math.min(...rects.map((r) => r.i0)), j0: Math.min(...rects.map((r) => r.j0)), i1: Math.max(...rects.map((r) => r.i1)), j1: Math.max(...rects.map((r) => r.j1)),
});

/** What the room has built in, drawn like decorations: the lounge and the corner plants (see office3d/layout.ts colliders). */
function fixedProps(plan: FloorPlan, theme: FloorTheme): Array<{ id: string; itemId: string; x: number; z: number; corner?: true }> {
  const f = fixtures(plan);
  const [lx, , lz] = f.lounge;
  return [
    ...(theme.lounge ? [
      { id: 'sofa', itemId: 'sofa', x: lx, z: lz - 0.95 },
      { id: 'table', itemId: 'coffee_table', x: lx, z: lz + 0.25 },
      { id: 'lamp', itemId: 'floor_lamp', x: lx - 1.45, z: lz - 1.1 },
    ] : []),
    ...(theme.plants ? f.plants.map((p, n) => ({ id: `plant${n}`, itemId: p.tall ? 'plant_tall' : 'plant', x: p.position[0], z: p.position[2], corner: true as const })) : []),
  ];
}

/** Where the desks stand: the two desks of a pod pulled together around the pod's centre, the others where the 3D floor puts them. */
function deskTiles(plan: FloorPlan): Array<{ index: number; i: number; j: number }> {
  return plan.slots.map((slot) => {
    const own = toTile(plan, slot.position[0], slot.position[2]);
    const mate = plan.slots[slot.index ^ 1];
    if (!mate) return { index: slot.index, ...own };
    const centre = toTile(plan, (slot.position[0] + mate.position[0]) / 2, slot.position[2]);
    return { index: slot.index, i: centre.i + (slot.index % 2 ? POD_HALF : -POD_HALF), j: centre.j };
  });
}

export function layoutPixelFloor(world: Snapshot, floor: Floor): PixelFloor {
  const plan = floorPlan(floor.desks);
  const staff = world.agents.filter((a) => a.floorId === floor.id && a.kind !== 'repo').sort((a, b) => a.createdAt - b.createdAt);
  const spots = floor.theme.wall === 'glass' ? { back: [], left: [] } : windowSpots(plan);
  const desks = deskTiles(plan).map((d) => ({ ...d, agentId: staff[d.index]?.id ?? null }));
  // A pod covers its desks, the chairs behind them (towards -j) and the staff in the chairs.
  const pods = desks.filter((d) => d.index % 2 === 0).map((d) => {
    const mate = desks[d.index + 1];
    return { i0: d.i - 1.15, j0: d.j - 1.55, i1: (mate?.i ?? d.i) + 1.15, j1: d.j + 0.65 };
  });
  const fixed = fixedProps(plan, floor.theme);
  const placed = world.decor.filter((d) => d.floorId === floor.id && catalogItem(d.itemId));
  const footprint = (itemId: string, pose: Pose) => tileRect(plan, catalogItem(itemId)!, pose);
  return {
    plan,
    size: { i: Math.ceil((plan.maxX - plan.minX) / TILE_M), j: Math.ceil((plan.maxZ - plan.minZ) / TILE_M) },
    desks,
    pods,
    decor: [
      ...fixed.map((p) => ({ id: `fixed:${p.id}`, itemId: p.itemId, kind: ART[p.itemId] ?? null, ...toTile(plan, p.x, p.z), quarter: 0 as Quarter, color: null, fixed: true })),
      ...placed.map((d) => ({
        id: d.id, itemId: d.itemId, kind: ART[d.itemId] ?? null, ...toTile(plan, d.x, d.z), quarter: quarter(d.rotation), color: d.color, fixed: false,
      })),
    ],
    occupied: union([
      ...pods,
      ...fixed.filter((p) => !p.corner).map((p) => footprint(p.itemId, { x: p.x, z: p.z, rotation: 0 })),
      ...placed.map((d) => footprint(d.itemId, d)),
    ]),
    windows: {
      right: spots.back.map((x) => toTile(plan, x, plan.minZ).i),
      left: spots.left.map((z) => toTile(plan, plan.minX, z).j),
    },
  };
}

// ---------------------------------------------------------------- screen

export const sceneSize = (s: Size) => ({ w: (s.i + s.j) * HALF_W + MARGIN * 2, h: HEADROOM + (s.i + s.j) * HALF_H + SLAB + MARGIN });

/** The scene pixels that show `r` in full, with the staff and furniture standing on it. */
export function sceneBox(s: Size, r: TileRect): { x: number; y: number; w: number; h: number } {
  const left = project(s, r.i0, r.j1)[0];
  const right = project(s, r.i1, r.j0)[0];
  const top = project(s, r.i0, r.j0, TALLEST)[1];
  const bottom = project(s, r.i1, r.j1)[1];
  return { x: left, y: top, w: right - left, h: bottom - top };
}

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
