import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { QuadraticBezierLine } from '@react-three/drei';
import * as THREE from 'three';
import type { Beam } from '../orchestrationView.ts';
import type { Vec3 } from './layout.ts';

/** Hand-offs in flight: a dotted arc from the giver's desk to the receiver's, with a parcel travelling along it. */

const LIFT = 4.2;
const CHEST = 0.8;

function HandOff({ from, to }: { from: Vec3; to: Vec3 }) {
  const parcel = useRef<THREE.Mesh>(null);
  const line = useRef<{ material: { dashOffset: number } }>(null);
  const [a, m, b] = useMemo(() => {
    const start = new THREE.Vector3(from[0], from[1] + CHEST, from[2]);
    const end = new THREE.Vector3(to[0], to[1] + CHEST, to[2]);
    return [start, start.clone().lerp(end, 0.5).add(new THREE.Vector3(0, LIFT, 0)), end];
  }, [from, to]);
  const curve = useMemo(() => new THREE.QuadraticBezierCurve3(a, m, b), [a, m, b]);
  useFrame(({ clock }, dt) => {
    if (line.current) line.current.material.dashOffset -= dt * 1.5;
    parcel.current?.position.copy(curve.getPoint((clock.elapsedTime * 0.35) % 1));
  });
  return (
    <group>
      <QuadraticBezierLine ref={line as never} start={a} mid={m} end={b} color="#ffd23f" lineWidth={4} dashed dashSize={0.12} gapSize={0.1} />
      <mesh ref={parcel}>
        <boxGeometry args={[0.34, 0.24, 0.24]} />
        <meshBasicMaterial color="#ffffff" toneMapped={false} />
      </mesh>
    </group>
  );
}

export function Beams({ beams, spot }: { beams: Beam[]; spot: (agentId: string) => Vec3 | null }) {
  return (
    <>
      {beams.map((b) => {
        const from = spot(b.fromId), to = spot(b.toId);
        return from && to ? <HandOff key={b.key} from={from} to={to} /> : null;
      })}
    </>
  );
}
