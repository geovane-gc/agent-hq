import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { Label } from './Label.tsx';
import { Model } from './models.tsx';
import type { FloorTheme, Task } from '@agent-hq/protocol';
import { fixtures, meetingRoom, WALL_HEIGHT, windowSpots, type BalconyFront, type FloorPlan } from './layout.ts';
import type { Interactable } from './interact.ts';
import { Backdrop, ceilingColors, StyledFloor, StyledWall, useViewTexture } from './decor/RoomStyle.tsx';
import { GlowPlant } from './mothertree/Flora.tsx';

const WALL_H = WALL_HEIGHT;
const CUTAWAY_H = 0.25;
/** The round opening in the ceiling the Mother Tree grows through. */
export const ATRIUM_RADIUS = 3.8;

function Glass(props: { from: [number, number]; to: [number, number] }) {
  const [x1, z1] = props.from;
  const [x2, z2] = props.to;
  const len = Math.hypot(x2 - x1, z2 - z1);
  const angle = Math.atan2(z2 - z1, x2 - x1);
  return (
    <group position={[(x1 + x2) / 2, 0, (z1 + z2) / 2]} rotation={[0, -angle, 0]}>
      <mesh position={[0, 1.25, 0]} raycast={() => null}>
        <boxGeometry args={[len, 2.5, 0.04]} />
        <meshPhysicalMaterial color="#bfe3ff" transparent opacity={0.22} roughness={0.05} />
      </mesh>
      <mesh position={[0, 2.5, 0]}>
        <boxGeometry args={[len, 0.06, 0.08]} />
        <meshStandardMaterial color="#5a5f6a" metalness={0.2} />
      </mesh>
    </group>
  );
}

/** Within this distance of the door (first person), it slides open. */
const DOOR_SENSE = 2.6;

/**
 * The sliding glass door out to the balcony, in the front wall at z: a dark
 * metal frame and one glass leaf that slides open (to the left, inside the
 * fixed glass) when you walk up to it.
 */
function SlidingDoor({ door, z }: { door: { minX: number; maxX: number }; z: number }) {
  const leaf = useRef<THREE.Group>(null);
  const open = useRef(0);
  const { camera } = useThree();
  const width = door.maxX - door.minX;
  const cx = (door.minX + door.maxX) / 2;
  useFrame((_, dt) => {
    const near = Math.abs(camera.position.x - cx) < width / 2 + DOOR_SENSE && Math.abs(camera.position.z - z) < DOOR_SENSE && camera.position.y < WALL_H;
    open.current = THREE.MathUtils.damp(open.current, near ? 1 : 0, 6, dt);
    if (leaf.current) leaf.current.position.x = -open.current * (width - 0.12);
  });
  const metal = <meshStandardMaterial color="#4a505c" metalness={0.4} roughness={0.4} />;
  return (
    <group position={[cx, 0, z]}>
      {[-width / 2, width / 2].map((x) => (
        <mesh key={x} position={[x, 1.25, 0]} castShadow>
          <boxGeometry args={[0.07, 2.5, 0.12]} />
          {metal}
        </mesh>
      ))}
      <mesh position={[0, 2.5, 0]}>
        <boxGeometry args={[width + 0.07, 0.08, 0.12]} />
        {metal}
      </mesh>
      <mesh position={[0, 0.006, 0]} receiveShadow>
        <boxGeometry args={[width, 0.012, 0.2]} />
        {metal}
      </mesh>
      {/* the leaf runs on the inside of the wall */}
      <group ref={leaf} position={[0, 0, -0.07]}>
        <mesh position={[0, 1.24, 0]} raycast={() => null}>
          <boxGeometry args={[width - 0.04, 2.44, 0.03]} />
          <meshPhysicalMaterial color="#bfe3ff" transparent opacity={0.22} roughness={0.05} depthWrite={false} />
        </mesh>
        {[-(width - 0.06) / 2, (width - 0.06) / 2].map((x) => (
          <mesh key={x} position={[x, 1.24, 0]}>
            <boxGeometry args={[0.05, 2.44, 0.04]} />
            {metal}
          </mesh>
        ))}
        {[0.04, 2.44].map((y) => (
          <mesh key={y} position={[0, y, 0]}>
            <boxGeometry args={[width - 0.04, 0.05, 0.04]} />
            {metal}
          </mesh>
        ))}
        <mesh position={[width / 2 - 0.12, 1.05, -0.04]}>
          <boxGeometry args={[0.03, 0.5, 0.03]} />
          <meshStandardMaterial color="#c9ccd2" metalness={0.7} roughness={0.3} />
        </mesh>
      </group>
    </group>
  );
}

function Window({ x, z, rotation, view }: { x: number; z: number; rotation: number; view: THREE.Texture }) {
  return (
    <group position={[x, 1.6, z]} rotation={[0, rotation, 0]}>
      <mesh>
        <boxGeometry args={[1.8, 1.4, 0.18]} />
        <meshStandardMaterial color="#d9dde3" />
      </mesh>
      <mesh position={[0, 0, 0.1]}>
        <planeGeometry args={[1.6, 1.2]} />
        <meshBasicMaterial map={view} toneMapped={false} />
      </mesh>
      <mesh position={[0, 0, 0.11]}>
        <boxGeometry args={[0.05, 1.2, 0.02]} />
        <meshStandardMaterial color="#d9dde3" />
      </mesh>
    </group>
  );
}

function Plant({ position, scale = 1, tall = false }: { position: [number, number, number]; scale?: number; tall?: boolean }) {
  return <Model name={tall ? 'plant_tall' : 'plant'} position={position} scale={scale} />;
}

function Whiteboard(props: { position: [number, number, number]; tasks: Task[]; interact: Interactable }) {
  const columns: Array<[Task['status'], string]> = [['todo', '#ffd84d'], ['in_progress', '#7cc7ff'], ['review', '#ffa94d'], ['done', '#8ce99a']];
  return (
    <group position={props.position} userData={{ interact: props.interact }}>
      <Model name="whiteboard" />
      {/* one sticky note per task (up to 8 per column) */}
      {columns.map(([status, color], c) => {
        const count = Math.min(8, props.tasks.filter((t) => t.status === status).length);
        return Array.from({ length: count }, (_, i) => (
          <mesh key={`${status}${i}`} position={[-1.35 + c * 0.8 + (i % 2) * 0.3, 2.05 - Math.floor(i / 2) * 0.27, 0.072]} rotation={[0, 0, ((i * 7) % 5 - 2) * 0.04]}>
            <boxGeometry args={[0.24, 0.22, 0.01]} />
            <meshStandardMaterial color={color} />
          </mesh>
        ));
      })}
      <Label position={[0, 2.55, 0.05]} center distanceFactor={15} zIndexRange={[10, 0]}>
        <button className="tag sign" onClick={props.interact.action}>📋 Task board</button>
      </Label>
    </group>
  );
}

function Elevator(props: { position: [number, number, number]; level: number; interact: Interactable }) {
  return (
    <group position={props.position} userData={{ interact: props.interact }}>
      <Model name="elevator" />
      <Label position={[0, 2.62, 0.2]} center distanceFactor={15} zIndexRange={[10, 0]}>
        <button className="tag sign elevator" onClick={props.interact.action}>🛗 {props.level}F</button>
      </Label>
    </group>
  );
}

function Lounge({ position, accent }: { position: [number, number, number]; accent: string }) {
  return (
    <group position={position}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.005, -0.2]} receiveShadow>
        <circleGeometry args={[1.7, 40]} />
        <meshStandardMaterial color={accent} roughness={1} transparent opacity={0.5} />
      </mesh>
      <Model name="sofa" position={[0, 0, -0.95]} />
      <Model name="coffee_table" position={[0, 0, 0.25]} />
      <Model name="floor_lamp" position={[-1.45, 0, -1.1]} />
      <Model name="coffee_machine" position={[2.2, 0, -1.0]} />
    </group>
  );
}

function BossRoom(props: { plan: FloorPlan; interact: Interactable; cutaway: boolean; unread: number }) {
  const b = props.plan.boss;
  const f = fixtures(props.plan);
  const cx = (b.minX + b.maxX) / 2;
  const cz = (b.minZ + b.maxZ) / 2;
  return (
    <group>
      {/* glass partitions with a door gap */}
      <Glass from={[b.maxX, b.minZ]} to={[b.maxX, b.maxZ - 1.4]} />
      {props.cutaway ? null : <Glass from={[b.minX, b.maxZ]} to={[b.maxX, b.maxZ]} />}
      {props.cutaway && (
        <mesh position={[cx, 0.1, b.maxZ]}>
          <boxGeometry args={[b.maxX - b.minX, 0.2, 0.06]} />
          <meshStandardMaterial color="#5a5f6a" />
        </mesh>
      )}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[cx, 0.006, cz]} receiveShadow>
        <planeGeometry args={[b.maxX - b.minX - 0.6, b.maxZ - b.minZ - 0.6]} />
        <meshStandardMaterial color="#3a2f2a" roughness={1} />
      </mesh>
      {/* executive desk, the boss facing the door */}
      <group position={f.bossDesk} rotation={[0, f.bossDeskRotation, 0]} userData={{ interact: props.interact }}>
        <Model name="boss_desk" position={[0, 0, -0.55]} />
        {[-0.42, 0.42].map((x) => (
          <Model key={x} name="monitor" position={[x, 0.795, -0.8]} rotation={[0, x * -0.6, 0]} />
        ))}
        <Model name="keyboard" position={[0, 0.795, -0.38]} />
        <Model name="boss_chair" position={[0, 0, 0.2]} />
        <Label position={[0, 1.32, -1.05]} center distanceFactor={15} zIndexRange={[10, 0]}>
          <button className="tag sign boss" onClick={props.interact.action}>
            👑 Boss computer{props.unread ? <span className="mail-badge">📧 {props.unread}</span> : null}
          </button>
        </Label>
      </group>
      <Plant position={f.bossPlant} scale={1.1} tall />
      <Model name="floor_lamp" position={f.bossLamp} />
    </group>
  );
}

/** A ceiling with light panels over the desks, for the first-person view. */
function Ceiling({ plan, panel, ceiling }: { plan: FloorPlan; panel: string; ceiling: string }) {
  const w = plan.maxX - plan.minX;
  const d = plan.maxZ - plan.minZ;
  const cx = plan.minX + w / 2;
  const cz = plan.minZ + d / 2;
  // The Mother Tree grows up through a round opening in the ceiling.
  const tree = plan.tree;
  const panels: Array<[number, number]> = [];
  for (let x = plan.minX + 2; x < plan.maxX - 1; x += 3) {
    for (let z = plan.minZ + 1.6; z < plan.maxZ - 1; z += 3) {
      if (tree && Math.hypot(x - tree.center[0], z - tree.center[2]) < ATRIUM_RADIUS + 0.9) continue;
      panels.push([x, z]);
    }
  }
  const geometry = useMemo(() => {
    if (!tree) return new THREE.PlaneGeometry(w, d);
    // Local x/y of the rotated plane are world x/z around the ceiling's center.
    const shape = new THREE.Shape();
    shape.moveTo(-w / 2, -d / 2).lineTo(w / 2, -d / 2).lineTo(w / 2, d / 2).lineTo(-w / 2, d / 2).closePath();
    const hole = new THREE.Path();
    hole.absarc(tree.center[0] - cx, tree.center[2] - cz, ATRIUM_RADIUS, 0, Math.PI * 2, false);
    shape.holes.push(hole);
    return new THREE.ShapeGeometry(shape, 48);
  }, [w, d, cx, cz, tree]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return (
    <group>
      <mesh position={[cx, WALL_H, cz]} rotation={[Math.PI / 2, 0, 0]} geometry={geometry}>
        <meshBasicMaterial color={ceiling} side={THREE.DoubleSide} />
      </mesh>
      {tree && (
        <mesh position={[tree.center[0], WALL_H + 0.15, tree.center[2]]} raycast={() => null}>
          <cylinderGeometry args={[ATRIUM_RADIUS, ATRIUM_RADIUS, 0.3, 48, 1, true]} />
          <meshBasicMaterial color={ceiling} side={THREE.DoubleSide} />
        </mesh>
      )}
      {panels.map(([x, z]) => (
        <mesh key={`${x},${z}`} position={[x, WALL_H - 0.02, z]} rotation={[Math.PI / 2, 0, 0]}>
          <planeGeometry args={[1.2, 0.6]} />
          <meshBasicMaterial color={panel} toneMapped={false} />
        </mesh>
      ))}
    </group>
  );
}

export function Room(props: {
  plan: FloorPlan;
  theme: FloorTheme;
  level: number;
  tasks: Task[];
  cutaway: boolean;
  onBoard: () => void;
  onElevator: () => void;
  onTerminal: (() => void) | null;
  /** Unread reports in your inbox, shown on the boss computer. */
  unread?: number;
  /** The balcony outside the front wall: a stretch of that wall is glass, with a sliding door out. */
  balcony: BalconyFront;
}) {
  const { plan, theme } = props;
  const { glass: glazing, door } = props.balcony;
  const f = fixtures(plan);
  const sideH = props.cutaway ? CUTAWAY_H : WALL_H;
  const glass = theme.wall === 'glass';
  const view = useViewTexture(theme);
  // Glass walls have no windows: the whole wall is one.
  const windows = useMemo(() => (glass ? { back: [], left: [] } : windowSpots(plan)), [plan, glass]);
  // The meeting room's wall screen hangs on the left wall: glass walls stay solid behind it (windowSpots skips it too).
  const meeting = useMemo(() => meetingRoom(plan), [plan]);
  const solidTheme = useMemo(() => (glass ? { ...theme, wall: 'paint' as const } : theme), [theme, glass]);

  const terminal: Interactable = props.onTerminal
    ? { label: 'Boss computer — mail', action: props.onTerminal }
    : { label: 'Boss computer', action: () => {} };

  return (
    <group>
      <StyledFloor plan={plan} theme={theme} />
      {!props.cutaway && <Ceiling plan={plan} {...ceilingColors(theme)} />}
      {/* the outside: through glass walls, and from the balcony (or its glass) when walking around */}
      {(glass || !props.cutaway) && <Backdrop plan={plan} theme={theme} cutaway={props.cutaway} />}
      {/* far below the balcony's railing: the street, fading into the haze */}
      {!props.cutaway && (
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[(plan.minX + plan.maxX) / 2, -6, plan.maxZ + 40]} raycast={() => null}>
          <planeGeometry args={[200, 80]} />
          <meshStandardMaterial color="#8d949c" roughness={1} />
        </mesh>
      )}
      {/* back and left walls are always full height; front and right are cut away in the overview */}
      <StyledWall from={[plan.minX, plan.minZ]} to={[plan.maxX, plan.minZ]} height={WALL_H} theme={theme} />
      <StyledWall from={[plan.minX, plan.minZ]} to={[plan.minX, meeting.minZ]} height={WALL_H} theme={theme} />
      <StyledWall from={[plan.minX, meeting.minZ]} to={[plan.minX, meeting.maxZ]} height={WALL_H} theme={solidTheme} />
      {meeting.maxZ < plan.maxZ - 0.01 && <StyledWall from={[plan.minX, meeting.maxZ]} to={[plan.minX, plan.maxZ]} height={WALL_H} theme={theme} />}
      <StyledWall from={[plan.maxX, plan.minZ]} to={[plan.maxX, plan.maxZ]} height={sideH} theme={theme} />
      {!props.cutaway ? (
        <>
          <StyledWall from={[plan.minX, plan.maxZ]} to={[glazing.minX, plan.maxZ]} height={sideH} theme={theme} />
          <Glass from={[glazing.minX, plan.maxZ]} to={[door.minX, plan.maxZ]} />
          <SlidingDoor door={door} z={plan.maxZ} />
          <Glass from={[door.maxX, plan.maxZ]} to={[glazing.maxX, plan.maxZ]} />
          <StyledWall from={[glazing.minX, plan.maxZ]} to={[glazing.maxX, plan.maxZ]} height={WALL_H - 2.5} theme={theme} y={2.5} />
          <StyledWall from={[glazing.maxX, plan.maxZ]} to={[plan.maxX, plan.maxZ]} height={sideH} theme={theme} />
        </>
      ) : (
        <>
          {/* cut away, with the doorway left open */}
          <StyledWall from={[plan.minX, plan.maxZ]} to={[door.minX, plan.maxZ]} height={sideH} theme={theme} />
          <StyledWall from={[door.maxX, plan.maxZ]} to={[plan.maxX, plan.maxZ]} height={sideH} theme={theme} />
          <mesh position={[(door.minX + door.maxX) / 2, 0.006, plan.maxZ]} receiveShadow>
            <boxGeometry args={[door.maxX - door.minX, 0.012, 0.2]} />
            <meshStandardMaterial color="#4a505c" metalness={0.4} roughness={0.4} />
          </mesh>
        </>
      )}
      {/* accent stripe */}
      {!glass && <mesh position={[(plan.minX + plan.maxX) / 2, 0.9, plan.minZ + 0.08]}>
        <boxGeometry args={[plan.maxX - plan.minX, 0.12, 0.02]} />
        <meshStandardMaterial color={theme.accentColor} />
      </mesh>}
      {windows.back.map((x) => <Window key={x} x={x} z={plan.minZ + 0.06} rotation={0} view={view} />)}
      {windows.left.map((z) => <Window key={z} x={plan.minX + 0.06} z={z} rotation={Math.PI / 2} view={view} />)}

      <Whiteboard position={f.whiteboard} tasks={props.tasks} interact={{ label: 'Task board', action: props.onBoard }} />
      <Elevator position={f.elevator} level={props.level} interact={{ label: 'Elevator — next floor', action: props.onElevator }} />
      <BossRoom plan={plan} interact={terminal} cutaway={props.cutaway} unread={props.unread ?? 0} />

      {theme.lounge && <Lounge position={f.lounge} accent={theme.accentColor} />}
      {/* Bioluminescent lighting (the Mother Tree theme) grows glowing alien plants instead. */}
      {theme.plants && f.plants.map((p, i) => (theme.lighting === 'bioluminescent'
        ? <GlowPlant key={i} position={p.position} scale={p.scale} tall={p.tall} />
        : <Plant key={i} position={p.position} scale={p.scale} tall={p.tall} />))}
    </group>
  );
}
