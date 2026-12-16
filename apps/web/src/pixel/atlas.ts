import { useEffect, useState } from 'react';
import type { PixelKind } from './look.ts';

/** What assets/pixel/build_assets.py writes next to the sprites (apps/web/public/pixel/atlas.json). */
export interface PixelAtlas {
  agents: { frame: [number, number]; sheetHeight: number; names: string[] };
  furniture: Record<PixelKind, {
    /** Per quarter turn: x, y, width, height in furniture.png, then the footprint centre in the sprite, then the footprint in tiles. */
    rot: Array<[number, number, number, number, number, number, number, number]>;
    /** The desk's status light, from its centre. */
    led?: [number, number];
  }>;
  room: {
    /** x, y, width, height in room.png. */
    pieces: Record<'floor0' | 'floor1' | 'floor2' | 'floor3' | 'wallRight' | 'wallRightEnd' | 'wallLeft' | 'wallLeftEnd' | 'corner' | 'slabLeft' | 'slabRight' | 'windowRight' | 'windowLeft', [number, number, number, number]>;
    wallHeight: number;
    windowTop: number;
    windowTiles: number;
  };
}

export const PIXEL_URL = `${import.meta.env.BASE_URL}pixel/`;

export type LoadedAtlas = PixelAtlas & { roomImage: HTMLImageElement };

let loading: Promise<LoadedAtlas> | null = null;

function load(): Promise<LoadedAtlas> {
  loading ??= Promise.all([
    fetch(`${PIXEL_URL}atlas.json`).then((r) => r.json() as Promise<PixelAtlas>),
    new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('room.png did not load'));
      img.src = `${PIXEL_URL}room.png`;
    }),
  ]).then(([atlas, roomImage]) => ({ ...atlas, roomImage }));
  loading.catch(() => { loading = null; });
  return loading;
}

/** The pixel sprites' atlas, once loaded (null until then, and after a failure: see `failed`). */
export function usePixelAtlas(): { atlas: LoadedAtlas | null; failed: boolean } {
  const [state, setState] = useState<{ atlas: LoadedAtlas | null; failed: boolean }>({ atlas: null, failed: false });
  useEffect(() => {
    let alive = true;
    load().then((atlas) => alive && setState({ atlas, failed: false }), () => alive && setState({ atlas: null, failed: true }));
    return () => { alive = false; };
  }, []);
  return state;
}
