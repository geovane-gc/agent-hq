import type { CSSProperties } from 'react';
import { HALF_W, project, type Size } from './layout.ts';

/**
 * A flat thing hung on a wall (a screen, a board, a sticky note) as a CSS box skewed onto the wall's plane. The back wall (j = `at`)
 * faces +j and its i runs down-right; the left wall (i = `at`) faces +i and its j runs down-left. `from`..`to` is the stretch along the
 * wall in tiles, `top` and `bottom` the heights in pixels. Read left to right, as a person in the room reads it.
 */
export interface Face { wall: 'back' | 'left'; at: number; from: number; to: number; top: number; bottom: number }

export function faceStyle(size: Size, f: Face): CSSProperties {
  const [x, y] = f.wall === 'back' ? project(size, f.from, f.at, f.top) : project(size, f.at, f.to, f.top);
  return {
    position: 'absolute', left: x, top: y, width: Math.round((f.to - f.from) * HALF_W), height: f.top - f.bottom,
    transformOrigin: '0 0', transform: f.wall === 'back' ? 'matrix(1, 0.5, 0, 1, 0, 0)' : 'matrix(1, -0.5, 0, 1, 0, 0)',
  };
}
