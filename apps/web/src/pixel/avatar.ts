// The people of the Pixel view: one hand-drawn template (assets/pixel/avatars.py) in marker colours, dressed in a player's or an
// agent's own colours when it is needed. A look is a few hundred bytes of colours, so every look is painted once and kept.

import type { Appearance } from '@agent-hq/protocol';
import type { LoadedAtlas } from './atlas.ts';

export type Outfit = 'casual' | 'suit';

export interface Dress { skin: string; hair: string; shirt: string; pants: string; style: string }

const PANTS = '#2d2f45';
const SUIT = '#2b3350';

/** What a character wears: its own colours, or the boss's suit (a dark jacket) in place of the shirt. */
export const dressOf = (a: Appearance, outfit: Outfit = 'casual'): Dress => ({
  skin: a.skin, hair: a.hair, shirt: outfit === 'suit' ? SUIT : a.shirt, pants: outfit === 'suit' ? '#1d2236' : PANTS, style: a.hairStyle,
});

const parse = (hex: string): [number, number, number] => [1, 3, 5].map((n) => parseInt(hex.slice(n, n + 2), 16)) as [number, number, number];
const shade = (c: [number, number, number], f: number) => c.map((v) => Math.max(0, Math.min(255, Math.round(v * f)))) as [number, number, number];

const ROLES = ['hair', 'skin', 'shirt', 'pants'] as const;
const markers = new WeakMap<LoadedAtlas, Map<number, [(typeof ROLES)[number], number]>>();

function markersOf(atlas: LoadedAtlas) {
  let m = markers.get(atlas);
  if (!m) {
    m = new Map();
    for (const role of ROLES) for (const [r, g, b, f] of atlas.avatars.palette[role]) m.set((r << 16) | (g << 8) | b, [role, f]);
    markers.set(atlas, m);
  }
  return m;
}

const sheets = new Map<string, HTMLCanvasElement>();
const key = (d: Dress) => `${d.style}|${d.hair}|${d.skin}|${d.shirt}|${d.pants}`;

/** One look's sheet (frames of atlas.avatars.frame, three rows), the template's marker colours swapped for the look's. */
export function avatarSheet(atlas: LoadedAtlas, dress: Dress): HTMLCanvasElement {
  const k = key(dress);
  let sheet = sheets.get(k);
  if (sheet) return sheet;
  const { frame, sheetHeight, styles } = atlas.avatars;
  const w = frame[0] * 8;
  sheet = document.createElement('canvas');
  sheet.width = w;
  sheet.height = sheetHeight;
  const ctx = sheet.getContext('2d')!;
  const row = Math.max(0, styles.indexOf(dress.style));
  ctx.drawImage(atlas.avatarImage, 0, row * sheetHeight, w, sheetHeight, 0, 0, w, sheetHeight);
  const image = ctx.getImageData(0, 0, w, sheetHeight);
  const base = { hair: parse(dress.hair), skin: parse(dress.skin), shirt: parse(dress.shirt), pants: parse(dress.pants) };
  const known = markersOf(atlas);
  const px = image.data;
  for (let n = 0; n < px.length; n += 4) {
    if (px[n + 3] !== 255) continue;
    const hit = known.get((px[n] << 16) | (px[n + 1] << 8) | px[n + 2]);
    if (!hit) continue;
    const [r, g, b] = shade(base[hit[0]], hit[1]);
    px[n] = r; px[n + 1] = g; px[n + 2] = b;
  }
  ctx.putImageData(image, 0, 0);
  sheets.set(k, sheet);
  return sheet;
}

const urls = new Map<string, string>();

/** The sheet as a CSS background image. */
export function avatarUrl(atlas: LoadedAtlas, dress: Dress): string {
  const k = key(dress);
  let url = urls.get(k);
  if (!url) { url = avatarSheet(atlas, dress).toDataURL(); urls.set(k, url); }
  return url;
}

const heads = new Map<string, string>();

/** A character's "photo": head and shoulders of the resting pose, as a PNG data URL. */
export function headshot(atlas: LoadedAtlas, dress: Dress): string {
  const k = key(dress);
  let url = heads.get(k);
  if (!url) {
    const [fw] = atlas.avatars.frame;
    const out = document.createElement('canvas');
    out.width = fw;
    out.height = 40;
    // The idle pose is the fifth frame of the first row.
    out.getContext('2d')!.drawImage(avatarSheet(atlas, dress), 4 * fw, 0, fw, 40, 0, 0, fw, 40);
    url = out.toDataURL();
    heads.set(k, url);
  }
  return url;
}
