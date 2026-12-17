import { useEffect, useRef, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import type { Agent, DeskItem, DeskStyle } from '@agent-hq/protocol';
import type { CatalogItem } from '@agent-hq/protocol/catalog';
import { STATUS_LABEL } from '../agentUtil.ts';
import type { FloorPlan } from '../floor/layout.ts';
import type { LoadedAtlas } from './atlas.ts';
import { avatarUrl, dressOf } from './avatar.ts';
import { PX_PER_M, project, tileRect, toMeters, type PixelDesk, type PixelProp, type Quarter, type Size } from './layout.ts';
import { DESK_ART, MONITOR_ART, STATUS_LOOK, TRINKET_ART } from './look.ts';
import { shade } from './tint.ts';
import type { Pose } from '../floor/placement.ts';
import type { PixelKind } from './look.ts';

// The sprites of the Pixel view as DOM elements: furniture, desks, the staff at them and decorations.

/** What a plain box looks like for an item without art and without a colour of its own. */
const BOX_COLOR: Record<CatalogItem['mount'], string> = { floor: '#8b93a5', rug: '#b88a5a', wall: '#d8d2c4' };

const poseOf = (plan: FloorPlan, p: PixelProp): Pose => ({ ...toMeters(plan, p), rotation: p.quarter });

/** A sprite of the furniture atlas, its footprint centred on tile (i, j). */
export function Furniture(props: { atlas: LoadedAtlas; size: Size; kind: PixelKind; quarter: Quarter; i: number; j: number; className?: string; children?: ReactNode }) {
  const [x, y, w, h, ax, ay] = props.atlas.furniture[props.kind].rot[props.quarter];
  const [cx, cy] = project(props.size, props.i, props.j);
  return <div className={`px-furniture ${props.className ?? ''}`} style={{ left: cx - ax, top: cy - ay, width: w, height: h, backgroundPosition: `-${x}px -${y}px` }}>{props.children}</div>;
}

/** What stands on a desk in its style, as sprites on the desk's own footprint: the monitors and the things on the desk. Child of the desk's sprite. */
export function DeskTop({ atlas, style }: { atlas: LoadedAtlas; style: DeskStyle }) {
  const [, , , , ax, ay] = atlas.furniture[DESK_ART[style.desk]].rot[0];
  const kinds = [MONITOR_ART[style.monitors], ...Object.entries(TRINKET_ART).filter(([id]) => style.items.includes(id as DeskItem)).map(([, kind]) => kind)];
  return (
    <>
      {kinds.map((kind) => {
        const [x, y, w, h, bx, by] = atlas.furniture[kind].rot[0];
        return <div key={kind} className="px-furniture" style={{ left: ax - bx, top: ay - by, width: w, height: h, backgroundPosition: `-${x}px -${y}px` }} />;
      })}
    </>
  );
}

export function Desk({ atlas, size, desk, agent, clickable, onPick }: { atlas: LoadedAtlas; size: Size; desk: PixelDesk; agent: Agent | undefined; clickable: boolean; onPick: (e: MouseEvent) => void }) {
  const [, , , , ax, ay] = atlas.furniture[DESK_ART[desk.style.desk]].rot[0];
  const [lx, ly] = atlas.furniture.desk.led!;
  return (
    <Furniture atlas={atlas} size={size} kind={DESK_ART[desk.style.desk]} quarter={0} i={desk.i} j={desk.j}>
      {/* A desk with someone at it is opened through its agent's button; the desk only takes clicks when it is the target. */}
      {!agent
        ? <button type="button" className="px-fill" onClick={onPick} aria-label={`Empty desk ${desk.index + 1}`} title="Empty desk" />
        : clickable && <div className="px-fill" onClick={onPick} />}
      <DeskTop atlas={atlas} style={desk.style} />
      <i className="px-led" style={{ left: ax + lx, top: ay + ly, background: agent ? STATUS_LOOK[agent.status].color : '#5c5c68' }} />
    </Furniture>
  );
}

export function Staff({ atlas, size, agent, at, tag, onPick }: { atlas: LoadedAtlas; size: Size; agent: Agent; at: { i: number; j: number }; tag: { label: string; onBackup: boolean }; onPick: (e: MouseEvent) => void }) {
  const look = STATUS_LOOK[agent.status];
  const [fw, fh] = atlas.avatars.frame;
  const [x, y] = project(size, at.i, at.j);
  return (
    <button
      type="button"
      className={`px-agent px-hit ${look.dim ? 'dim' : ''}`}
      style={{ left: x - fw / 2, top: y - 64, width: fw, height: fh }}
      onClick={onPick}
      aria-label={`${agent.name}, ${STATUS_LABEL[agent.status]}, ${tag.onBackup ? `on its backup, ${tag.label}` : tag.label}`}
    >
      <span className={`px-sheet px-${look.pose}`} style={{ backgroundImage: `url(${avatarUrl(atlas, dressOf(agent.appearance))})` }} />
      <span className="px-bubble" style={{ background: look.color }}>{look.glyph}</span>
      {tag.onBackup && <span className="px-backup">backup</span>}
      <span className="px-tag">{agent.name} · {tag.label}{tag.onBackup ? ' · backup' : ''}</span>
    </button>
  );
}

/** A decoration: its sprite, or a plain box of its footprint when it has no art. */
export function Prop(props: { atlas: LoadedAtlas; size: Size; plan: FloorPlan; prop: PixelProp; entry: CatalogItem; selected: boolean; ghost?: 'ok' | 'bad'; onPick?: (e: MouseEvent) => void }) {
  const { prop: p, entry } = props;
  const el = useRef<HTMLButtonElement & HTMLDivElement>(null);
  // Picking an item (or moving it with the keys) keeps it in view above the drawer.
  useEffect(() => { if (props.selected) el.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [props.selected, p.i, p.j]);
  const cls = `${props.selected ? 'on' : ''} ${props.ghost ? `ghost ${props.ghost}` : ''}`;
  const label = `${entry.name}${props.onPick ? '. R turns it, the arrow keys move it, Delete removes it.' : ''}`;
  const wrap = (className: string, style: CSSProperties, content?: ReactNode) => props.onPick
    ? <button ref={el} type="button" className={`${className} px-hit`} style={style} onClick={props.onPick} aria-label={label} title={entry.name}>{content}</button>
    : <div ref={el} className={className} style={style}>{content}</div>;
  if (p.kind) {
    const [x, y, w, h, ax, ay] = props.atlas.furniture[p.kind].rot[p.quarter];
    const [cx, cy] = project(props.size, p.i, p.j);
    return wrap(`px-furniture ${cls}`, { left: cx - ax, top: cy - ay, width: w, height: h, backgroundPosition: `-${x}px -${y}px` });
  }
  // A plain box: height in pixels (a wall item is a slab around the height it hangs at, a rug is flat).
  const r = tileRect(props.plan, entry, poseOf(props.plan, p));
  const [z0, h] = entry.mount === 'wall' ? [(entry.height - 0.3) * PX_PER_M, 0.6 * PX_PER_M] : [0, Math.max(1, entry.height * PX_PER_M)];
  const corner = (i: number, j: number, z: number) => project(props.size, i, j, z);
  const pts = [[r.i0, r.j0], [r.i1, r.j0], [r.i1, r.j1], [r.i0, r.j1]].flatMap(([i, j]) => [corner(i, j, z0), corner(i, j, z0 + h)]);
  const minX = Math.min(...pts.map((q) => q[0])) - 1, minY = Math.min(...pts.map((q) => q[1])) - 1;
  const w = Math.max(...pts.map((q) => q[0])) + 1 - minX, hh = Math.max(...pts.map((q) => q[1])) + 1 - minY;
  const color = p.color ?? entry.tint ?? BOX_COLOR[entry.mount];
  const face = (...q: Array<[number, number]>) => q.map(([x, y]) => `${x},${y}`).join(' ');
  const top = z0 + h;
  return wrap(`px-box ${cls}`, { left: minX, top: minY, width: w, height: hh }, (
    <svg width={w} height={hh} viewBox={`${minX} ${minY} ${w} ${hh}`} shapeRendering="crispEdges" aria-hidden>
      <g stroke="#221a1e" strokeLinejoin="round">
        <polygon points={face(corner(r.i0, r.j1, z0), corner(r.i1, r.j1, z0), corner(r.i1, r.j1, top), corner(r.i0, r.j1, top))} fill={color} />
        <polygon points={face(corner(r.i1, r.j0, z0), corner(r.i1, r.j1, z0), corner(r.i1, r.j1, top), corner(r.i1, r.j0, top))} fill={shade(color, 0.78)} />
        <polygon points={face(corner(r.i0, r.j0, top), corner(r.i1, r.j0, top), corner(r.i1, r.j1, top), corner(r.i0, r.j1, top))} fill={shade(color, 1.12)} />
      </g>
    </svg>
  ));
}
