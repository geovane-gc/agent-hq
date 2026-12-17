import { useEffect, useMemo, useRef, type CSSProperties, type MouseEvent } from 'react';
import type { Agent, Floor, ID, Snapshot } from '@agent-hq/protocol';
import { BASIC_DESK } from '@agent-hq/protocol/catalog';
import { providerTag } from '../orchestrationView.ts';
import { balconyFront, floorPlan } from '../floor/layout.ts';
import { PIXEL_URL, type LoadedAtlas } from './atlas.ts';
import { avatarUrl, dressOf } from './avatar.ts';
import { chairOf, layoutBalcony, type BalconyLayout } from './balcony.ts';
import { PixelFrame } from './Frame.tsx';
import { depthOf, project, sceneBox, sceneSize, TILE_M, unproject, type Size } from './layout.ts';
import { lookOfUser, Person, presence, zOf } from './People.tsx';
import { Door, Sign } from './Rooms.tsx';
import { Shell } from './Shell.tsx';
import { DeskTop, Furniture, Staff } from './Sprites.tsx';
import { useWalk, type Walking } from './useWalk.ts';
import { centreOf, facing, nearestFree, tileAt, yawOf, type Point } from './walk.ts';

// The balcony as pixel art: the project's repo agents (.claude/agents) hang out here smoking until someone summons them; then they
// walk to a hot desk, work, and walk back. The server says where each one is; the layout (balcony.ts) says where that is.

/** The server says "arrived" after a fixed walk time, so go fast enough to make it. */
const WALK_SECONDS = 2.2;
const SEND_MS = 150;

const poly = (size: Size, pts: Array<[number, number, number]>) => pts.map(([i, j, z]) => project(size, i, j, z).join(',')).join(' ');

/** A repo agent away from the desks: smoking at the railing, or walking to or from a hot desk. */
function Crew({ atlas, size, layout, agent, spot, desk, onSummon }: { atlas: LoadedAtlas; size: Size; layout: BalconyLayout; agent: Agent; spot: Point; desk: Point | null; onSummon: () => void }) {
  const location = agent.repo?.location ?? 'balcony';
  const grid = useMemo(() => ({ size: layout.size, blocked: layout.blocked }), [layout]);
  const walk = useWalk(grid);
  const first = useRef(true);
  useEffect(() => {
    const goal = location === 'to_desk' && desk ? desk : spot;
    if (first.current) {
      first.current = false;
      walk.place(location === 'to_balcony' && desk ? desk : spot, { i: 0, j: 1 });
    }
    if (location === 'balcony' || location === 'to_desk' || location === 'to_balcony') {
      const from = walk.at.current;
      const length = Math.hypot(goal.i - from.i, goal.j - from.j) * 1.3;
      const to = nearestFree(grid, tileAt(goal));
      if (to && (to.i !== tileAt(from).i || to.j !== tileAt(from).j)) walk.walkTo(to, undefined, Math.max(2, length / WALK_SECONDS));
    }
  }, [location]); // eslint-disable-line react-hooks/exhaustive-deps
  const { at, heading, walking } = walk.shown;
  const idle = location === 'balcony' && !walking;
  const [fw, fh] = atlas.avatars.frame;
  const [x, y] = project(size, at.i, at.j);
  const f = facing(heading);
  const row = walking ? (f.back ? -2 * fh : -fh) : 0;
  const pose = walking ? 'px-walking' : 'px-smoke';
  return (
    <div className="px-slot" style={{ zIndex: zOf(depthOf(at.i, at.j)) }}>
      <button
        type="button"
        className="px-agent px-hit px-crew"
        style={{ left: x - fw / 2, top: y - 64, width: fw, height: fh }}
        onClick={onSummon}
        title={agent.repo?.description}
        aria-label={`${agent.name}, ${idle ? 'summon' : agent.activity ?? 'on the way'}`}
      >
        <span className={`px-sheet ${pose}`} style={{ backgroundImage: `url(${avatarUrl(atlas, dressOf(agent.appearance))})`, backgroundPositionY: row, transform: walking && f.mirror ? 'scaleX(-1)' : undefined }} />
        {idle && <span className="px-puff" aria-hidden />}
        <span className={`px-crew-tag ${idle ? '' : 'busy'}`}>{idle ? '🚬' : '🚶'} <strong>{agent.name}</strong> <small>{idle ? 'Summon' : agent.activity ?? 'On the way'}</small></span>
      </button>
    </div>
  );
}

export function PixelBalcony(props: {
  atlas: LoadedAtlas;
  world: Snapshot;
  floor: Floor;
  focusAgentId: ID | null;
  onBack: () => void;
  onSummon: (agentId: ID) => void;
  onOpenAgent: (agentId: ID) => void;
  onEmpty: () => void;
}) {
  const { atlas, world, floor } = props;
  const crew = useMemo(() => world.agents.filter((a) => a.floorId === floor.id && a.kind === 'repo').sort((a, b) => a.createdAt - b.createdAt), [world.agents, floor.id]);
  const layout = useMemo(() => layoutBalcony(crew.length), [crew.length]);
  const { size } = layout;
  const scene = sceneSize(size);
  const grid = useMemo(() => ({ size, blocked: layout.blocked }), [size, layout.blocked]);
  const empty = crew.length === 0;
  const plan = useMemo(() => floorPlan(floor.desks), [floor.desks]);
  // The deck is laid against the floor's front wall, door to door, so that voices carry between the two.
  const front = useMemo(() => balconyFront(plan), [plan]);
  const origin = useMemo(() => ({ x: (front.door.minX + front.door.maxX) / 2 - ((layout.door.i0 + layout.door.i1) / 2) * TILE_M, z: plan.maxZ }), [front, layout, plan]);
  const sent = useRef(0);
  const tell = (s: Walking) => presence(floor.id, 'walk', [origin.x + s.at.i * TILE_M, 0, origin.z + s.at.j * TILE_M], yawOf(s.heading));
  const me = world.users.find((u) => u.id === world.you.id) ?? world.you;
  const walk = useWalk(grid, (s, now) => { if (!s.walking || now - sent.current > SEND_MS) { sent.current = now; tell(s); } });
  const leaving = useRef(false);
  useEffect(() => {
    walk.place(centreOf({ i: layout.door.i0, j: 1 }), { i: 0, j: 1 });
    tell({ at: walk.at.current, heading: walk.heading.current, walking: false });
    return () => { if (!leaving.current) presence(floor.id, 'overview', [0, 0, 0], 0); };
  }, [floor.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const doorTile = { i: layout.door.i0, j: 1 };
  const back = () => { leaving.current = false; props.onBack(); };

  const atDesk = new Map(crew.filter((a) => a.repo?.location === 'desk' && a.repo.deskIndex !== null).map((a) => [a.repo!.deskIndex!, a]));
  const pick = (e: MouseEvent, x: { i: number; j: number }) => {
    if ((e.target as HTMLElement).closest('button, a, [role="button"]')) return;
    walk.walkTo({ i: Math.floor(x.i), j: Math.floor(x.j) });
  };
  const W = size.i, D = size.j, H = 36;
  const frame = useMemo(() => sceneBox(size, { i0: 0, j0: 0, i1: W, j1: D }), [size]); // eslint-disable-line react-hooks/exhaustive-deps
  const world3 = useMemo(() => ({ size, theme: { ...floor.theme, floor: 'concrete' as const, wall: 'concrete' as const } }), [size, floor.theme]);
  const [mid] = project(size, layout.door.i0, 0, 88);

  return (
    <>
      <PixelFrame scene={scene} box={frame} className="walkable balcony" onClick={(e, at) => pick(e, unproject(size, at.x, at.y))} worldStyle={{ '--px-furniture': `url(${PIXEL_URL}furniture.png)` } as CSSProperties}>
        <img className="px-skyline" src={`${PIXEL_URL}skyline.png`} alt="" width={scene.w} height={scene.h} draggable={false} />
        <Shell atlas={atlas} layout={{ size, windows: layout.windows }} theme={world3.theme} open />
        <Door size={size} i0={layout.door.i0} i1={layout.door.i1} j={0} lit label="↩ Back inside" title="Back inside" clickable onOpen={() => { if (!walk.walkTo(doorTile, back)) back(); }} />
        {layout.desks.map((d) => (
          <div key={`desk${d.index}`} className="px-slot" style={{ zIndex: zOf(depthOf(d.i, d.j)) }}>
            <Furniture atlas={atlas} size={size} kind="chair" quarter={0} i={d.i} j={d.j - 0.95} />
            <Furniture atlas={atlas} size={size} kind="desk" quarter={0} i={d.i} j={d.j}><DeskTop atlas={atlas} style={BASIC_DESK} /></Furniture>
          </div>
        ))}
        {layout.benches.map((b, n) => <div key={`bench${n}`} className="px-slot" style={{ zIndex: zOf(depthOf(b.i, b.j)) }}><Furniture atlas={atlas} size={size} kind="sofa" quarter={2} i={b.i} j={b.j} /></div>)}
        {[[0.7, 0.7], [W - 0.7, 0.7]].map(([i, j], n) => <div key={`plant${n}`} className="px-slot" style={{ zIndex: zOf(depthOf(i, j)) }}><Furniture atlas={atlas} size={size} kind="plant" quarter={0} i={i} j={j} /></div>)}
        {layout.desks.map((d) => {
          const agent = atDesk.get(d.index);
          if (!agent) return null;
          const at = chairOf(d);
          return <div key={`staff${agent.id}`} className="px-slot" style={{ zIndex: zOf(depthOf(at.i, at.j)) }}><Staff atlas={atlas} size={size} agent={agent} at={at} tag={providerTag(agent, floor)} onPick={() => props.onOpenAgent(agent.id)} /></div>;
        })}
        {crew.map((agent, i) => {
          if (agent.repo?.location === 'desk' || !layout.spots[i]) return null;
          const desk = agent.repo?.deskIndex != null ? layout.desks[agent.repo.deskIndex] : undefined;
          return <Crew key={agent.id} atlas={atlas} size={size} layout={layout} agent={agent} spot={layout.spots[i]} desk={desk ? chairOf(desk) : null} onSummon={() => props.onSummon(agent.id)} />;
        })}
        <Person atlas={atlas} size={size} at={walk.shown.at} heading={walk.shown.heading} walking={walk.shown.walking} look={lookOfUser(me)} world={world} you />
        {walk.target && <svg className="px-target" width="64" height="32" style={{ left: project(size, walk.target.i + 0.5, walk.target.j + 0.5)[0] - 32, top: project(size, walk.target.i + 0.5, walk.target.j + 0.5)[1] - 16 }} aria-hidden><polygon points="32,1 63,16 32,31 1,16" /></svg>}
        <Sign style={{ left: mid + 64, top: project(size, 0, 0, 120)[1] }} onClick={empty ? props.onEmpty : undefined} title={empty ? 'No balcony agents yet. Add agent definitions to .claude/agents/ in this floor\'s project repo, then re-scan.' : undefined} className="balcony-sign">
          🚬 Balcony{empty ? <small> · no agents yet</small> : null}
        </Sign>
        <svg className="px-railing" width={scene.w} height={scene.h} aria-hidden>
          {([[[0, D], [W, D]], [[W, 0], [W, D]]] as const).map(([a, b], n) => (
            <g key={n}>
              <polygon points={poly(size, [[a[0], a[1], 0], [b[0], b[1], 0], [b[0], b[1], H], [a[0], a[1], H]])} fill="rgb(191 227 255 / 0.22)" stroke="#dfe9ef" />
              <polyline points={poly(size, [[a[0], a[1], H], [b[0], b[1], H]])} fill="none" stroke="#4b505a" strokeWidth="3" />
            </g>
          ))}
        </svg>
      </PixelFrame>
      <button type="button" className="px-back" onClick={() => { if (!walk.walkTo(doorTile, back)) back(); }}>↩ Back inside</button>
    </>
  );
}
