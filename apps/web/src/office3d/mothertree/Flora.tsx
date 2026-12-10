import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { Clearing, Vec3 } from '../layout.ts';
import { treeGlow } from './glow.ts';

// Bioluminescent plants for the Mother Tree theme: glowing alien plants in
// place of the potted ones, and clusters of glowing mushrooms around the
// clearing. Every plant shares a handful of materials, pulsing with the tree.

const CYAN = new THREE.Color('#38f0ff');
const VIOLET = new THREE.Color('#b26bff');

/** Shared by every plant; their glow is driven once a frame by <FloraPulse>. */
const materials = {
  pot: new THREE.MeshStandardMaterial({ color: '#17121f', roughness: 0.6, metalness: 0.2 }),
  frond: new THREE.MeshStandardMaterial({ color: '#0d2a33', emissive: CYAN, emissiveIntensity: 0.9, roughness: 0.5, side: THREE.DoubleSide }),
  bulb: new THREE.MeshBasicMaterial({ color: new THREE.Color('#9ffaff').multiplyScalar(2), toneMapped: false }),
  stem: new THREE.MeshStandardMaterial({ color: '#1c1630', emissive: VIOLET, emissiveIntensity: 0.25, roughness: 0.7 }),
  cap: new THREE.MeshStandardMaterial({ color: '#1a1036', emissive: VIOLET, emissiveIntensity: 1.4, roughness: 0.4 }),
  capCyan: new THREE.MeshStandardMaterial({ color: '#0b2a33', emissive: CYAN, emissiveIntensity: 1.3, roughness: 0.4 }),
};

const geometries = {
  pot: new THREE.CylinderGeometry(0.2, 0.15, 0.32, 14),
  // A curling frond: a thin cone, bent by placing it tilted.
  frond: new THREE.ConeGeometry(0.035, 1, 5, 1, true).translate(0, 0.5, 0),
  bulb: new THREE.SphereGeometry(0.04, 8, 6),
  stem: new THREE.CylinderGeometry(0.025, 0.04, 1, 6).translate(0, 0.5, 0),
  cap: new THREE.SphereGeometry(1, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2),
};

/** Makes every plant breathe with the tree. Mount once. */
export function FloraPulse() {
  useFrame(() => {
    const g = treeGlow.level();
    materials.frond.emissiveIntensity = 0.7 + 0.6 * g;
    materials.cap.emissiveIntensity = 1.1 + 0.9 * g;
    materials.capCyan.emissiveIntensity = 1.0 + 0.8 * g;
    materials.stem.emissiveIntensity = 0.2 + 0.2 * g;
  });
  return null;
}

/** A potted alien plant: glowing cyan fronds fanning out, each with a light at its tip. */
export function GlowPlant({ position, scale = 1, tall = false }: { position: Vec3; scale?: number; tall?: boolean }) {
  const fronds = useMemo(() => {
    const count = tall ? 9 : 7;
    return Array.from({ length: count }, (_, i) => {
      const a = (i / count) * Math.PI * 2 + (i % 2) * 0.3;
      const tilt = 0.25 + (i % 3) * 0.18;
      const length = (tall ? 1.3 : 0.75) * (0.75 + ((i * 37) % 10) / 30);
      const dir = new THREE.Vector3(Math.sin(tilt) * Math.cos(a), Math.cos(tilt), Math.sin(tilt) * Math.sin(a));
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      return { q, length, tip: dir.multiplyScalar(length) };
    });
  }, [tall]);
  return (
    <group position={position} scale={scale}>
      <mesh geometry={geometries.pot} material={materials.pot} position={[0, 0.16, 0]} castShadow receiveShadow />
      <group position={[0, 0.3, 0]}>
        {fronds.map((f, i) => (
          <group key={i}>
            <mesh geometry={geometries.frond} material={materials.frond} quaternion={f.q} scale={[1, f.length, 1]} raycast={() => null} />
            <mesh geometry={geometries.bulb} material={materials.bulb} position={f.tip} raycast={() => null} />
          </group>
        ))}
      </group>
    </group>
  );
}

/** Clusters of glowing mushrooms around the edge of the clearing, clear of the kneeling spots; two cyan lights among them. */
export function Mushrooms({ clearing }: { clearing: Clearing }) {
  const stems = useRef<THREE.InstancedMesh>(null);
  const caps = useRef<THREE.InstancedMesh>(null);
  const capsCyan = useRef<THREE.InstancedMesh>(null);
  const items = useMemo(() => {
    let seed = 41;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const out: Array<{ p: Vec3; h: number; r: number; cyan: boolean }> = [];
    const clusters = 14;
    for (let c = 0; c < clusters; c++) {
      const a = (c / clusters) * Math.PI * 2 + rand() * 0.3;
      // Keep the front (+z, where agents kneel) open.
      if (Math.abs(Math.atan2(Math.sin(a - Math.PI / 2), Math.cos(a - Math.PI / 2))) < 0.9) continue;
      const r = clearing.radius - 0.35 - rand() * 0.6;
      const cx = clearing.center[0] + Math.cos(a) * r;
      const cz = clearing.center[2] + Math.sin(a) * r;
      const n = 3 + Math.floor(rand() * 4);
      for (let k = 0; k < n; k++) {
        out.push({ p: [cx + (rand() - 0.5) * 0.6, 0, cz + (rand() - 0.5) * 0.6], h: 0.12 + rand() * 0.35, r: 0.06 + rand() * 0.11, cyan: rand() < 0.4 });
      }
    }
    return out;
  }, [clearing]);
  const violet = items.filter((m) => !m.cyan);
  const cyan = items.filter((m) => m.cyan);

  useEffect(() => {
    const o = new THREE.Object3D();
    items.forEach((m, i) => {
      o.position.set(...m.p);
      o.rotation.set(0, 0, 0);
      o.scale.set(1, m.h, 1);
      o.updateMatrix();
      stems.current?.setMatrixAt(i, o.matrix);
    });
    const place = (mesh: THREE.InstancedMesh | null, list: typeof items) => {
      list.forEach((m, i) => {
        o.position.set(m.p[0], m.h, m.p[2]);
        o.scale.set(m.r, m.r * 0.6, m.r);
        o.updateMatrix();
        mesh?.setMatrixAt(i, o.matrix);
      });
      if (mesh) mesh.instanceMatrix.needsUpdate = true;
    };
    if (stems.current) stems.current.instanceMatrix.needsUpdate = true;
    place(caps.current, violet);
    place(capsCyan.current, cyan);
  }, [items, violet, cyan]);

  // Two cyan lights among the mushrooms, left and right of the tree (no shadows: cheap).
  const lights: Vec3[] = [
    [clearing.center[0] - clearing.radius * 0.7, 0.5, clearing.center[2] - 0.6],
    [clearing.center[0] + clearing.radius * 0.7, 0.5, clearing.center[2] - 0.6],
  ];
  return (
    <group>
      <instancedMesh ref={stems} args={[geometries.stem, materials.stem, items.length]} raycast={() => null} frustumCulled={false} />
      <instancedMesh ref={caps} args={[geometries.cap, materials.cap, violet.length]} raycast={() => null} frustumCulled={false} />
      <instancedMesh ref={capsCyan} args={[geometries.cap, materials.capCyan, cyan.length]} raycast={() => null} frustumCulled={false} />
      {lights.map((p, i) => <pointLight key={i} position={p} color={CYAN} intensity={3} distance={6} decay={1.8} />)}
    </group>
  );
}
