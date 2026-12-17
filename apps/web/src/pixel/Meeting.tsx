import { useEffect, useRef, type CSSProperties } from 'react';
import type { Floor, Snapshot } from '@agent-hq/protocol';
import { openScreen, shareScreen, useVoice, voice } from '../voice/engine.ts';
import { faceStyle } from './face.ts';
import { project, type RoomPiece, type Size } from './layout.ts';
import { Sign } from './Rooms.tsx';

/** Plays a MediaStream, letterboxed into the screen. */
function Video({ stream, style }: { stream: MediaStream; style: CSSProperties }) {
  const el = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const v = el.current!;
    v.srcObject = stream;
    void v.play().catch(() => {});
    return () => { v.pause(); v.srcObject = null; };
  }, [stream]);
  return <video ref={el} className="px-video" style={style} muted playsInline autoPlay />;
}

/**
 * The meeting room's wall screen: the meeting's shared screen, and the sign that joins the meeting, shares your screen or opens the
 * shared one full size (what clicking the 3D screen did).
 */
export function MeetingScreen({ world, floor, size, piece }: { world: Snapshot; floor: Floor; size: Size; piece: RoomPiece }) {
  const v = useVoice();
  const share = world.screenShares.find((s) => s.floorId === floor.id);
  const here = v.meetingFloorId === floor.id;
  const stream = here && v.screen?.share.floorId === floor.id ? v.screen.stream : null;
  const sharer = share ? (share.userId === world.you.id ? 'You' : world.users.find((u) => u.id === share.userId)?.name ?? 'Someone') : null;
  const act = () => {
    if (stream) openScreen();
    else if (!here) voice.joinMeeting(floor.id);
    else if (!share && v.joined) shareScreen();
  };
  const half = 1.7125;
  const face = { wall: 'left' as const, at: 0.09, from: piece.j - half, to: piece.j + half, top: 78, bottom: 30 };
  const [x, y] = project(size, 0.09, piece.j, 90);
  return (
    <>
      {stream && <Video stream={stream} style={faceStyle(size, face)} />}
      <Sign style={{ left: x, top: y }} onClick={act} className="screen" title={stream ? 'Open the shared screen full size' : here ? 'The meeting room screen' : 'Join the meeting'}>
        {stream
          ? '🖥 Shared screen · open'
          : share
            ? <><span className="rec-dot" aria-hidden /> {sharer} {share.userId === world.you.id ? 'are' : 'is'} sharing{here ? '' : ' · Join meeting'}</>
            : <>🎥 Meeting room{here && v.joined ? ' · Share screen' : ''}</>}
      </Sign>
    </>
  );
}
