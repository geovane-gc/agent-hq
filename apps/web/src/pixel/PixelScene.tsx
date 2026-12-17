import { useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import type { DecorItem, Floor, ID, Snapshot } from '@agent-hq/protocol';
import { catalogItem, type CatalogItem } from '@agent-hq/protocol/catalog';
import { beamsOf, providerTag } from '../orchestrationView.ts';
import { useSpeech } from '../speech.ts';
import { floorSpot, meetingSpot, openWhiteboardAt } from '../whiteboards.ts';
import { deleteItem, editor, moveItem, placeItem, redo, undo, useEditor, type Tool } from '../floor/editor.ts';
import { checkPlacement, GRID, poseFor, wallOf, type Pose } from '../floor/placement.ts';
import type { FloorPlan } from '../floor/layout.ts';
import { PIXEL_URL, usePixelAtlas } from './atlas.ts';
import { PixelBalcony } from './Balcony.tsx';
import { PixelFrame } from './Frame.tsx';
import { MeetingScreen } from './Meeting.tsx';
import { Others, You, zOf, type WalkHandle } from './People.tsx';
import { BoardPicture, Door, Glass, Interior, Sign, Stickies } from './Rooms.tsx';
import { Shell } from './Shell.tsx';
import { Desk, Furniture, Prop, Staff } from './Sprites.tsx';
import {
  AGENT_J, CHAIR_J, depthOf, layoutPixelFloor, project, sceneBox, sceneSize, tileRect, toMeters, toTile, unproject, type PixelProp, type Quarter, type RoomAction, type RoomPiece, type TileRect,
} from './layout.ts';
import { ART, CHAIR_ART, LIGHT_LOOK } from './look.ts';
import '../pixel.css';

// The office as pixel art: the same world, drawn as isometric sprites. Sprites are DOM elements in painter's order
// (nearer ones later), so they can be clicked, focused and animated by CSS; only the room shell is a canvas.

const notify = (text: string) => window.dispatchEvent(new CustomEvent('hq-error', { detail: text }));
const isTyping = (e: KeyboardEvent) => !!(e.target as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable="true"], .xterm');

const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

/** What a click on each piece of the room asks for, and what its label says. */
const SIGNS: Partial<Record<RoomAction, string>> = { board: '📋 Task board', easel: '🖍️ Whiteboard', 'meeting-board': '🖍️ Meeting board' };

export function PixelScene(props: {
  world: Snapshot;
  floor: Floor;
  /** Agent whose terminal was asked for: opens at once (there is no camera to fly to the monitor). */
  focusAgentId: ID | null;
  onFocused: () => void;
  onOpenAgent: (id: ID) => void;
  onRecruit: () => void;
  onBoard: () => void;
  onElevator: () => void;
  onTerminal: () => void;
  /** Click on a repo agent on the balcony. */
  onSummon: (agentId: ID) => void;
  /** Click on the balcony while it has no agents. */
  onEmptyBalcony: () => void;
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
  const you = useRef<WalkHandle>(null);
  /** The floor, or the balcony outside it. */
  const [place, setPlace] = useState<'floor' | 'balcony'>('floor');
  useEffect(() => setPlace('floor'), [floor.id]);

  // You walk all over the floor, and decorating adds to the room all the time: frame the whole of it, and keep that frame while the room changes.
  const framed = useMemo(() => sceneBox(size, { i0: 0, j0: 0, i1: size.i, j1: size.j }), [floor.id, size.i, size.j, decorating]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (props.focusAgentId) props.onFocused(); }, [props.focusAgentId]); // eslint-disable-line react-hooks/exhaustive-deps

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

  const floorPoint = (at: { x: number; y: number }) => toMeters(plan, unproject(size, at.x, at.y));
  const onWorldPointerMove = (_: PointerEvent, at: { x: number; y: number }) => { if (toolEntry) setPointer(floorPoint(at)); };
  const onWorldClick = (e: MouseEvent, at: { x: number; y: number }) => {
    if (!decorating) {
      // Click the floor to walk there; what can be used (a desk, an agent, the boards) takes its own click.
      if ((e.target as HTMLElement).closest('button, a, [role="button"]')) return;
      const t = unproject(size, at.x, at.y);
      you.current?.walkTo({ i: Math.floor(t.i), j: Math.floor(t.j) });
      return;
    }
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

  // ---- decorate: keyboard (R rotates, arrows move, Delete removes)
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
  if (place === 'balcony') {
    return (
      <PixelBalcony
        atlas={atlas}
        world={world}
        floor={floor}
        focusAgentId={props.focusAgentId}
        onBack={() => setPlace('floor')}
        onSummon={props.onSummon}
        onOpenAgent={props.onOpenAgent}
        onEmpty={props.onEmptyBalcony}
      />
    );
  }

  // ---- sprites, back to front
  const selected = items.find((i) => i.id === ed.selectedId);
  const drawn: Array<{ key: string; depth: number; node: ReactNode }> = [];
  const pickDesk = (d: { index: number; agentId: ID | null }, e: MouseEvent) => {
    if (!decorating) return d.agentId ? props.onOpenAgent(d.agentId) : props.onRecruit();
    if (tool.kind !== 'idle') return; // the click places or moves what's in hand
    e.stopPropagation();
    editor.set({ deskIndex: d.index, selectedId: null, tab: 'desk' });
  };
  for (const d of layout.desks) {
    const agent = d.agentId ? agents.get(d.agentId) : undefined;
    drawn.push({ key: `chair${d.index}`, depth: depthOf(d.i, d.j + CHAIR_J), node: <Furniture atlas={atlas} size={size} kind={CHAIR_ART[d.style.chair]} quarter={0} i={d.i} j={d.j + CHAIR_J} /> });
    drawn.push({ key: `desk${d.index}`, depth: depthOf(d.i, d.j), node: <Desk atlas={atlas} size={size} desk={d} agent={agent} clickable={decorating} onPick={(e) => pickDesk(d, e)} /> });
    if (agent) drawn.push({ key: `agent${agent.id}`, depth: depthOf(d.i, d.j + AGENT_J), node: <Staff atlas={atlas} size={size} agent={agent} at={{ i: d.i, j: d.j + AGENT_J }} tag={providerTag(agent, floor)} onPick={(e) => pickDesk(d, e)} /> });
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
  // The room's own pieces: what clicking them does is what clicking them did in the 3D office.
  const unread = world.mail.filter((m) => !m.read).length + world.playerMail.unread;
  const projectIds = new Set(world.projects.filter((p) => p.floorId === floor.id).map((p) => p.id));
  const tasks = world.tasks.filter((t) => projectIds.has(t.projectId));
  const act: Record<RoomAction, (() => void) | null> = {
    board: props.onBoard,
    terminal: props.onTerminal,
    elevator: props.onElevator,
    easel: () => void openWhiteboardAt(floorSpot(floor.id), `${floor.name} whiteboard`),
    'meeting-board': () => void openWhiteboardAt(meetingSpot(floor.id), `${floor.name} meeting notes`),
    screen: null,
  };
  const signOf = (p: RoomPiece): ReactNode => p.action === 'elevator' ? `🛗 ${floor.level}F`
    : p.action === 'terminal' ? <>👑 Boss computer{unread ? <span className="mail-badge">📧 {unread}</span> : null}</>
    : p.action ? SIGNS[p.action] : null;
  for (const p of layout.pieces) {
    const click = !decorating && p.action ? act[p.action] : null;
    const sign = signOf(p);
    drawn.push({
      key: p.id,
      depth: depthOf(p.i, p.j, !!p.wall),
      node: (
        <>
          <Furniture atlas={atlas} size={size} kind={p.kind} quarter={p.quarter as Quarter} i={p.i} j={p.j}>
            {click && <button type="button" className="px-fill" onClick={click} aria-label={sign ? undefined : p.id} title={p.action} />}
            {sign && <Sign className="at-top" onClick={click ?? undefined}>{sign}</Sign>}
          </Furniture>
          {p.action === 'board' && <Stickies size={size} piece={p} tasks={tasks} />}
          {p.action === 'easel' && <BoardPicture size={size} spot={floorSpot(floor.id)} face={{ wall: 'back', at: p.j - 0.0625, from: p.i - 0.94, to: p.i + 0.94, top: 72, bottom: 30 }} />}
          {p.action === 'meeting-board' && <BoardPicture size={size} spot={meetingSpot(floor.id)} face={{ wall: 'left', at: 0.09, from: p.j - 1.43, to: p.j + 1.43, top: 70, bottom: 34 }} />}
          {p.action === 'screen' && <MeetingScreen world={world} floor={floor} size={size} piece={p} />}
        </>
      ),
    });
  }
  drawn.push({ key: 'door', depth: depthOf(size.i, size.j), node: <Door size={size} i0={layout.door.i0} i1={layout.door.i1} j={size.j} label="🚬 Balcony" title="Out to the balcony" clickable={!decorating} onOpen={() => { if (!you.current?.walkTo(layout.door.tile, () => setPlace('balcony'))) setPlace('balcony'); }} /> });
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
  const tint = LIGHT_LOOK[floor.theme.lighting];

  return (
    <PixelFrame scene={scene} box={framed} decorating={decorating} className={decorating ? undefined : 'walkable'} worldStyle={{ '--px-furniture': `url(${PIXEL_URL}furniture.png)` } as CSSProperties} onPointerMove={onWorldPointerMove} onClick={onWorldClick}>
      <Shell atlas={atlas} layout={layout} theme={floor.theme} />
      <svg className="px-mats" width={scene.w} height={scene.h} aria-hidden>
        {layout.pods.map((r, n) => (
          <polygon key={n} points={[[r.i0, r.j0], [r.i1, r.j0], [r.i1, r.j1], [r.i0, r.j1]].map(([i, j]) => project(size, i, j).join(',')).join(' ')} fill={`${floor.theme.accentColor}8c`} stroke={floor.theme.accentColor} />
        ))}
      </svg>
      <Interior layout={layout} />
      {drawn.map((d) => <div key={d.key} className="px-slot" style={{ zIndex: zOf(d.depth) }}>{d.node}</div>)}
      <Others atlas={atlas} world={world} floorId={floor.id} layout={layout} />
      <You ref={you} atlas={atlas} layout={layout} floorId={floor.id} world={world} />
      <Glass layout={layout} />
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
      {ghostProp && <div className="px-slot" style={{ zIndex: 4000 }}><Prop atlas={atlas} size={size} plan={plan} prop={ghostProp} entry={toolEntry!} selected={false} ghost={check?.ok === false ? 'bad' : 'ok'} /></div>}
      {feet.length > 0 && (
        <svg className="px-feet" width={scene.w} height={scene.h} aria-hidden>
          {feet.map((f, n) => (
            <polygon key={n} points={[[f.rect.i0, f.rect.j0], [f.rect.i1, f.rect.j0], [f.rect.i1, f.rect.j1], [f.rect.i0, f.rect.j1]].map(([i, j]) => project(size, i, j).join(',')).join(' ')} fill={`${f.color}47`} stroke={f.color} />
          ))}
        </svg>
      )}
      {tint && <div className="px-light" style={{ background: tint }} />}
    </PixelFrame>
  );
}

/** What the tool in hand will leave on the floor, as a prop to draw. */
function ghostPropOf(tool: Tool, entry: CatalogItem, pose: Pose, plan: FloorPlan, items: DecorItem[]): PixelProp {
  const { i, j } = toTile(plan, pose.x, pose.z);
  const color = tool.kind === 'place' ? tool.color : (items.find((d) => d.id === (tool.kind === 'move' ? tool.id : ''))?.color ?? null);
  return { id: 'ghost', itemId: entry.id, kind: ART[entry.id] ?? null, i, j, quarter: (((pose.rotation % 4) + 4) % 4) as Quarter, color, fixed: false };
}
