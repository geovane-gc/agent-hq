import { useEffect, useRef, useState } from 'react';
import { advance, centreOf, findPath, nearestFree, tileAt, type Grid, type Point } from './walk.ts';
import type { Tile } from './layout.ts';

/** Tiles per second: 3.2 m/s, the walking pace of the first-person view. */
export const SPEED = 3.2 / 0.8;

export interface Walking { at: Point; heading: Point; walking: boolean }

/**
 * Something that walks the tiles of a floor: where it is, where it is heading, and `walkTo`, which finds the way around what is in
 * it (the nearest free tile when the one asked for is taken). `onStep` sees every frame of the walk.
 */
export function useWalk(grid: Grid, onStep?: (state: Walking, now: number) => void) {
  const gridRef = useRef(grid);
  gridRef.current = grid;
  const step = useRef(onStep);
  step.current = onStep;
  const at = useRef<Point>({ i: 0.5, j: 0.5 });
  const heading = useRef<Point>({ i: 0, j: 1 });
  const path = useRef<Point[]>([]);
  const then = useRef<(() => void) | undefined>(undefined);
  const speed = useRef(SPEED);
  const raf = useRef(0);
  const last = useRef(0);
  const [shown, setShown] = useState<Walking>({ at: at.current, heading: heading.current, walking: false });
  const [target, setTarget] = useState<Tile | null>(null);

  const publish = (walking: boolean, now: number) => {
    const state = { at: at.current, heading: heading.current, walking };
    setShown(state);
    step.current?.(state, now);
  };

  const tick = (now: number) => {
    const dt = Math.min(0.05, (now - last.current) / 1000);
    last.current = now;
    const s = advance(at.current, path.current, speed.current * dt);
    at.current = s.at;
    path.current = s.path;
    if (s.heading) heading.current = s.heading;
    const walking = path.current.length > 0;
    publish(walking, now);
    if (walking) { raf.current = requestAnimationFrame(tick); return; }
    setTarget(null);
    const done = then.current;
    then.current = undefined;
    done?.();
  };

  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  return {
    shown,
    target,
    at,
    heading,
    /** Stand at `p` at once. */
    place(p: Point, facing?: Point) {
      cancelAnimationFrame(raf.current);
      at.current = p;
      if (facing) heading.current = facing;
      path.current = [];
      then.current = undefined;
      setTarget(null);
      publish(false, performance.now());
    },
    /** Walk to a tile (the nearest free one), at `pace` tiles a second, then run `after`. False when there is no way there. */
    walkTo(goal: Tile, after?: () => void, pace = SPEED): boolean {
      const g = gridRef.current;
      const to = nearestFree(g, goal);
      const from = nearestFree(g, tileAt(at.current));
      if (!to || !from) return false;
      const route = findPath(g, from, to);
      const here = tileAt(at.current);
      if (!route.length && !(from.i === to.i && from.j === to.j)) return false;
      cancelAnimationFrame(raf.current);
      path.current = [...(here.i === from.i && here.j === from.j ? [] : [centreOf(from)]), ...route];
      then.current = after;
      speed.current = pace;
      setTarget(to);
      last.current = performance.now();
      raf.current = requestAnimationFrame(tick);
      return true;
    },
  };
}
