// How the Pixel view draws things: two tables, so a new status or catalog item is a row, not a branch.

import type { AgentStatus } from '@agent-hq/protocol';

/** Sprites in the furniture atlas (assets/pixel/furniture.py). The desk and the chair belong to staff, not the catalog. */
export type PixelKind =
  | 'sofa' | 'table' | 'lamp' | 'arcade' | 'desk' | 'shelf' | 'cooler' | 'ficus' | 'plant' | 'chair'
  | 'armchair' | 'side_table' | 'bench' | 'beanbag' | 'meeting_table' | 'cabinet' | 'cactus' | 'planter' | 'palm' | 'hanging_plant'
  | 'arc_lamp' | 'table_lamp' | 'neon_sign' | 'wall_sconce' | 'poster' | 'painting' | 'clock' | 'wall_shelf' | 'world_map' | 'corkboard'
  | 'rug_round' | 'rug_rect' | 'rug_runner' | 'rug_grass' | 'server_rack' | 'tv_stand' | 'printer' | 'vending' | 'coffee_machine'
  | 'ping_pong' | 'foosball' | 'aquarium' | 'duck' | 'trophy' | 'dartboard';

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

/** Which of the `count` looks an agent wears: stable for an id. */
export function lookOf(agentId: string, count: number): number {
  let h = 0;
  for (const c of agentId) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h % count;
}
