// How the Pixel view draws things: two tables, so a new status or catalog item is a row, not a branch.

import type { AgentStatus, ChairModel, DeskItem, DeskModel, FloorMaterial, LightingPreset } from '@agent-hq/protocol';

/** Sprites in the furniture atlas (assets/pixel/furniture.py). The desk and the chair belong to staff, not the catalog. */
export type PixelKind =
  | 'sofa' | 'table' | 'lamp' | 'arcade' | 'desk' | 'shelf' | 'cooler' | 'ficus' | 'plant' | 'chair'
  | 'armchair' | 'side_table' | 'bench' | 'beanbag' | 'meeting_table' | 'cabinet' | 'cactus' | 'planter' | 'palm' | 'hanging_plant'
  | 'arc_lamp' | 'table_lamp' | 'neon_sign' | 'wall_sconce' | 'poster' | 'painting' | 'clock' | 'wall_shelf' | 'world_map' | 'corkboard'
  | 'rug_round' | 'rug_rect' | 'rug_runner' | 'rug_grass' | 'server_rack' | 'tv_stand' | 'printer' | 'vending' | 'coffee_machine'
  | 'ping_pong' | 'foosball' | 'aquarium' | 'duck' | 'trophy' | 'dartboard'
  // What the room and the campus have that the catalog does not.
  | 'boss_desk' | 'task_board' | 'elevator' | 'easel' | 'wall_board' | 'wall_screen' | 'tree' | 'tree_round' | 'fountain'
  // A desk's style in layers, each drawn on the desk's footprint: the finish, the chair, the monitors and what stands on the desk.
  | 'desk_walnut' | 'desk_white' | 'desk_black' | 'chair_gaming' | 'chair_executive' | 'monitors_1' | 'monitors_2' | 'monitors_3'
  | 'desk_lamp' | 'desk_plant' | 'desk_books' | 'desk_photo' | 'desk_figure' | 'desk_stationery' | 'desk_mug';

/** The pixel art of every catalog item (scripts/smoke.mjs checks that none is missing). An id with none is drawn as a plain box of its footprint, in its colour. */
export const ART: Readonly<Record<string, PixelKind | undefined>> = {
  sofa: 'sofa',
  armchair: 'armchair',
  coffee_table: 'table',
  bookshelf: 'shelf',
  side_table: 'side_table',
  bench: 'bench',
  beanbag: 'beanbag',
  meeting_table: 'meeting_table',
  cabinet: 'cabinet',
  plant: 'plant',
  plant_tall: 'ficus',
  cactus: 'cactus',
  planter: 'planter',
  palm: 'palm',
  hanging_plant: 'hanging_plant',
  floor_lamp: 'lamp',
  arc_lamp: 'arc_lamp',
  table_lamp: 'table_lamp',
  neon_sign: 'neon_sign',
  wall_sconce: 'wall_sconce',
  poster: 'poster',
  painting: 'painting',
  clock: 'clock',
  wall_shelf: 'wall_shelf',
  world_map: 'world_map',
  corkboard: 'corkboard',
  rug_round: 'rug_round',
  rug_rect: 'rug_rect',
  rug_runner: 'rug_runner',
  rug_grass: 'rug_grass',
  server_rack: 'server_rack',
  tv_stand: 'tv_stand',
  printer: 'printer',
  vending: 'vending',
  water_cooler: 'cooler',
  coffee_machine: 'coffee_machine',
  ping_pong: 'ping_pong',
  foosball: 'foosball',
  arcade: 'arcade',
  aquarium: 'aquarium',
  duck: 'duck',
  trophy: 'trophy',
  dartboard: 'dartboard',
};

/** Animation of an avatar's sprite sheet (pixel.css): typing, waving for attention, head in hands, or just sitting. */
export type Pose = 'type' | 'wave' | 'err' | 'idle';

/** What an agent's status looks like: its pose, and the bubble (and desk light) beside it. */
export const STATUS_LOOK: Readonly<Record<AgentStatus, { pose: Pose; glyph: string; color: string; dim?: true }>> = {
  working: { pose: 'type', glyph: '...', color: '#8fe39a' },
  awaiting_approval: { pose: 'wave', glyph: '!', color: '#ffd23f' },
  error: { pose: 'err', glyph: 'x', color: '#ff7b70' },
  idle: { pose: 'idle', glyph: 'z', color: '#c9ccd4' },
  offline: { pose: 'idle', glyph: '-', color: '#8a8f9c', dim: true },
};

/**
 * How a floor's style looks in pixels. The default style (oak planks, paint in #e9e4da, daylight) is the art as drawn;
 * the rest tints it: a floor colour over the planks, the wall colour scaled from the default, a colour multiplied over the room.
 */
export const DEFAULT_WALL_COLOR = '#e9e4da';
export const FLOOR_LOOK: Readonly<Record<FloorMaterial, { color: string; alpha: number; alt?: string }>> = {
  wood: { color: '#c99a62', alpha: 0 },
  wood_light: { color: '#e3cfae', alpha: 0.6 },
  wood_dark: { color: '#6b4a33', alpha: 0.65 },
  herringbone: { color: '#b98a5e', alpha: 0.4 },
  carpet: { color: '#3d5a8a', alpha: 0.9 },
  carpet_gray: { color: '#6d7480', alpha: 0.9 },
  concrete: { color: '#9aa0a6', alpha: 0.92 },
  tiles: { color: '#e8ecef', alpha: 0.92 },
  checker: { color: '#2b2b33', alpha: 0.95, alt: '#d8d8de' },
  terrazzo: { color: '#d8d2c6', alpha: 0.88 },
};
/** Multiplied over the whole room: what the light does to it. */
export const LIGHT_LOOK: Readonly<Record<LightingPreset, string | null>> = {
  daylight: null,
  warm: '#ffe0b8',
  cool: '#d4e4ff',
  evening: '#e0a58a',
  night: '#6f7bb8',
};

/** The sprite of each desk finish and chair (assets/pixel/furniture.py). */
export const DESK_ART: Readonly<Record<DeskModel, PixelKind>> = { classic: 'desk', walnut: 'desk_walnut', white: 'desk_white', black: 'desk_black' };
export const CHAIR_ART: Readonly<Record<ChairModel, PixelKind>> = { office: 'chair', gaming: 'chair_gaming', executive: 'chair_executive' };
export const MONITOR_ART: Readonly<Record<1 | 2 | 3, PixelKind>> = { 1: 'monitors_1', 2: 'monitors_2', 3: 'monitors_3' };
/** What stands on a desk, drawn in this order: the back of the desk first. */
export const TRINKET_ART: Readonly<Record<DeskItem, PixelKind>> = {
  lamp: 'desk_lamp', plant: 'desk_plant', books: 'desk_books', photo: 'desk_photo', figure: 'desk_figure', stationery: 'desk_stationery', mug: 'desk_mug',
};
