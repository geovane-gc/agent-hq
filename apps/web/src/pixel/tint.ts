// Colours as hex strings: scaled, and blended.

const parse = (hex: string): [number, number, number] => [1, 3, 5].map((n) => parseInt(hex.slice(n, n + 2), 16)) as [number, number, number];
const hex = (c: number[]) => `#${c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;

/** A colour with each channel scaled by `f`. */
export const shade = (color: string, f: number) => hex(parse(color).map((v) => v * f));

/** `a` blended towards `b` by `t` (0 to 1). */
export const mix = (a: string, b: string, t: number) => { const [p, q] = [parse(a), parse(b)]; return hex(p.map((v, n) => v + (q[n] - v) * t)); };
