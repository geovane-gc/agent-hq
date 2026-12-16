import { useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import type { Agent, DecorItem, Floor, ID, Snapshot } from '@agent-hq/protocol';
import { catalogItem, type CatalogItem, type DecorMount } from '@agent-hq/protocol/catalog';
import { STATUS_LABEL } from '../agentUtil.ts';
import { client } from '../api.ts';
import { beamsOf, providerTag } from '../orchestrationView.ts';
import { useSpeech } from '../speech.ts';
import { deleteItem, editor, moveItem, placeItem, redo, undo, useEditor, type Tool } from '../office3d/decor/editor.ts';
import { checkPlacement, GRID, poseFor, wallOf, type Pose } from '../office3d/decor/placement.ts';
import type { FloorPlan, Rect } from '../office3d/layout.ts';
import { PIXEL_URL, usePixelAtlas, type LoadedAtlas } from './atlas.ts';
import {
  depthOf, layoutPixelFloor, project, PX_PER_M, sceneBox, sceneSize, tileRect, toMeters, toTile, unproject, type PixelDesk, type PixelFloor, type PixelProp, type Quarter, type Size, type TileRect,
} from './layout.ts';
import { ART, lookOf, STATUS_LOOK } from './look.ts';
import '../pixel.css';

// The office as pixel art: the same world, drawn as isometric sprites. Sprites are DOM elements in painter's order
// (nearer ones later), so they can be clicked, focused and animated by CSS; only the room shell is a canvas.

const notify = (text: string) => window.dispatchEvent(new CustomEvent('hq-error', { detail: text }));
const isTyping = (e: KeyboardEvent) => !!(e.target as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable="true"], .xterm');

/** Where staff sit, from the desk's centre: the chair behind it, the agent's feet a little in front of the chair. */
const CHAIR_J = -0.95;
const AGENT_J = -0.85;
/** The views of the room: framed on what is occupied (the default), the whole floor, or a fixed scale around the occupied part. */
const ZOOMS = ['focus', 'floor', 1, 1.5, 2] as const;
const ZOOM_LABEL = { focus: 'Focus', floor: 'Floor' } as const;
/** Room the HUD takes around the framed area: the corner buttons above, the voice bar below. */
const HUD = { top: 76, bottom: 76, side: 24 };
/** What a plain box looks like for an item without art and without a colour of its own. */
const BOX_COLOR: Record<DecorMount, string> = { floor: '#8b93a5', rug: '#b88a5a', wall: '#d8d2c4' };
const FLOORS = ['floor0', 'floor1', 'floor2', 'floor3'] as const;
const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

const shade = (hex: string, f: number) => `#${[1, 3, 5].map((n) => Math.max(0, Math.min(255, Math.round(parseInt(hex.slice(n, n + 2), 16) * f))).toString(16).padStart(2, '0')).join('')}`;

const poseOf = (plan: Rect, p: PixelProp): Pose => ({ ...toMeters(plan, p), rotation: p.quarter });

export function PixelScene(props: {
  world: Snapshot;
  floor: Floor;
  /** Agent whose terminal was asked for: opens at once (there is no camera to fly to the monitor). */
  focusAgentId: ID | null;
  onFocused: () => void;
  onOpenAgent: (id: ID) => void;
  onRecruit: () => void;
  decorating: boolean;
}) {
  const { world, floor, decorating } = props;
  const { atlas, failed } = usePixelAtlas();
  const ed = useEditor();
  const layout = useMemo(() => layoutPixelFloor(world, floor), [world, floor]);
  const { plan, size } = layout;
  const items = useMemo(() => world.decor.filter((d) => d.floorId === floor.id), [world.decor, floor.id]);
  const agents = useMemo(() => new Map(world.agents.map((a) => [a.id, a])), [world.agents]);
  const scene = sceneSize(size);
  const beams = useMemo(() => beamsOf(world, floor.id), [world.agents, world.tasks, world.workflowRuns, world.channelMessages, world.channels, floor.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const { said, done } = useSpeech(world, floor.id);

  // ---- zoom: frame what is occupied, unless the whole floor or a scale was picked
  const frame = useRef<HTMLDivElement>(null);
  const worldEl = useRef<HTMLDivElement>(null);
  const [avail, setAvail] = useState({ w: 0, h: 0 });
  const [picked, setPicked] = useState<(typeof ZOOMS)[number]>('focus');
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    // The drawer's padding while decorating is not room for the scene.
    const measure = () => setAvail({ w: el.clientWidth, h: el.clientHeight - parseFloat(getComputedStyle(el).paddingBottom) });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [atlas, decorating]);
  // Decorating adds to the room all the time: keep the frame it was opened with (a new floor or size starts a new one).
  const framed = useMemo(() => sceneBox(size, layout.occupied), [floor.id, size.i, size.j, decorating]); // eslint-disable-line react-hooks/exhaustive-deps
  const usable = { w: avail.w - 2 * HUD.side, h: avail.h - HUD.top - (decorating ? 0 : HUD.bottom) };
  const quarters = (z: number, min: number, max: number) => Math.max(min, Math.min(max, Math.floor(z * 4) / 4));
  const zoom = typeof picked === 'number' ? picked
    : picked === 'focus' ? quarters(Math.min(usable.w / (framed.w + 32), usable.h / (framed.h + 32)), 0.5, 3)
    : quarters(Math.min(avail.w / scene.w, avail.h / scene.h), 0.5, 2);
  // Centre the occupied area in what the HUD leaves free (the whole floor is centred by the stage itself).
  useEffect(() => {
    const el = frame.current;
    if (!el || !avail.w || picked === 'floor') return;
    el.scrollTo({ left: (framed.x + framed.w / 2) * zoom - (HUD.side + usable.w / 2), top: (framed.y + framed.h / 2) * zoom - (HUD.top + usable.h / 2) });
  }, [picked, zoom, framed, avail.w, avail.h, atlas]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (props.focusAgentId) props.onFocused(); }, [props.focusAgentId]); // eslint-disable-line react-hooks/exhaustive-deps
  // Tell the other players you're not walking around.
  useEffect(() => { client.request('presence', { floorId: floor.id, mode: 'overview', position: [0, 0, 0], rotation: 0 }).catch(() => {}); }, [floor.id]);

  // ---- decorate: the tool follows the pointer; clicking commits it
  const [pointer, setPointer] = useState<{ x: number; z: number } | null>(null);
  const tool = ed.tool;
  const toolEntry = !decorating ? undefined
    : tool.kind === 'place' ? catalogItem(tool.itemId)
    : tool.kind === 'move' ? catalogItem(items.find((i) => i.id === tool.id)?.itemId ?? '')
    : undefined;
  const ignoreId = tool.kind === 'move' ? tool.id : null;
  const ghost = useMemo(
    () => (toolEntry && pointer && (tool.kind === 'place' || tool.kind === 'move') ? poseFor(toolEntry, plan, pointer, tool.rotation, ed.grid, null) : null),
    [toolEntry, pointer, plan, tool, ed.grid],
  );
  const check = useMemo(() => (toolEntry && ghost ? checkPlacement(toolEntry, ghost, plan, floor.theme, items, ignoreId) : null), [toolEntry, ghost, plan, floor.theme, items, ignoreId]);
  useEffect(() => {
    const hint = check ? { ok: check.ok, reason: check.reason } : null;
    const prev = editor.get().hint;
    if (prev?.ok !== hint?.ok || prev?.reason !== hint?.reason) editor.set({ hint });
  }, [check]);

  const floorPoint = (e: MouseEvent | PointerEvent) => {
    const r = worldEl.current!.getBoundingClientRect();
    return toMeters(plan, unproject(size, (e.clientX - r.left) / zoom, (e.clientY - r.top) / zoom));
  };
  const onWorldPointerMove = (e: PointerEvent) => { if (toolEntry) setPointer(floorPoint(e)); };
  const onWorldClick = () => {
    if (!decorating) return;
    if (!toolEntry || !ghost || !check) {
      if (tool.kind === 'idle') editor.set({ selectedId: null, deskIndex: null });
      return;
    }
    if (tool.kind === 'place') {
      if (check.ok) placeItem(floor.id, toolEntry.id, ghost, tool.color);
    } else if (tool.kind === 'move') {
      const item = items.find((i) => i.id === tool.id);
      editor.set({ tool: { kind: 'idle' } });
      if (!item) return;
      if (!check.ok) notify(`Can't put it there: ${check.reason}`);
      else if (ghost.x !== item.x || ghost.z !== item.z || ghost.rotation !== item.rotation) moveItem(item, ghost);
    }
  };

  // ---- decorate: keyboard (R rotates, arrows move, Delete removes), as in the 3D view
  const latest = useRef({ items, plan, floor });
  latest.current = { items, plan, floor };
  useEffect(() => {
    if (!decorating) return;
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e) || document.querySelector('.modal-backdrop')) return;
      const s = editor.get();
      const key = e.key.toLowerCase();
      const mod = e.ctrlKey || e.metaKey;
      if (mod && key === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
      if (mod && key === 'y') { e.preventDefault(); redo(); return; }
      if (mod || e.altKey) return;
      const { items, plan, floor } = latest.current;
      const item = s.tool.kind === 'idle' ? items.find((i) => i.id === s.selectedId) : undefined;
      const entry = item && catalogItem(item.itemId);
      if (key === 'r' && !e.repeat) {
        if (s.tool.kind === 'place' || s.tool.kind === 'move') editor.set({ tool: { ...s.tool, rotation: (s.tool.rotation + 1) % 4 } as Tool });
        else if (item && entry && entry.mount !== 'wall') {
          // Turning changes the footprint: keep the edges on the grid.
          const next = poseFor(entry, plan, { x: item.x, z: item.z }, (item.rotation + 1) % 4, s.grid, null);
          const ok = checkPlacement(entry, next, plan, floor.theme, items, item.id);
          if (ok.ok) moveItem(item, next);
          else notify(`No room to turn it: ${ok.reason}`);
        }
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && item) {
        e.preventDefault();
        deleteItem(item);
      } else if (ARROWS[e.key] && item && entry) {
        e.preventDefault();
        // One arrow key is one step along the tile axes (the screen's diagonals); a wall item only slides along its wall.
        const [di, dj] = ARROWS[e.key];
        const x = item.x + di * GRID * 2;
        const z = item.z + dj * GRID * 2;
        const wall = wallOf(item.rotation);
        const next = poseFor(entry, plan, { x, z }, item.rotation, s.grid, entry.mount === 'wall' ? { wall, along: wall === 'back' ? x : z } : null);
        if (next.x === item.x && next.z === item.z) return;
        const ok = checkPlacement(entry, next, plan, floor.theme, items, item.id);
        if (ok.ok) moveItem(item, next);
        else notify(`Can't put it there: ${ok.reason}`);
      } else if (key === 'g' && !e.repeat) {
        editor.set({ grid: !s.grid });
      } else if (e.key === 'Escape') {
        if (s.tool.kind !== 'idle') editor.set({ tool: { kind: 'idle' } });
        else if (s.selectedId || s.deskIndex != null) editor.set({ selectedId: null, deskIndex: null });
        else editor.close();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [decorating]);

  if (failed) return <div className="scene pixel-scroll"><p className="pixel-note">The pixel art did not load. Run <code>npm run pixel</code> and reload.</p></div>;
  if (!atlas) return <div className="scene pixel-scroll"><p className="pixel-note">Loading pixel art…</p></div>;

  // ---- sprites, back to front
  const selected = items.find((i) => i.id === ed.selectedId);
  const drawn: Array<{ key: string; depth: number; node: ReactNode }> = [];
  const pickDesk = (d: PixelDesk, e: MouseEvent) => {
    if (!decorating) return d.agentId ? props.onOpenAgent(d.agentId) : props.onRecruit();
    if (tool.kind !== 'idle') return; // the click places or moves what's in hand
    e.stopPropagation();
    editor.set({ deskIndex: d.index, selectedId: null, tab: 'desk' });
  };
  for (const d of layout.desks) {
    const agent = d.agentId ? agents.get(d.agentId) : undefined;
    drawn.push({ key: `chair${d.index}`, depth: depthOf(d.i, d.j + CHAIR_J), node: <Furniture atlas={atlas} size={size} kind="chair" quarter={0} i={d.i} j={d.j + CHAIR_J} /> });
    drawn.push({ key: `desk${d.index}`, depth: depthOf(d.i, d.j), node: <Desk atlas={atlas} size={size} desk={d} agent={agent} clickable={decorating} onPick={(e) => pickDesk(d, e)} /> });
    if (agent) drawn.push({ key: `agent${agent.id}`, depth: depthOf(d.i, d.j + AGENT_J), node: <Staff atlas={atlas} size={size} agent={agent} desk={d} tag={providerTag(agent, floor)} onPick={(e) => pickDesk(d, e)} /> });
  }
  for (const p of layout.decor) {
    if (ed.tool.kind === 'move' && decorating && p.id === ed.tool.id) continue;
    const entry = catalogItem(p.itemId)!;
    drawn.push({
      key: p.id,
      depth: depthOf(p.i, p.j, entry.mount !== 'floor'),
      node: (
        <Prop
          atlas={atlas} size={size} plan={plan} prop={p} entry={entry}
          selected={p.id === selected?.id}
          onPick={decorating && !p.fixed && tool.kind === 'idle' ? (e) => { e.stopPropagation(); editor.set({ selectedId: p.id, deskIndex: null, tab: 'items' }); } : undefined}
        />
      ),
    });
  }
  drawn.sort((a, b) => a.depth - b.depth);

  // Where an agent stands (feet), for what is drawn between and above them.
  const standing = (agentId: ID) => {
    const d = layout.desks.find((x) => x.agentId === agentId);
    return d ? project(size, d.i, d.j + AGENT_J) : null;
  };
  const lines = beams.flatMap((b) => {
    const from = standing(b.fromId), to = standing(b.toId);
    return from && to ? [{ b, x1: from[0], y1: from[1] - 44, x2: to[0], y2: to[1] - 44 }] : [];
  });
  const speech = said.flatMap((s) => { const at = standing(s.agentId); return at ? [{ s, at }] : []; });

  const ghostProp: PixelProp | null = toolEntry && ghost ? ghostPropOf(tool, toolEntry, ghost, plan, items) : null;
  const feet: Array<{ rect: TileRect; color: string }> = [];
  if (selected && tool.kind === 'idle') { const entry = catalogItem(selected.itemId); if (entry) feet.push({ rect: tileRect(plan, entry, selected), color: '#ffd23f' }); }
  const deskPick = ed.deskIndex != null ? layout.desks.find((d) => d.index === ed.deskIndex) : undefined;
  if (decorating && deskPick) {
    const [, , , , , , fw, fd] = atlas.furniture.desk.rot[0];
    feet.push({ rect: { i0: deskPick.i - fw / 2, j0: deskPick.j - fd / 2, i1: deskPick.i + fw / 2, j1: deskPick.j + fd / 2 }, color: '#ffd23f' });
  }
  if (toolEntry && ghost && check) feet.push({ rect: tileRect(plan, toolEntry, ghost), color: check.ok ? '#2fd47a' : '#ff4d5e' });

  return (
    <div className={`scene ${decorating ? 'decorating' : ''}`}>
      <div className="pixel-scroll" ref={frame}>
      <div className="pixel-stage" style={{ width: scene.w * zoom, height: scene.h * zoom }}>
        <div
          ref={worldEl}
          className="pixel-world"
          style={{ width: scene.w, height: scene.h, transform: `scale(${zoom})`, '--px-agents': `url(${PIXEL_URL}agents.png)`, '--px-furniture': `url(${PIXEL_URL}furniture.png)` } as CSSProperties}
          onPointerMove={onWorldPointerMove}
          onClick={onWorldClick}
        >
          <Shell atlas={atlas} layout={layout} />
          <svg className="px-mats" width={scene.w} height={scene.h} aria-hidden>
            {layout.pods.map((r, n) => (
              <polygon key={n} points={[[r.i0, r.j0], [r.i1, r.j0], [r.i1, r.j1], [r.i0, r.j1]].map(([i, j]) => project(size, i, j).join(',')).join(' ')} fill={`${floor.theme.accentColor}8c`} stroke={floor.theme.accentColor} />
            ))}
          </svg>
          {drawn.map((d) => <div key={d.key} className="px-slot">{d.node}</div>)}
          {lines.length > 0 && (
            <svg className="px-beams" width={scene.w} height={scene.h} aria-hidden>
              {lines.map(({ b, x1, y1, x2, y2 }) => (
                <g key={b.key} data-from={b.fromId} data-to={b.toId}>
                  <line className="px-beam" x1={x1} y1={y1} x2={x2} y2={y2} />
                  <rect x={Math.round((x1 + x2) / 2) - 4} y={Math.round((y1 + y2) / 2) - 3} width={8} height={6} fill="#fff" stroke="#000" />
                </g>
              ))}
            </svg>
          )}
          {speech.map(({ s, at }) => (
            <div key={s.id} className="px-say" style={{ left: at[0], top: at[1] - 80 }}>
              <span className="px-say-in" onAnimationEnd={() => done(s.id)}><strong>{agents.get(s.agentId)?.name}:</strong> {s.text}</span>
            </div>
          ))}
          {ghostProp && <Prop atlas={atlas} size={size} plan={plan} prop={ghostProp} entry={toolEntry!} selected={false} ghost={check?.ok === false ? 'bad' : 'ok'} />}
          {feet.length > 0 && (
            <svg className="px-feet" width={scene.w} height={scene.h} aria-hidden>
              {feet.map((f, n) => (
                <polygon key={n} points={[[f.rect.i0, f.rect.j0], [f.rect.i1, f.rect.j0], [f.rect.i1, f.rect.j1], [f.rect.i0, f.rect.j1]].map(([i, j]) => project(size, i, j).join(',')).join(' ')} fill={`${f.color}47`} stroke={f.color} />
              ))}
            </svg>
          )}
        </div>
      </div>
      </div>
      <button type="button" className="pixel-zoom" onClick={() => setPicked(ZOOMS[(ZOOMS.indexOf(picked) + 1) % ZOOMS.length])} title="Zoom: the occupied area, the whole floor, 1×, 1.5×, 2×">
        🔍 {typeof picked === 'number' ? `${picked}×` : ZOOM_LABEL[picked]}
      </button>
    </div>
  );
}

/** What the tool in hand will leave on the floor, as a prop to draw. */
function ghostPropOf(tool: Tool, entry: CatalogItem, pose: Pose, plan: FloorPlan, items: DecorItem[]): PixelProp {
  const { i, j } = toTile(plan, pose.x, pose.z);
  const color = tool.kind === 'place' ? tool.color : (items.find((d) => d.id === (tool.kind === 'move' ? tool.id : ''))?.color ?? null);
  return { id: 'ghost', itemId: entry.id, kind: ART[entry.id] ?? null, i, j, quarter: (((pose.rotation % 4) + 4) % 4) as Quarter, color, fixed: false };
}

// ---------------------------------------------------------------- the room

function Shell({ atlas, layout }: { atlas: LoadedAtlas; layout: PixelFloor }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { size } = layout;
  const scene = sceneSize(size);
  // The world changes all the time, the room around it rarely.
  const shell = `${size.i}x${size.j} ${layout.windows.right} ${layout.windows.left}`;
  useEffect(() => {
    const ctx = canvas.current!.getContext('2d')!;
    ctx.clearRect(0, 0, scene.w, scene.h);
    ctx.imageSmoothingEnabled = false;
    const { pieces, wallHeight, windowTop, windowTiles } = atlas.room;
    const put = (name: keyof typeof pieces, [x, y]: [number, number]) => {
      const [sx, sy, w, h] = pieces[name];
      ctx.drawImage(atlas.roomImage, sx, sy, w, h, x, y, w, h);
    };
    for (let j = 0; j < size.j; j++) {
      for (let i = 0; i < size.i; i++) {
        const [x, y] = project(size, i, j);
        put(FLOORS[(i * 7 + j * 13) % FLOORS.length], [x - 32, y]);
      }
    }
    for (let i = 0; i < size.i; i++) put(i === size.i - 1 ? 'wallRightEnd' : 'wallRight', project(size, i, 0, wallHeight));
    for (let j = 0; j < size.j; j++) put(j === size.j - 1 ? 'wallLeftEnd' : 'wallLeft', [project(size, 0, j + 1)[0], project(size, 0, j, wallHeight)[1]]);
    put('corner', (([x, y]) => [x - 1, y] as [number, number])(project(size, 0, 0, wallHeight)));
    for (const c of layout.windows.right) put('windowRight', project(size, c - windowTiles / 2, 0, windowTop));
    for (const c of layout.windows.left) put('windowLeft', [project(size, 0, c + windowTiles / 2)[0], project(size, 0, c - windowTiles / 2, windowTop)[1]]);
    for (let i = 0; i < size.i; i++) put('slabLeft', project(size, i, size.j));
    for (let j = 0; j < size.j; j++) put('slabRight', [project(size, size.i, j + 1)[0], project(size, size.i, j)[1]]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [atlas, shell]);
  return <canvas ref={canvas} className="px-shell" width={scene.w} height={scene.h} />;
}

// ---------------------------------------------------------------- sprites

/** A sprite of the furniture atlas, its footprint centred on tile (i, j). */
function Furniture(props: { atlas: LoadedAtlas; size: Size; kind: keyof LoadedAtlas['furniture']; quarter: Quarter; i: number; j: number; className?: string; children?: ReactNode }) {
  const [x, y, w, h, ax, ay] = props.atlas.furniture[props.kind].rot[props.quarter];
  const [cx, cy] = project(props.size, props.i, props.j);
  return <div className={`px-furniture ${props.className ?? ''}`} style={{ left: cx - ax, top: cy - ay, width: w, height: h, backgroundPosition: `-${x}px -${y}px` }}>{props.children}</div>;
}

function Desk({ atlas, size, desk, agent, clickable, onPick }: { atlas: LoadedAtlas; size: Size; desk: PixelDesk; agent: Agent | undefined; clickable: boolean; onPick: (e: MouseEvent) => void }) {
  const [, , , , ax, ay] = atlas.furniture.desk.rot[0];
  const [lx, ly] = atlas.furniture.desk.led!;
  return (
    <Furniture atlas={atlas} size={size} kind="desk" quarter={0} i={desk.i} j={desk.j}>
      {/* A desk with someone at it is opened through its agent's button; the desk only takes clicks when it is the target. */}
      {!agent
        ? <button type="button" className="px-fill" onClick={onPick} aria-label={`Empty desk ${desk.index + 1}`} title="Empty desk" />
        : clickable && <div className="px-fill" onClick={onPick} />}
      <i className="px-led" style={{ left: ax + lx, top: ay + ly, background: agent ? STATUS_LOOK[agent.status].color : '#5c5c68' }} />
    </Furniture>
  );
}

function Staff({ atlas, size, agent, desk, tag, onPick }: { atlas: LoadedAtlas; size: Size; agent: Agent; desk: PixelDesk; tag: { label: string; onBackup: boolean }; onPick: (e: MouseEvent) => void }) {
  const look = STATUS_LOOK[agent.status];
  const [fw, fh] = atlas.agents.frame;
  const [x, y] = project(size, desk.i, desk.j + AGENT_J);
  return (
    <button
      type="button"
      className={`px-agent px-hit ${look.dim ? 'dim' : ''}`}
      style={{ left: x - fw / 2, top: y - 64, width: fw, height: fh }}
      onClick={onPick}
      aria-label={`${agent.name}, ${STATUS_LABEL[agent.status]}, ${tag.onBackup ? `on its backup, ${tag.label}` : tag.label}`}
    >
      <span className={`px-sheet px-${look.pose}`} style={{ backgroundPositionY: -lookOf(agent.id, atlas.agents.names.length) * atlas.agents.sheetHeight }} />
      <span className="px-bubble" style={{ background: look.color }}>{look.glyph}</span>
      {tag.onBackup && <span className="px-backup">backup</span>}
      <span className="px-tag">{agent.name} · {tag.label}{tag.onBackup ? ' · backup' : ''}</span>
    </button>
  );
}

/** A decoration: its sprite, or a plain box of its footprint when it has no art. */
function Prop(props: { atlas: LoadedAtlas; size: Size; plan: FloorPlan; prop: PixelProp; entry: CatalogItem; selected: boolean; ghost?: 'ok' | 'bad'; onPick?: (e: MouseEvent) => void }) {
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
