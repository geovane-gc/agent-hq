import type { CSSProperties, MouseEvent, ReactNode } from 'react';
import type { Task, WhiteboardInfo } from '@agent-hq/protocol';
import { boardAt, useThumbnail, useWhiteboards } from '../whiteboards.ts';
import { faceStyle } from './face.ts';
import { project, sceneSize, TILE_M, type PixelFloor, type RoomPiece, type Size, type TileRect } from './layout.ts';

// What sets the boss room, the meeting room and the way out apart from the open plan, and what is shown on the boards.

const poly = (size: Size, pts: Array<[number, number, number?]>) => pts.map(([i, j, z]) => project(size, i, j, z ?? 0).join(',')).join(' ');

const carpet = (size: Size, r: TileRect, fill: string) => <polygon points={poly(size, [[r.i0 + 0.3, r.j0 + 0.3], [r.i1 - 0.3, r.j0 + 0.3], [r.i1 - 0.3, r.j1 - 0.3], [r.i0 + 0.3, r.j1 - 0.3]])} fill={fill} />;

/** The floors of the boss room and the meeting room, and the low walls the overview cuts the partitions down to. */
export function Interior({ layout }: { layout: PixelFloor }) {
  const { size, rooms, partitions } = layout;
  const scene = sceneSize(size);
  const H = 11, T = 0.12;
  return (
    <svg className="px-mats" width={scene.w} height={scene.h} aria-hidden>
      {carpet(size, rooms.boss, '#3a2f2a')}
      {carpet(size, rooms.meeting, '#2f3a4a')}
      {partitions.filter((p) => !p.glass).map((p, n) => {
        const along = p.j0 === p.j1;
        // A wall along i shows its +j face, one along j its +i face; both show their top.
        const top = along ? [[p.i0, p.j0 - T, H], [p.i1, p.j0 - T, H], [p.i1, p.j0 + T, H], [p.i0, p.j0 + T, H]] as Array<[number, number, number]> : [[p.i0 - T, p.j0, H], [p.i0 + T, p.j0, H], [p.i0 + T, p.j1, H], [p.i0 - T, p.j1, H]] as Array<[number, number, number]>;
        const side = along ? [[p.i0, p.j0 + T, 0], [p.i1, p.j0 + T, 0], [p.i1, p.j0 + T, H], [p.i0, p.j0 + T, H]] as Array<[number, number, number]> : [[p.i0 + T, p.j0, 0], [p.i0 + T, p.j1, 0], [p.i0 + T, p.j1, H], [p.i0 + T, p.j0, H]] as Array<[number, number, number]>;
        return (
          <g key={n} stroke="#221a1e">
            <polygon points={poly(size, side)} fill={along ? '#b9b4a6' : '#9a9588'} />
            <polygon points={poly(size, top)} fill="#e8e2d6" />
          </g>
        );
      })}
    </svg>
  );
}

/** The boss room's glass, seen through: drawn over what stands behind it. */
export function Glass({ layout }: { layout: PixelFloor }) {
  const { size, partitions } = layout;
  const scene = sceneSize(size);
  const H = 70;
  return (
    <svg className="px-glass" width={scene.w} height={scene.h} aria-hidden>
      {partitions.filter((p) => p.glass).map((p, n) => (
        <g key={n}>
          <polygon points={poly(size, [[p.i0, p.j0, 0], [p.i1, p.j1, 0], [p.i1, p.j1, H], [p.i0, p.j0, H]])} fill="rgb(191 227 255 / 0.22)" stroke="#dfe9ef" />
          <polyline points={poly(size, [[p.i0, p.j0, H], [p.i1, p.j1, H]])} fill="none" stroke="#5a5f6a" strokeWidth="3" />
        </g>
      ))}
    </svg>
  );
}

/** A sliding glass door in the plane j = `j` (the front wall out to the balcony, or the balcony's way back in), over `i0`..`i1`. */
export function Door(props: { size: Size; i0: number; i1: number; j: number; lit?: boolean; label: ReactNode; title: string; onOpen: () => void; clickable: boolean }) {
  const { size, i0, i1, j: J } = props;
  const scene = sceneSize(size);
  const H = 88;
  const [x0, y0] = project(size, i0, J, H);
  const [x1] = project(size, i1, J, 0);
  const mid = (i0 + i1) / 2;
  return (
    <>
      <svg className="px-door" width={scene.w} height={scene.h} aria-hidden>
        <polygon points={poly(size, [[i0, J, 0], [i1, J, 0], [i1, J, H], [i0, J, H]])} fill={props.lit ? 'rgb(255 233 168 / 0.9)' : 'rgb(191 227 255 / 0.28)'} />
        <g stroke="#4a505c" strokeWidth="3" fill="none">
          <polyline points={poly(size, [[i0, J, 0], [i0, J, H], [i1, J, H], [i1, J, 0]])} />
          <polyline points={poly(size, [[mid, J, 0], [mid, J, H]])} strokeWidth="2" />
        </g>
      </svg>
      <Sign style={{ left: (x0 + x1) / 2, top: y0 - 8 }} onClick={props.clickable ? props.onOpen : undefined} title={props.title}>{props.label}</Sign>
    </>
  );
}

/** A label over something in the room: a button when it can be used. */
export function Sign(props: { children: ReactNode; onClick?: (e: MouseEvent) => void; title?: string; className?: string; style?: CSSProperties }) {
  return props.onClick
    ? <button type="button" className={`px-sign px-hit ${props.className ?? ''}`} style={props.style} onClick={props.onClick} title={props.title}>{props.children}</button>
    : <span className={`px-sign ${props.className ?? ''}`} style={props.style}>{props.children}</span>;
}

// ---------------------------------------------------------------- boards

const COLUMNS: Array<[Task['status'], string]> = [['todo', '#ffd84d'], ['in_progress', '#7cc7ff'], ['review', '#ffa94d'], ['done', '#8ce99a']];

/** One sticky note per task (up to 8 a column) on the task board, as on the 3D whiteboard. */
export function Stickies({ size, piece, tasks }: { size: Size; piece: RoomPiece; tasks: Task[] }) {
  const left = piece.i - 2;
  return (
    <>
      {COLUMNS.flatMap(([status, color], c) => {
        const count = Math.min(8, tasks.filter((t) => t.status === status).length);
        return Array.from({ length: count }, (_, n) => (
          <i
            key={`${status}${n}`}
            className="px-sticky"
            style={{ ...faceStyle(size, { wall: 'back', at: 0.14, from: left + (0.14 + 0.76 * c + (n % 2) * 0.36) / TILE_M, to: left + (0.14 + 0.76 * c + (n % 2) * 0.36 + 0.28) / TILE_M, top: 86 - Math.floor(n / 2) * 10, bottom: 86 - Math.floor(n / 2) * 10 - 8 }), background: color }}
          />
        ));
      })}
    </>
  );
}

/** The picture of the board hanging at a spot, over the white of the sprite. */
export function BoardPicture(props: { size: Size; spot: string; face: Parameters<typeof faceStyle>[1] }) {
  const boards = useWhiteboards();
  const board: WhiteboardInfo | undefined = boardAt(boards, props.spot);
  const picture = useThumbnail(board);
  if (!picture) return null;
  return <img className="px-picture" src={picture} alt="" draggable={false} style={faceStyle(props.size, props.face)} />;
}
