import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { Agent } from '@agent-hq/protocol';
import { hash01 } from '../../agentUtil.ts';
import { toWorld, type Clearing, type Slot, type Vec3 } from '../layout.ts';
import { Character } from '../models.tsx';
import { treeGlow } from './glow.ts';

// An agent reading the company's brain (agent.prayer, set by the server when
// it reads brand-brain.md or a file in a "brain" folder) gets up, walks to the
// Mother Tree and kneels before it; a beam of light joins them while it
// prays, and the tree glows brighter. Then it walks back to its desk.

type Phase = 'desk' | 'going' | 'kneeling' | 'returning';

const WALK_SPEED = 1.7;
/** Kneels at least this long, even for one quick read. */
const MIN_KNEEL = 4;
/** Where kneelers kneel: this far from the trunk, spread around its front. */
const KNEEL_RADIUS = 3.2;
/** Where the beam enters the trunk. */
const BEAM_TOP = 2.4;

/** Where this desk's agent kneels: in front of the tree (+z), neighbours side by side. */
function kneelSpot(clearing: Clearing, index: number): { position: Vec3; heading: number } {
  const offset = (index % 2 ? 1 : -1) * Math.ceil(index / 2) * 0.32;
  const angle = Math.PI / 2 + offset;
  const r = Math.min(KNEEL_RADIUS, clearing.radius - 0.4);
  const position: Vec3 = [clearing.center[0] + Math.cos(angle) * r, 0, clearing.center[2] + Math.sin(angle) * r];
  // The character faces -Z: the heading that turns -Z towards the trunk.
  return { position, heading: Math.atan2(position[0] - clearing.center[0], position[2] - clearing.center[2]) };
}

/**
 * From the chair to the kneeling spot: up out of the chair, into the aisle in
 * front of the desk's row, along it to the clearing, then across the clearing
 * to the spot (the trunk stays to one side).
 */
function pilgrimRoute(slot: Slot, clearing: Clearing, spot: Vec3): Vec3[] {
  const chair = toWorld(slot.position, slot.rotation, [0, 0, 0.08]);
  const up = toWorld(slot.position, slot.rotation, [0, 0, 0.75]);
  const lane = slot.position[2] + 1.15;
  const side = Math.sign(up[0] - clearing.center[0]) || 1;
  const sx = clearing.center[0] + side * Math.min(2.6, clearing.radius - 0.6);
  const route: Vec3[] = [chair, up, [up[0], 0, lane], [sx, 0, lane], [sx, 0, spot[2]], spot];
  return route.filter((p, i) => i === 0 || Math.hypot(p[0] - route[i - 1][0], p[2] - route[i - 1][2]) > 0.05);
}

/** The light joining a kneeling agent to the tree: a bright core in a soft glow, flickering with the tree. */
function Beam({ from, to }: { from: THREE.Vector3; to: THREE.Vector3 }) {
  const group = useRef<THREE.Group>(null);
  // Brighter than white (no tone mapping), so it blooms; the glow around it is additive.
  const core = useMemo(() => new THREE.MeshBasicMaterial({ color: new THREE.Color('#f4e4ff').multiplyScalar(2.2), toneMapped: false, transparent: true, opacity: 0, depthWrite: false }), []);
  const glow = useMemo(() => new THREE.MeshBasicMaterial({ color: new THREE.Color('#b26bff').multiplyScalar(1.6), toneMapped: false, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }), []);
  useEffect(() => () => { core.dispose(); glow.dispose(); }, [core, glow]);
  const length = from.distanceTo(to);
  useEffect(() => {
    const g = group.current;
    if (!g) return;
    g.position.copy(from).add(to).multiplyScalar(0.5);
    // Cylinders run along Y: turn Y onto the beam's direction.
    g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), to.clone().sub(from).normalize());
  }, [from, to]);
  const born = useRef<number | null>(null);
  useFrame(({ clock }) => {
    born.current ??= clock.elapsedTime;
    const fade = Math.min(1, (clock.elapsedTime - born.current) / 0.8);
    const flicker = 0.85 + 0.15 * Math.sin(clock.elapsedTime * 9) + 0.2 * treeGlow.level();
    core.opacity = fade * 0.95 * flicker;
    glow.opacity = fade * 0.55 * flicker;
  });
  return (
    <group ref={group}>
      <mesh material={core} raycast={() => null}><cylinderGeometry args={[0.045, 0.06, length, 10, 1, true]} /></mesh>
      <mesh material={glow} raycast={() => null}><cylinderGeometry args={[0.16, 0.24, length, 14, 1, true]} /></mesh>
    </group>
  );
}

export function Pilgrim(props: { agent: Agent; slot: Slot; clearing: Clearing; onAway: (id: string, away: boolean) => void }) {
  const { agent, slot, clearing, onAway } = props;
  const praying = !!agent.prayer && agent.status !== 'offline';
  const spot = useMemo(() => kneelSpot(clearing, slot.index), [clearing, slot.index]);
  const route = useMemo(() => pilgrimRoute(slot, clearing, spot.position), [slot, clearing, spot]);
  const [phase, setPhase] = useState<Phase>('desk');
  const group = useRef<THREE.Group>(null);
  const leg = useRef(0);
  const kneltAt = useRef(0);
  const path = useRef<Vec3[]>(route);

  // A read of the brain sends the agent (back) to the tree.
  useEffect(() => {
    if (praying && (phase === 'desk' || phase === 'returning')) setPhase('going');
  }, [praying, phase]);

  // The desk shows the seated agent only while it's there.
  useEffect(() => { onAway(agent.id, phase !== 'desk'); }, [phase, agent.id, onAway]);
  useEffect(() => () => onAway(agent.id, false), [agent.id, onAway]);

  // Kneeling counts towards the tree's glow.
  useEffect(() => {
    if (phase !== 'kneeling') return;
    treeGlow.praying++;
    return () => { treeGlow.praying--; };
  }, [phase]);

  // Starting a walk: follow the route (or its reverse) from the waypoint after the nearest one.
  useEffect(() => {
    const g = group.current;
    if (phase !== 'going' && phase !== 'returning') return;
    path.current = phase === 'going' ? route : [...route].reverse();
    if (!g) { leg.current = 1; return; }
    const near = path.current.map((p) => Math.hypot(p[0] - g.position.x, p[2] - g.position.z));
    leg.current = Math.min(path.current.length - 1, near.indexOf(Math.min(...near)) + 1);
  }, [phase, route]);

  useFrame(({ clock }, dt) => {
    const g = group.current;
    if (!g) return;
    if (phase === 'kneeling') {
      g.position.set(...spot.position);
      g.rotation.y += Math.atan2(Math.sin(spot.heading - g.rotation.y), Math.cos(spot.heading - g.rotation.y)) * Math.min(1, dt * 6);
      if (!praying && clock.elapsedTime - kneltAt.current > MIN_KNEEL) setPhase('returning');
      return;
    }
    if (phase !== 'going' && phase !== 'returning') return;
    const points = path.current;
    // Keeps pace on slow machines; a long stall (another tab) still never jumps more than a step or two.
    let step = WALK_SPEED * Math.min(dt, 0.2);
    let heading = g.rotation.y;
    while (step > 0) {
      const to = new THREE.Vector3(...points[leg.current]);
      const delta = to.sub(g.position);
      delta.y = 0;
      const distance = delta.length();
      if (distance <= 0.03) {
        if (leg.current >= points.length - 1) {
          if (phase === 'going') { kneltAt.current = clock.elapsedTime; setPhase('kneeling'); }
          else setPhase(praying ? 'going' : 'desk');
          return;
        }
        leg.current++;
        continue;
      }
      heading = Math.atan2(-delta.x, -delta.z);
      g.position.add(delta.normalize().multiplyScalar(Math.min(distance, step)));
      step -= Math.min(distance, step);
    }
    g.rotation.y += Math.atan2(Math.sin(heading - g.rotation.y), Math.cos(heading - g.rotation.y)) * Math.min(1, dt * 8);
  });

  const beam = useMemo(() => ({
    from: new THREE.Vector3(spot.position[0], 0.82, spot.position[2]),
    to: new THREE.Vector3(clearing.center[0], BEAM_TOP, clearing.center[2]),
  }), [spot, clearing]);

  if (phase === 'desk') return null;
  return (
    <>
      <group ref={group} position={route[0]} rotation={[0, slot.rotation, 0]}>
        <Character appearance={agent.appearance} clip={phase === 'kneeling' ? 'Kneel' : 'Walk'} phase={hash01(agent.id)} />
      </group>
      {phase === 'kneeling' && <Beam from={beam.from} to={beam.to} />}
    </>
  );
}
