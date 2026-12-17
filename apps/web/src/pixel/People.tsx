import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import type { ID, Snapshot, User } from '@agent-hq/protocol';
import { client } from '../api.ts';
import { useVoice } from '../voice/engine.ts';
import type { LoadedAtlas } from './atlas.ts';
import { avatarUrl, dressOf, type Dress } from './avatar.ts';
import { depthOf, project, toMeters, toTile, type PixelFloor, type Size, type Tile } from './layout.ts';
import { useWalk } from './useWalk.ts';
import { centreOf, facing, headingOf, nearestFree, yawOf, type Point } from './walk.ts';

// The people in the room: you, walking where you click, and the other players, walking where they walk. Positions travel as
// presence in metres (what the voice and the other views use); here they are tiles.

/** How often a walking player tells the others where they are. */
const SEND_MS = 150;
/** Presence older than this is ignored (voice/spatial.ts). */
const STALE_MS = 10 * 60_000;

/** Where a sprite stands among the others: nearer ones are drawn later. */
export const zOf = (depth: number) => (depth < -1e5 ? 1 : 10 + Math.round(depth * 8));

export interface Look { dress: Dress; name: string; color: string; id: ID; boss: boolean }

export const lookOfUser = (u: User): Look => ({ dress: dressOf(u.appearance, u.role === 'owner' ? 'suit' : 'casual'), name: u.name, color: u.color, id: u.id, boss: u.role === 'owner' });

/** A player's name tag: the colour dot, a speaker while they talk and a red dot while their mic is live. */
function NameTag({ look, you, world }: { look: Look; you?: boolean; world: Snapshot }) {
  const voice = useVoice();
  const speaking = !!voice.speaking[look.id];
  const live = world.voice.some((v) => v.userId === look.id && v.mic);
  return (
    <span className={`px-name ${speaking ? 'speaking' : ''}`} style={{ borderColor: look.color }}>
      {speaking ? <span role="img" aria-label="talking">🔊</span> : <i style={{ background: look.color }} />}
      {look.name}{look.boss ? ' 👑' : ''}{you ? ' (you)' : ''}
      {live && !speaking && <b className="px-mic" title="Mic on" aria-label="mic on" />}
    </span>
  );
}

/** A character standing, walking or sitting at a point of the floor. */
export function Person(props: { atlas: LoadedAtlas; size: Size; at: Point; heading: Point; walking: boolean; sitting?: boolean; look: Look; world: Snapshot; you?: boolean; glide?: boolean }) {
  const { atlas, size, at, look } = props;
  const [fw, fh] = atlas.avatars.frame;
  const [x, y] = project(size, at.i, at.j);
  const f = facing(props.heading);
  const row = props.sitting ? 0 : f.back ? -2 * fh : -fh;
  return (
    <div className={`px-person ${props.glide ? 'glide' : ''}`} style={{ left: x - fw / 2, top: y - 64, width: fw, height: fh, zIndex: zOf(depthOf(at.i, at.j)) }}>
      <span
        className={`px-sheet ${props.sitting ? 'px-idle' : props.walking ? 'px-walking' : 'px-stand'}`}
        style={{ backgroundImage: `url(${avatarUrl(atlas, look.dress)})`, backgroundPositionY: row, transform: !props.sitting && f.mirror ? 'scaleX(-1)' : undefined }}
      />
      <NameTag look={look} you={props.you} world={props.world} />
    </div>
  );
}

// ---------------------------------------------------------------- you

export interface WalkHandle {
  /** Walk to a tile (the nearest free one), then run `then`. False when there is no way there. */
  walkTo(target: Tile, then?: () => void): boolean;
}

/** Where you were on each floor, for coming back to it. */
const remembered = new Map<ID, Point>();

export const presence = (floorId: ID | null, mode: 'walk' | 'overview', position: [number, number, number], rotation: number) => client.request('presence', { floorId, mode, position, rotation }).catch(() => {});

/** You: your avatar, which walks to where you click and tells the other players (and the voice) where it is. */
export const You = forwardRef<WalkHandle, { atlas: LoadedAtlas; layout: PixelFloor; floorId: ID; world: Snapshot }>(function You(props, ref) {
  const { atlas, layout, floorId, world } = props;
  const grid = useMemo(() => ({ size: layout.size, blocked: layout.blocked }), [layout.size, layout.blocked]);
  const plan = useRef(layout.plan);
  plan.current = layout.plan;
  const sent = useRef(0);
  const tell = (at: Point, heading: Point) => { const m = toMeters(plan.current, at); presence(floorId, 'walk', [m.x, 0, m.z], yawOf(heading)); };
  const walk = useWalk(grid, (s, now) => {
    // While walking, every few frames; on stopping, once more, so the others see where you stopped.
    if (!s.walking || now - sent.current > SEND_MS) { sent.current = now; tell(s.at, s.heading); }
  });
  const me = world.users.find((u) => u.id === world.you.id) ?? world.you;
  useImperativeHandle(ref, () => ({ walkTo: (target, then) => walk.walkTo(target, then) }));

  // Arriving on a floor: where you were, or by the boss room's door. Leaving it: park, so the others see you stop.
  useEffect(() => {
    const spawn = nearestFree(grid, layout.spawn);
    walk.place(remembered.get(floorId) ?? (spawn ? centreOf(spawn) : { i: 0.5, j: 0.5 }));
    tell(walk.at.current, walk.heading.current);
    return () => {
      remembered.set(floorId, walk.at.current);
      presence(floorId, 'overview', [0, 0, 0], 0);
    };
  }, [floorId]); // eslint-disable-line react-hooks/exhaustive-deps

  const t = walk.target;
  return (
    <>
      {t && (
        <svg className="px-target" width="64" height="32" style={{ left: project(layout.size, t.i + 0.5, t.j + 0.5)[0] - 32, top: project(layout.size, t.i + 0.5, t.j + 0.5)[1] - 16 }} aria-hidden>
          <polygon points="32,1 63,16 32,31 1,16" />
        </svg>
      )}
      <Person atlas={atlas} size={layout.size} at={walk.shown.at} heading={walk.shown.heading} walking={walk.shown.walking} look={lookOfUser(me)} world={world} you />
    </>
  );
});

// ---------------------------------------------------------------- the others

function Walker({ atlas, layout, user, position, rotation, world }: { atlas: LoadedAtlas; layout: PixelFloor; user: User; position: [number, number, number]; rotation: number; world: Snapshot }) {
  const at = toTile(layout.plan, position[0], position[2]);
  const [moving, setMoving] = useState<Point | null>(null);
  const prev = useRef<Point>(at);
  // Presence arrives a few times a second: they walk while it changes, towards where it changes to.
  useEffect(() => {
    const d = { i: at.i - prev.current.i, j: at.j - prev.current.j };
    prev.current = at;
    const len = Math.hypot(d.i, d.j);
    if (len < 0.02) return;
    setMoving({ i: d.i / len, j: d.j / len });
    const t = setTimeout(() => setMoving(null), 400);
    return () => clearTimeout(t);
  }, [at.i, at.j]); // eslint-disable-line react-hooks/exhaustive-deps
  return <Person atlas={atlas} size={layout.size} at={at} heading={moving ?? headingOf(rotation)} walking={!!moving} look={lookOfUser(user)} world={world} glide />;
}

/**
 * Everyone else on this floor: players walking where they are; the others parked as in the other views: the boss behind the executive
 * desk (a player who walks nowhere, on the campus or at a monitor), everyone else by the elevator.
 */
export function Others({ atlas, world, floorId, layout }: { atlas: LoadedAtlas; world: Snapshot; floorId: ID; layout: PixelFloor }) {
  const here = world.presence.filter((p) => p.floorId === floorId && Date.now() - p.ts < STALE_MS);
  let lobbyIndex = 0;
  return (
    <>
      {here.map((p) => {
        const user = world.users.find((u) => u.id === p.userId);
        if (!user?.online || user.id === world.you.id) return null;
        if (p.mode === 'walk') return <Walker key={user.id} atlas={atlas} layout={layout} user={user} position={p.position} rotation={p.rotation} world={world} />;
        if (user.role === 'owner') {
          const seat = layout.bossSeat;
          return <Person key={user.id} atlas={atlas} size={layout.size} at={{ i: seat.i + 0.1, j: seat.j }} heading={{ i: 1, j: 0 }} walking={false} sitting look={lookOfUser(user)} world={world} />;
        }
        const spot = layout.lobby(lobbyIndex++);
        return <Person key={user.id} atlas={atlas} size={layout.size} at={spot} heading={{ i: 0, j: 1 }} walking={false} look={lookOfUser(user)} world={world} />;
      })}
    </>
  );
}
