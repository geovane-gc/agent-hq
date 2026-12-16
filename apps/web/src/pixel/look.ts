// How the Pixel view draws things: two tables, so a new status or catalog item is a row, not a branch.

import type { AgentStatus } from '@agent-hq/protocol';

/** Sprites in the furniture atlas (assets/pixel/furniture.py). The desk and the chair belong to staff, not the catalog. */
export type PixelKind = 'sofa' | 'table' | 'lamp' | 'arcade' | 'desk' | 'shelf' | 'cooler' | 'ficus' | 'plant' | 'chair';

/** Catalog items that have pixel art. Every other item is drawn as a plain box of its footprint, in its colour. */
export const ART: Readonly<Record<string, PixelKind | undefined>> = {
  sofa: 'sofa',
  coffee_table: 'table',
  bookshelf: 'shelf',
  water_cooler: 'cooler',
  arcade: 'arcade',
  floor_lamp: 'lamp',
  plant_tall: 'ficus',
  plant: 'plant',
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
