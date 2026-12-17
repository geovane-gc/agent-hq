import { useMemo, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import type { Building, Floor, ID, Snapshot } from '@agent-hq/protocol';
import { BUILDING_ICONS } from '@agent-hq/protocol/catalog';
import { PIXEL_URL, usePixelAtlas, type LoadedAtlas } from './atlas.ts';
import { PixelFrame } from './Frame.tsx';
import { PX_PER_M } from './layout.ts';
import { mix, shade } from './tint.ts';
import { Sign } from './Rooms.tsx';
import type { PixelKind } from './look.ts';

// The campus as pixel art: one tower per building, one storey per floor, on the same scale as the rooms (a metre is 80 px across).
// Lit windows show how many agents on that floor are working; a waving hand means someone there needs approval.

const STOREY = 1.1;
const SPACING = 7;
const WIDTH = 4;
const WINDOWS = 6;
/** Pixels a metre takes along the ground's diagonals. */
const K = 40;
const MARGIN = 160;

interface Place { x: number; z: number }
type Pt = [number, number, number];

const lit = (index: number, working: number, total: number) => index < Math.round((working / Math.max(1, total)) * WINDOWS) || (total > 0 && index === 0);

export function PixelCampus(props: { world: Snapshot; onEnterFloor: (id: ID) => void; onNewBuilding: (() => void) | null }) {
  const { atlas, failed } = usePixelAtlas();
  const [hover, setHover] = useState<ID | null>(null);
  const buildings = useMemo(() => [...props.world.buildings].sort((a, b) => a.createdAt - b.createdAt), [props.world.buildings]);
  const cols = Math.max(1, Math.ceil(Math.sqrt(buildings.length + 1)));
  const at = (n: number): Place => ({ x: ((n % cols) - (cols - 1) / 2) * SPACING, z: Math.floor(n / cols) * SPACING });
  const places = buildings.map((_, n) => at(n));
  const plot = at(buildings.length);
  const reach = (cols + 1) * SPACING;

  // The scene's extent in metres: everything lies in a disc around the campus, and the towers rise above it.
  const tallest = Math.max(1, ...buildings.map((b) => props.world.floors.filter((f) => f.buildingId === b.id).length)) * STOREY + 3.2;
  const disc = reach * 1.2;
  const centre: Place = { x: 0, z: reach * 0.15 };
  const left = (centre.x - centre.z - disc * Math.SQRT2) * K;
  const right = (centre.x - centre.z + disc * Math.SQRT2) * K;
  const top = (centre.x + centre.z - disc * Math.SQRT2) * (K / 2) - tallest * PX_PER_M;
  const bottom = (centre.x + centre.z + disc * Math.SQRT2) * (K / 2);
  const scene = { w: Math.round(right - left + MARGIN * 2), h: Math.round(bottom - top + MARGIN * 2) };
  const P = (x: number, z: number, h = 0): [number, number] => [Math.round((x - z) * K - left + MARGIN), Math.round((x + z) * (K / 2) - h * PX_PER_M - top + MARGIN)];
  const pts = (list: Pt[]) => list.map(([x, z, h]) => P(x, z, h).join(',')).join(' ');

  const trees = useMemo(() => Array.from({ length: 18 }, (_, i) => {
    const a = (i / 18) * Math.PI * 2;
    const r = reach * 0.62 + (i % 3);
    return { x: Math.cos(a) * r, z: Math.sin(a) * r + reach * 0.2, round: i % 3 === 0 };
  }), [reach]);

  if (failed) return <div className="scene pixel-scroll"><p className="pixel-note">The pixel art did not load. Run <code>npm run pixel</code> and reload.</p></div>;
  if (!atlas) return <div className="scene pixel-scroll"><p className="pixel-note">Loading pixel art…</p></div>;

  const ring = Array.from({ length: 56 }, (_, n): Pt => [centre.x + Math.cos((n / 56) * Math.PI * 2) * disc, centre.z + Math.sin((n / 56) * Math.PI * 2) * disc, 0]);
  const items: Array<{ key: string; depth: number; node: ReactNode }> = [];
  buildings.forEach((b, n) => {
    const p = places[n];
    items.push({ key: b.id, depth: p.x + p.z, node: <Tower atlas={atlas} building={b} world={props.world} place={p} P={P} pts={pts} hover={hover} onHover={setHover} onEnter={props.onEnterFloor} scene={scene} /> });
  });
  trees.forEach((t, n) => items.push({ key: `tree${n}`, depth: t.x + t.z, node: <Prop atlas={atlas} kind={t.round ? 'tree_round' : 'tree'} at={P(t.x, t.z)} /> }));
  items.push({ key: 'fountain', depth: centre.x + centre.z - SPACING * 0.5, node: <Prop atlas={atlas} kind="fountain" at={P(0, -SPACING * 0.55)} /> });
  items.sort((a, b) => a.depth - b.depth);

  const [px, pz] = P(plot.x, plot.z);
  return (
    <PixelFrame scene={scene} box={{ x: P(-reach / 2, 0)[0] - 220, y: P(0, 0, tallest)[1] - 60, w: reach * K * 1.6, h: reach * K * 0.7 }} className="campus" worldStyle={{ '--px-furniture': `url(${PIXEL_URL}furniture.png)` } as CSSProperties}>
      <svg className="px-ground" width={scene.w} height={scene.h} aria-hidden>
        <polygon points={pts(ring)} fill="#86b86b" stroke="#6b9a55" strokeWidth="4" />
        <polygon points={pts(ring.map(([x, z]): Pt => [centre.x + (x - centre.x) * 0.55, centre.z + (z - centre.z) * 0.55, 0]))} fill="#8fc274" />
        {places.map((p, n) => {
          const next = places[n + 1] ?? plot;
          return <polygon key={n} points={pts([[p.x - 0.5, p.z, 0], [p.x + 0.5, p.z, 0], [next.x + 0.5, next.z, 0], [next.x - 0.5, next.z, 0]])} fill="#d8d2c2" />;
        })}
        {places.map((p, n) => <polygon key={`plaza${n}`} points={pts([[p.x - 2.8, p.z - 2.8, 0], [p.x + 2.8, p.z - 2.8, 0], [p.x + 2.8, p.z + 2.8, 0], [p.x - 2.8, p.z + 2.8, 0]])} fill="#c9c5bb" stroke="#a9a598" />)}
        {props.onNewBuilding && <polygon points={pts([[plot.x - 2.3, plot.z - 2.3, 0], [plot.x + 2.3, plot.z - 2.3, 0], [plot.x + 2.3, plot.z + 2.3, 0], [plot.x - 2.3, plot.z + 2.3, 0]])} fill="#d9cfa8" stroke="#b9ad82" strokeDasharray="8 6" strokeWidth="2" />}
      </svg>
      {items.map((it, n) => <div key={it.key} className="px-slot" style={{ zIndex: 10 + n }}>{it.node}</div>)}
      {props.onNewBuilding && (
        <div className="px-slot" style={{ zIndex: 5000 }}>
          <Sign className="build" style={{ left: px, top: pz - 14 }} onClick={props.onNewBuilding} title="Build a new building">＋ Build</Sign>
        </div>
      )}
    </PixelFrame>
  );
}

/** A tree or fountain of the furniture atlas standing at a screen point. */
function Prop({ atlas, kind, at }: { atlas: LoadedAtlas; kind: PixelKind; at: [number, number] }) {
  const [x, y, w, h, ax, ay] = atlas.furniture[kind].rot[0];
  return <div className="px-furniture" style={{ left: at[0] - ax, top: at[1] - ay, width: w, height: h, backgroundPosition: `-${x}px -${y}px` }} />;
}

function Tower(props: {
  atlas: LoadedAtlas; building: Building; world: Snapshot; place: Place; scene: { w: number; h: number };
  P: (x: number, z: number, h?: number) => [number, number]; pts: (l: Pt[]) => string;
  hover: ID | null; onHover: (id: ID | null) => void; onEnter: (id: ID) => void;
}) {
  const { building: b, place: p, P, pts, world } = props;
  // The rooftop sign shows the company (office) name unless the building has its own.
  const sign = (b.sign || world.office?.name || b.name).trim() || 'Agent HQ';
  const floors = world.floors.filter((f) => f.buildingId === b.id).sort((a, c) => a.level - c.level);
  const facade = b.facade ?? 'paint';
  const base = facade === 'glass' ? mix(b.color, '#b9dcf5', 0.7) : b.color;
  const H = floors.length * STOREY;
  const half = WIDTH / 2;
  const x0 = p.x - half, x1 = p.x + half, z0 = p.z - half, z1 = p.z + half;
  const enter = (f: Floor) => (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); props.onEnter(f.id); } };
  const [sx, sy] = P(p.x, z1, H + 0.2);
  return (
    <>
      <svg className="px-campus-b" width={props.scene.w} height={props.scene.h}>
        {floors.map((f, k) => {
          const a = k * STOREY, c = (k + 1) * STOREY - 0.06;
          const agents = world.agents.filter((x) => x.floorId === f.id);
          const working = agents.filter((x) => x.status === 'working' || x.status === 'awaiting_approval').length;
          const waiting = agents.some((x) => x.status === 'awaiting_approval');
          const on = props.hover === f.id;
          const front = shade(base, on ? 1.05 : 0.88), side = shade(base, on ? 0.82 : 0.66);
          const windows = (face: 'front' | 'side') => Array.from({ length: WINDOWS }, (_, i) => {
            const t0 = 0.4 + i * 0.64, t1 = t0 + 0.42;
            const ys = [a + STOREY * 0.25, a + STOREY * 0.75];
            const quad: Pt[] = face === 'front'
              ? [[x0 + t0, z1, ys[0]], [x0 + t1, z1, ys[0]], [x0 + t1, z1, ys[1]], [x0 + t0, z1, ys[1]]]
              : [[x1, z1 - t0, ys[0]], [x1, z1 - t1, ys[0]], [x1, z1 - t1, ys[1]], [x1, z1 - t0, ys[1]]];
            const on0 = lit(i, working, agents.length);
            return <polygon key={`${face}${i}`} points={pts(quad)} fill={on0 ? (waiting && i === 0 ? '#ffb347' : '#ffe9a8') : '#33435c'} />;
          });
          const lines = (face: 'front' | 'side') => {
            const out: Pt[][] = [];
            if (facade === 'brick') for (let n = 1; n < 4; n++) out.push(face === 'front' ? [[x0, z1, a + (STOREY * n) / 4], [x1, z1, a + (STOREY * n) / 4]] : [[x1, z1, a + (STOREY * n) / 4], [x1, z0, a + (STOREY * n) / 4]]);
            if (facade === 'wood') for (let n = 1; n < 8; n++) out.push(face === 'front' ? [[x0 + n * 0.5, z1, a], [x0 + n * 0.5, z1, c]] : [[x1, z1 - n * 0.5, a], [x1, z1 - n * 0.5, c]]);
            return out.map((l, n) => <polyline key={n} points={pts(l)} fill="none" stroke="rgb(0 0 0 / 0.2)" />);
          };
          return (
            <g
              key={f.id}
              role="button"
              tabIndex={0}
              aria-label={`${f.level}F ${f.name}, ${agents.length} agents${waiting ? ', needs approval' : ''}`}
              className="px-storey"
              onClick={() => props.onEnter(f.id)}
              onKeyDown={enter(f)}
              onPointerEnter={() => props.onHover(f.id)}
              onPointerLeave={() => props.onHover(null)}
              onFocus={() => props.onHover(f.id)}
              onBlur={() => props.onHover(null)}
            >
              <polygon points={pts([[x0, z1, a], [x1, z1, a], [x1, z1, c], [x0, z1, c]])} fill={front} stroke="#221a1e" />
              <polygon points={pts([[x1, z1, a], [x1, z0, a], [x1, z0, c], [x1, z1, c]])} fill={side} stroke="#221a1e" />
              {lines('front')}{lines('side')}
              {windows('front')}{windows('side')}
            </g>
          );
        })}
        <polygon points={pts([[x0 - 0.1, z0 - 0.1, H], [x1 + 0.1, z0 - 0.1, H], [x1 + 0.1, z1 + 0.1, H], [x0 - 0.1, z1 + 0.1, H], [x0 - 0.1, z0 - 0.1, H]])} fill="#4a4f5a" stroke="#221a1e" />
        <polygon points={pts([[x0 - 0.1, z1 + 0.1, H], [x1 + 0.1, z1 + 0.1, H], [x1 + 0.1, z1 + 0.1, H + 0.15], [x0 - 0.1, z1 + 0.1, H + 0.15]])} fill="#3a3f4b" />
        <g transform={`matrix(1 0.5 0 1 ${P(p.x - 1.5, z1 + 0.1, H + 1.2)[0]} ${P(p.x - 1.5, z1 + 0.1, H + 1.2)[1]})`}>
          <rect width={3 * K} height={0.7 * PX_PER_M} fill="#1c2026" stroke="#000" />
          <rect y={0.7 * PX_PER_M - 5} width={3 * K} height="5" fill={b.color} />
          <text x={1.5 * K} y={0.7 * PX_PER_M / 2 - 1} textAnchor="middle" dominantBaseline="middle" fill="#fff" fontWeight="800" fontSize="18" textLength={Math.min(3 * K - 12, sign.length * 11)} lengthAdjust="spacingAndGlyphs">{sign}</text>
        </g>
      </svg>
      {floors.map((f) => {
        const agents = world.agents.filter((x) => x.floorId === f.id);
        const waiting = agents.some((x) => x.status === 'awaiting_approval');
        if (props.hover !== f.id && !waiting) return null;
        const [x, y] = P(x1 + 0.3, z1 + 0.3, (floors.indexOf(f) + 0.5) * STOREY);
        return <Sign key={f.id} className="storey" style={{ left: x, top: y }} onClick={() => props.onEnter(f.id)}>{waiting ? '✋ ' : ''}{f.level}F · {f.name} · {agents.length} agents</Sign>;
      })}
      <Sign className="building" style={{ left: sx, top: sy - 60, borderColor: b.color }}>{BUILDING_ICONS[b.kind]} <strong>{b.name}</strong></Sign>
    </>
  );
}
