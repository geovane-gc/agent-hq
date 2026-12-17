// The Pixel view's floor plan: a pure function from the world to tiles, plus the isometric maths between tiles and
// screen pixels. Everything the game stores is in metres on the floor plan (floor/layout.ts); this is the one
// place that turns those into tiles.

import type { DeskStyle, Floor, FloorTheme, ID, Snapshot } from '@agent-hq/protocol';
import { BASIC_DESK, catalogItem, type CatalogItem } from '@agent-hq/protocol/catalog';
import { itemRect, type Pose } from '../floor/placement.ts';
import { balconyFront, fixtures, floorPlan, meetingRoom, windowSpots, type FloorPlan, type Rect } from '../floor/layout.ts';
import { ART, type PixelKind } from './look.ts';

/** Metres per tile. Keep equal to TILE_M in assets/pixel/common.py: the sprites are fitted to it. */
export const TILE_M = 0.8;
/** Half a tile on screen (2:1 isometric). i runs down-right (the game's x), j down-left (z). */
export const HALF_W = 32;
export const HALF_H = 16;
/** Pixels of height per metre. */
export const PX_PER_M = 35;

/** Where staff sit, from the desk's centre: the chair behind it, the agent's feet a little in front of the chair. */
export const CHAIR_J = -0.95;
export const AGENT_J = -0.85;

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
  /** How the desk is set up: its agent's upgrades, or the basic desk. */
  style: DeskStyle;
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

/** What clicking a piece of the room does. */
export type RoomAction = 'board' | 'terminal' | 'elevator' | 'easel' | 'screen' | 'meeting-board';

/** A piece of the room itself (not a decoration): the boss desk, the boards, the elevator, the meeting room's table and screen. */
export interface RoomPiece {
  id: string;
  kind: PixelKind;
  /** Centre of the footprint; for a wall item, the middle of its edge on the wall. */
  i: number;
  j: number;
  quarter: Quarter;
  action?: RoomAction;
  /** Hangs on a wall: drawn behind everything. */
  wall?: true;
}

/** A partition of the open plan: glass (full height, see-through) or a low sill (the overview cuts the near walls down). */
export interface Partition { i0: number; j0: number; i1: number; j1: number; glass: boolean }

export interface PixelFloor {
  plan: FloorPlan;
  size: Size;
  desks: PixelDesk[];
  /** The floor under each pod of desks, its chairs and staff. */
  pods: TileRect[];
  decor: PixelProp[];
  /** Window centres along the right wall (i) and the left wall (j); none on glass walls. */
  windows: { right: number[]; left: number[] };
  /** The boss room and the meeting room (their floors, for the carpets). */
  rooms: { boss: TileRect; meeting: TileRect };
  pieces: RoomPiece[];
  partitions: Partition[];
  /** The sliding door out to the balcony, along the front edge (tiles in i), and the tile in front of it. */
  door: { i0: number; i1: number; tile: Tile };
  /** Where you arrive, and where the others are parked: the boss behind the executive desk, the rest by the elevator. */
  spawn: Tile;
  bossSeat: Tile;
  lobby: (index: number) => Tile;
  /** Walkable tiles: 1 where something stands (row j, column i). */
  blocked: Uint8Array;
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

/** What the room has built in, drawn like decorations: the lounge and the corner plants (see floor/layout.ts colliders). */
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

/** Where a floor's easel stands: by the task board, or, on a floor too narrow for it, in the open space right of the desks. */
function easelSpot(plan: FloorPlan): { x: number; z: number } {
  const f = fixtures(plan);
  const x = f.whiteboard[0] + 2.7;
  return x + 1.0 < f.elevator[0] - 0.95 ? { x, z: plan.minZ + 1.0 } : { x: plan.maxX - 1.7, z: (plan.minZ + plan.maxZ) / 2 + 1.0 };
}

/** The footprints of the room's own pieces, in metres (assets/pixel/furniture.py): width along i and depth along j at quarter 0. */
const PIECE_M: Partial<Record<PixelKind, [number, number]>> = { boss_desk: [2.2, 1.05], chair: [0.56, 0.56], meeting_table: [1.9, 1.9], easel: [1.7, 0.66] };

const tilesOf = (m: number) => m / TILE_M;
const around = (i: number, j: number, hi: number, hj: number): TileRect => ({ i0: i - hi, j0: j - hj, i1: i + hi, j1: j + hj });
const line = (i0: number, j0: number, i1: number, j1: number, glass: boolean): Partition => ({ i0, j0, i1, j1, glass });

/** The tile a thing may not be walked through: a prop's footprint, turned by its quarter. */
function footprint(kind: PixelKind, i: number, j: number, quarter: Quarter): TileRect {
  const [w, d] = PIECE_M[kind]!;
  const [hi, hj] = quarter % 2 ? [tilesOf(d) / 2, tilesOf(w) / 2] : [tilesOf(w) / 2, tilesOf(d) / 2];
  return around(i, j, hi, hj);
}

/** A tile is blocked when a footprint covers more than a sliver of it (the tile, shrunk a fifth on each side, meets the footprint). */
function blockedTiles(size: Size, rects: TileRect[]): Uint8Array {
  const out = new Uint8Array(size.i * size.j);
  for (const r of rects) {
    for (let j = Math.max(0, Math.floor(r.j0 - 0.8)); j < Math.min(size.j, Math.ceil(r.j1 + 0.2)); j++) {
      for (let i = Math.max(0, Math.floor(r.i0 - 0.8)); i < Math.min(size.i, Math.ceil(r.i1 + 0.2)); i++) {
        if (i + 0.8 > r.i0 && i + 0.2 < r.i1 && j + 0.8 > r.j0 && j + 0.2 < r.j1) out[j * size.i + i] = 1;
      }
    }
  }
  return out;
}

export function layoutPixelFloor(world: Snapshot, floor: Floor): PixelFloor {
  const plan = floorPlan(floor.desks);
  const staff = world.agents.filter((a) => a.floorId === floor.id && a.kind !== 'repo').sort((a, b) => a.createdAt - b.createdAt);
  const spots = floor.theme.wall === 'glass' ? { back: [], left: [] } : windowSpots(plan);
  const setups = new Map(world.desks.map((d) => [d.agentId, d.style]));
  const desks = deskTiles(plan).map((d) => ({ ...d, agentId: staff[d.index]?.id ?? null, style: setups.get(staff[d.index]?.id ?? '') ?? BASIC_DESK }));
  // A pod covers its desks, the chairs behind them (towards -j) and the staff in the chairs.
  const pods = desks.filter((d) => d.index % 2 === 0).map((d) => {
    const mate = desks[d.index + 1];
    return { i0: d.i - 1.15, j0: d.j - 1.55, i1: (mate?.i ?? d.i) + 1.15, j1: d.j + 0.65 };
  });
  const fixed = fixedProps(plan, floor.theme);
  const placed = world.decor.filter((d) => d.floorId === floor.id && catalogItem(d.itemId));
  const size = { i: Math.ceil((plan.maxX - plan.minX) / TILE_M), j: Math.ceil((plan.maxZ - plan.minZ) / TILE_M) };
  const decor: PixelProp[] = [
    ...fixed.map((p) => ({ id: `fixed:${p.id}`, itemId: p.itemId, kind: ART[p.itemId] ?? null, ...toTile(plan, p.x, p.z), quarter: 0 as Quarter, color: null, fixed: true })),
    ...placed.map((d) => ({
      id: d.id, itemId: d.itemId, kind: ART[d.itemId] ?? null, ...toTile(plan, d.x, d.z), quarter: quarter(d.rotation), color: d.color, fixed: false,
    })),
  ];

  // ---- the room's own pieces: the boss room and the meeting room, the boards, the elevator, the way out to the balcony
  const f = fixtures(plan);
  const meeting = meetingRoom(plan);
  const tile = (x: number, z: number) => toTile(plan, x, z);
  const bossRoom = roomRect(plan, plan.boss);
  const meetingRoomTiles = roomRect(plan, meeting);
  // The executive desk: turned to face the door (+i), the boss's chair on its -i side.
  const desk = tile(f.bossDesk[0] + 0.55, f.bossDesk[2]);
  const seat = tile(f.bossSeat[0], f.bossSeat[2]);
  const easel = easelSpot(plan);
  const wallEnd = meetingRoomTiles.j1;
  const pieces: RoomPiece[] = [
    { id: 'boss-desk', kind: 'boss_desk', ...desk, quarter: 1, action: 'terminal' },
    { id: 'boss-chair', kind: 'chair', ...seat, quarter: 1 },
    { id: 'task-board', kind: 'task_board', i: tile(f.whiteboard[0], 0).i, j: 0, quarter: 0, action: 'board', wall: true },
    { id: 'elevator', kind: 'elevator', i: tile(f.elevator[0], 0).i, j: 0, quarter: 0, action: 'elevator', wall: true },
    { id: 'easel', kind: 'easel', ...tile(easel.x, easel.z), quarter: 0, action: 'easel' },
    { id: 'meeting-table', kind: 'meeting_table', ...tile(meeting.center[0], meeting.center[2]), quarter: 0 },
    // On the meeting room's wall (the near partitions are cut down): the whiteboard by the partition, the shared screen beyond it.
    { id: 'meeting-board', kind: 'wall_board', i: 0, j: meetingRoomTiles.j0 + 0.2 + 1.5, quarter: 1, action: 'meeting-board', wall: true },
    { id: 'meeting-screen', kind: 'wall_screen', i: 0, j: wallEnd - 0.2 - 1.75, quarter: 1, action: 'screen', wall: true },
  ];
  const lamp = tile(f.bossLamp[0], f.bossLamp[2]);
  const plant = tile(f.bossPlant[0], f.bossPlant[2]);
  decor.push(
    { id: 'fixed:boss-plant', itemId: 'plant_tall', kind: ART.plant_tall ?? null, ...plant, quarter: 0, color: null, fixed: true },
    { id: 'fixed:boss-lamp', itemId: 'floor_lamp', kind: ART.floor_lamp ?? null, ...lamp, quarter: 0, color: null, fixed: true },
  );

  const bossGlass = tile(plan.boss.maxX, plan.minZ).i;
  const bossDoorJ = tile(plan.boss.maxX, plan.boss.maxZ - 1.4).j;
  const meetingDoor = { j0: tile(meeting.maxX, meeting.door.minZ).j, j1: tile(meeting.maxX, meeting.door.maxZ).j };
  const partitions: Partition[] = [
    line(bossGlass, 0, bossGlass, bossDoorJ, true),
    line(0, bossRoom.j1, bossGlass, bossRoom.j1, false),
    line(bossGlass, meetingRoomTiles.j0, bossGlass, meetingDoor.j0, false),
    line(bossGlass, meetingDoor.j1, bossGlass, meetingRoomTiles.j1, false),
    ...(meeting.frontWall ? [line(0, meetingRoomTiles.j1, bossGlass, meetingRoomTiles.j1, false)] : []),
  ];
  const wallRects = partitions.map((p) => ({ i0: p.i0 - 0.12, j0: p.j0 - 0.12, i1: p.i1 + 0.12, j1: p.j1 + 0.12 }));
  const door = balconyFront(plan).door;
  const doorTiles = { i0: tile(door.minX, 0).i, i1: tile(door.maxX, 0).i };

  const solids: TileRect[] = [
    ...pods,
    ...decor.flatMap((p) => { const e = catalogItem(p.itemId); return e && e.mount === 'floor' ? [footprintOf(e, p)] : []; }),
    ...pieces.filter((p) => !p.wall && PIECE_M[p.kind]).map((p) => (p.kind === 'meeting_table' ? around(p.i, p.j, 1.2, 1.2) : footprint(p.kind, p.i, p.j, p.quarter))),
    ...wallRects,
  ];
  const lobby = (n: number) => tile(f.lobby(n)[0], f.lobby(n)[2]);
  return {
    plan,
    size,
    desks,
    pods,
    decor,
    windows: {
      right: spots.back.map((x) => toTile(plan, x, plan.minZ).i),
      left: spots.left.map((z) => toTile(plan, plan.minX, z).j),
    },
    rooms: { boss: bossRoom, meeting: meetingRoomTiles },
    pieces,
    partitions,
    door: { ...doorTiles, tile: { i: Math.floor((doorTiles.i0 + doorTiles.i1) / 2), j: size.j - 1 } },
    spawn: tile(f.spawn[0], f.spawn[2]),
    bossSeat: seat,
    lobby,
    blocked: blockedTiles(size, solids),
  };
}

const roomRect = (plan: Rect, r: Rect): TileRect => { const a = toTile(plan, r.minX, r.minZ); const b = toTile(plan, r.maxX, r.maxZ); return { i0: a.i, j0: a.j, i1: b.i, j1: b.j }; };

/** A decoration's footprint in tiles, turned by its quarter. */
function footprintOf(entry: CatalogItem, p: PixelProp): TileRect {
  const [w, d] = entry.footprint;
  const [hi, hj] = p.quarter % 2 ? [tilesOf(d) / 2, tilesOf(w) / 2] : [tilesOf(w) / 2, tilesOf(d) / 2];
  return around(p.i, p.j, hi, hj);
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
