import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { toWorld, type Clearing, type Slot, type Vec3 } from '../layout.ts';
import { treeGlow } from './glow.ts';

// The Mother Tree's roots: one to every desk, so every agent is connected
// to the company's brain, plus a few short ones that just spread out. All of
// them are one merged mesh with one material; pulses of light run along them
// from the tree to the desks in the shader.

/** Thickness where a root leaves the trunk, and at its tip. */
const ROOT_BASE = 0.27;
const ROOT_TIP = 0.045;
/** Where roots leave the trunk, from its center. */
const TRUNK_RADIUS = 0.9;
const RADIAL = 7;

interface RootSpec {
  curve: THREE.CatmullRomCurve3;
  base: number;
  tip: number;
  /** 1 for a staffed desk's root, dimmer for empty desks and decorative roots. */
  active: number;
  seed: number;
}

function rng(seed: number) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647);
}

/**
 * A root along the floor from the trunk through `via` (the last point is its
 * tip): it arches up where it leaves the trunk, meanders on its way out of the
 * clearing and then follows the waypoints, hugging the floor.
 */
function rootCurve(center: Vec3, via: Vec3[], rand: () => number) {
  const first = via[0];
  const dx = first[0] - center[0];
  const dz = first[2] - center[2];
  const length = Math.hypot(dx, dz);
  const ux = dx / length;
  const uz = dz / length;
  const start: Vec3 = [center[0] + ux * TRUNK_RADIUS, 0, center[2] + uz * TRUNK_RADIUS];
  const points: THREE.Vector3[] = [];
  const steps = Math.max(3, Math.round(length / 1.3));
  for (let i = 0; i < steps; i++) {
    const t = i / steps;
    // Sideways wander, none at either end.
    const side = Math.sin(t * Math.PI) * (rand() - 0.5) * Math.min(1.6, length * 0.3);
    const x = start[0] + (first[0] - start[0]) * t - uz * side;
    const z = start[2] + (first[2] - start[2]) * t + ux * side;
    // Arches out of the ground near the trunk.
    const y = 0.36 * Math.pow(1 - t, 3) * (i === 0 ? 1.5 : 1);
    points.push(new THREE.Vector3(x, y, z));
  }
  for (const p of via) points.push(new THREE.Vector3(p[0], 0, p[2]));
  return new THREE.CatmullRomCurve3(points, false, 'centripetal');
}

/**
 * The way to a desk: out of the clearing into the aisle in front of or behind
 * its row (alternating by pod, so roots don't pile up and never run under
 * another desk), along the aisle, then in under the desk.
 */
function deskRoute(center: Vec3, slot: Slot): Vec3[] {
  const end = toWorld(slot.position, slot.rotation, [0, 0, -0.3]);
  const pod = Math.floor(slot.index / 2);
  // Aisles run along x at the row's z; desks reach 0.75 m to either side.
  const lane = (pod % 2 ? -1 : 1) * (1.0 + (slot.index % 2) * 0.22);
  const z = slot.position[2] + lane;
  // Into the aisle at the clearing's edge (the side towards the desk), then along it.
  const towards = Math.sign(end[0] - center[0]) || 1;
  const edge: Vec3 = [center[0] + towards * 2.6, 0, z];
  const approach: Vec3 = [end[0], 0, z];
  return Math.abs(end[0] - edge[0]) < 1.2 ? [approach, end] : [edge, approach, end];
}

/** Tapered tubes for all the roots, merged; `aRoot` = (distance along in m, length in m, active, seed). */
function rootGeometry(roots: RootSpec[]) {
  const positions: number[] = [];
  const normals: number[] = [];
  const data: number[] = [];
  const index: number[] = [];
  const frame = new THREE.Vector3();
  const side = new THREE.Vector3();
  const up = new THREE.Vector3();
  for (const root of roots) {
    const length = root.curve.getLength();
    const segments = Math.max(12, Math.round(length * 9));
    const first = positions.length / 3;
    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      const p = root.curve.getPointAt(t);
      root.curve.getTangentAt(t, frame);
      side.set(-frame.z, 0, frame.x).normalize();
      up.crossVectors(side, frame).normalize();
      if (up.y < 0) up.negate();
      const r = root.base + (root.tip - root.base) * Math.pow(t, 0.6);
      for (let j = 0; j <= RADIAL; j++) {
        const a = (j / RADIAL) * Math.PI * 2;
        // Flattened: wider than tall, half sunk into the floor.
        const nx = side.x * Math.cos(a) * 1.25 + up.x * Math.sin(a) * 0.8;
        const ny = side.y * Math.cos(a) * 1.25 + up.y * Math.sin(a) * 0.8;
        const nz = side.z * Math.cos(a) * 1.25 + up.z * Math.sin(a) * 0.8;
        positions.push(p.x + nx * r, Math.max(-0.02, p.y + ny * r + r * 0.25), p.z + nz * r);
        const n = new THREE.Vector3(nx, ny, nz).normalize();
        normals.push(n.x, n.y, n.z);
        data.push(t * length, length, root.active, root.seed);
      }
    }
    for (let i = 0; i < segments; i++) {
      for (let j = 0; j < RADIAL; j++) {
        const a = first + i * (RADIAL + 1) + j;
        const b = a + RADIAL + 1;
        index.push(a, b, a + 1, b, b + 1, a + 1);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  g.setAttribute('aRoot', new THREE.Float32BufferAttribute(data, 4));
  g.setIndex(index);
  g.computeBoundingSphere();
  return g;
}

/** Dark bark with a glowing ridge along the top, and pulses of light running outwards. */
function rootMaterial() {
  const m = new THREE.MeshStandardMaterial({ color: '#2a1838', roughness: 0.75, metalness: 0 });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = treeGlow.uniforms.uTime;
    shader.uniforms.uGlow = treeGlow.uniforms.uGlow;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aRoot;\nvarying vec4 vRoot;\nvarying float vTop;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRoot = aRoot;\nvTop = normal.y;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uGlow;\nvarying vec4 vRoot;\nvarying float vTop;')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        {
          float along = vRoot.x;
          float len = vRoot.y;
          float lit = vRoot.z;
          float seed = vRoot.w;
          // The glowing ridge on top, stronger near the trunk.
          float ridge = smoothstep(0.35, 0.95, vTop) * (0.35 + 0.65 * (1.0 - along / len));
          // Pulses: short bright bands every 2.6 m, travelling outwards at 1.8 m/s.
          float phase = fract((along - uTime * 1.8) / 2.6 + seed);
          float pulse = smoothstep(0.0, 0.05, phase) * (1.0 - smoothstep(0.05, 0.22, phase));
          // The tip, where the root reaches the desk, glows softly.
          float tip = smoothstep(len - 0.6, len, along);
          vec3 purple = vec3(0.66, 0.33, 1.0);
          vec3 hot = vec3(0.95, 0.75, 1.0);
          float base = ridge * (0.55 + 0.6 * uGlow) * mix(0.45, 1.0, lit);
          totalEmissiveRadiance += purple * base + hot * pulse * (1.4 + 1.2 * uGlow) * lit * (0.4 + 0.6 * smoothstep(-0.2, 0.6, vTop)) + purple * tip * lit * 0.8;
        }`,
      );
  };
  return m;
}

export function Roots({ clearing, slots, staffed }: { clearing: Clearing; slots: Slot[]; staffed: boolean[] }) {
  const key = staffed.map((s) => (s ? 1 : 0)).join('');
  const geometry = useMemo(() => {
    const rand = rng(97);
    const roots: RootSpec[] = slots.map((slot, i) => {
      return { curve: rootCurve(clearing.center, deskRoute(clearing.center, slot), rand), base: ROOT_BASE, tip: ROOT_TIP, active: staffed[i] ? 1 : 0.3, seed: rand() };
    });
    // Short roots spreading out between the long ones, never towards the kneeling spot.
    const decorative = 9;
    for (let i = 0; i < decorative; i++) {
      const a = (i / decorative) * Math.PI * 2 + rand() * 0.4;
      if (Math.abs(Math.atan2(Math.sin(a - Math.PI / 2), Math.cos(a - Math.PI / 2))) < 0.35) continue;
      const reach = Math.min(clearing.radius, 2.2 + rand() * 1.8);
      const end: Vec3 = [clearing.center[0] + Math.cos(a) * reach, 0, clearing.center[2] + Math.sin(a) * reach];
      roots.push({ curve: rootCurve(clearing.center, [end], rand), base: ROOT_BASE * 0.8, tip: 0.02, active: 0.45, seed: rand() });
    }
    return rootGeometry(roots);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clearing, slots, key]);
  const material = useMemo(rootMaterial, []);
  useEffect(() => () => geometry.dispose(), [geometry]);
  useEffect(() => () => material.dispose(), [material]);
  return <mesh geometry={geometry} material={material} receiveShadow raycast={() => null} />;
}
