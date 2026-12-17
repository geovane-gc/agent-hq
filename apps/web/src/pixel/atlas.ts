import { useEffect, useState } from 'react';
import type { PixelKind } from './look.ts';

/** What assets/pixel/build_assets.py writes next to the sprites (apps/web/public/pixel/atlas.json). */
export interface PixelAtlas {
  avatars: {
    frame: [number, number];
    sheetHeight: number;
    /** The hair styles drawn, one sheet each from the top. */
    styles: string[];
    /** Per role, the marker colours the sheets are drawn in and the shade of the role's colour each stands for: [r, g, b, factor]. */
    palette: Record<'hair' | 'skin' | 'shirt' | 'pants', Array<[number, number, number, number]>>;
  };
  furniture: Record<PixelKind, {
    /** Per quarter turn: x, y, width, height in furniture.png, then the footprint centre in the sprite, then the footprint in tiles. */
    rot: Array<[number, number, number, number, number, number, number, number]>;
    /** The desk's status light, from its centre. */
    led?: [number, number];
  }>;
  room: {
    /** x, y, width, height in room.png. */
    pieces: Record<string, [number, number, number, number]>;
    wallHeight: number;
    windowTop: number;
    windowTiles: number;
  };
}

export const PIXEL_URL = `${import.meta.env.BASE_URL}pixel/`;

export type LoadedAtlas = PixelAtlas & { roomImage: HTMLImageElement; furnitureImage: HTMLImageElement; avatarImage: HTMLImageElement };

let loading: Promise<LoadedAtlas> | null = null;

const image = (name: string) => new Promise<HTMLImageElement>((resolve, reject) => {
  const img = new Image();
  img.onload = () => resolve(img);
  img.onerror = () => reject(new Error(`${name}.png did not load`));
  img.src = `${PIXEL_URL}${name}.png`;
});

function load(): Promise<LoadedAtlas> {
  loading ??= Promise.all([
    fetch(`${PIXEL_URL}atlas.json`).then((r) => r.json() as Promise<PixelAtlas>),
    image('room'),
    image('furniture'),
    image('avatars'),
  ]).then(([atlas, roomImage, furnitureImage, avatarImage]) => ({ ...atlas, roomImage, furnitureImage, avatarImage }));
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
