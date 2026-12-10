import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import type { Clearing } from '../layout.ts';
import { treeGlow } from './glow.ts';

// The Mother Tree: the company's brain (brand-brain.md), standing in the
// clearing in the middle of the desks. The trunk and canopy are a generated
// model (Hyper3D Rodin, from a Nano Banana concept); the glow, the breathing,
// the hanging tendrils and the floating motes are added here.

const URL = `${import.meta.env.BASE_URL}models/mother_tree.glb`;

/** How tall the tree stands: up through the ceiling's opening, well above the 3 m room. */
export const TREE_HEIGHT = 7.2;
/** One slow breath, in seconds. */
const BREATH = 6.5;

export const TREE_PURPLE = new THREE.Color('#a855ff');
/** The leaves' glow: pinker than the light, because it's multiplied by the (bluish purple) texture. */
const LEAF_GLOW = new THREE.Color('#e27cff');
const TENDRIL_COLOR = new THREE.Color('#c58cff');

/** 0..1, one slow breath: shared by everything that pulses with the tree. */
export function breath(t: number) {
  return 0.5 - 0.5 * Math.cos((t * Math.PI * 2) / BREATH);
}

/** The generated model, scaled to TREE_HEIGHT, standing on the floor, centered on its trunk. */
function useTreeModel() {
  const { scene } = useGLTF(URL);
  return useMemo(() => {
    const root = scene.clone(true);
    const materials: THREE.MeshStandardMaterial[] = [];
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      const m = (mesh.material as THREE.MeshStandardMaterial).clone();
      // The bright purple of the leaves, veins and root ridges glows; the dark bark barely does.
      m.emissiveMap = m.map;
      m.emissive = LEAF_GLOW.clone();
      m.emissiveIntensity = 1;
      m.roughness = Math.max(m.roughness, 0.6);
      mesh.material = m;
      materials.push(m);
    });
    // Normalize: the raw model's size and origin are arbitrary.
    const box = new THREE.Box3().setFromObject(root);
    const size = box.getSize(new THREE.Vector3());
    const scale = TREE_HEIGHT / size.y;
    root.scale.setScalar(scale);
    const center = box.getCenter(new THREE.Vector3());
    root.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale);
    const group = new THREE.Group();
    group.add(root);
    return { group, materials, radius: (Math.max(size.x, size.z) * scale) / 2 };
  }, [scene]);
}

/** Glowing strands hanging from the underside of the canopy, swaying slowly. */
function Tendrils({ radius, count = 90 }: { radius: number; count?: number }) {
  const mesh = useRef<THREE.InstancedMesh>(null);
  const { geometry, material } = useMemo(() => {
    // A thin strand 1 m long hanging down from its top (y = 0 .. -1), tapering to a point.
    const g = new THREE.CylinderGeometry(0.018, 0.004, 1, 5, 6, true);
    g.translate(0, -0.5, 0);
    const m = new THREE.MeshBasicMaterial({ color: TENDRIL_COLOR, toneMapped: false, transparent: true, opacity: 0.9 });
    m.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = treeGlow.uniforms.uTime;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uTime;')
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          // Sway grows towards the tip; every strand has its own phase (from its instance position).
          float seed = instanceMatrix[3].x * 3.1 + instanceMatrix[3].z * 1.7;
          float down = -position.y;
          transformed.x += sin(uTime * 0.6 + seed) * 0.12 * down * down;
          transformed.z += cos(uTime * 0.5 + seed * 1.3) * 0.12 * down * down;`,
        );
    };
    return { geometry: g, material: m };
  }, []);
  useEffect(() => () => { geometry.dispose(); material.dispose(); }, [geometry, material]);

  useEffect(() => {
    const m = mesh.current;
    if (!m) return;
    const o = new THREE.Object3D();
    let seed = 7;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < count; i++) {
      // Under the canopy's rim, more towards the outside.
      const a = rand() * Math.PI * 2;
      const r = radius * (0.35 + 0.6 * Math.sqrt(rand()));
      const top = TREE_HEIGHT * (0.66 - 0.12 * (r / radius)) + rand() * 0.3;
      o.position.set(Math.cos(a) * r, top, Math.sin(a) * r);
      // Long enough to reach down into the room, never to the floor.
      o.scale.set(1, Math.min(top - 1.6, 1.2 + rand() * 2.4), 1);
      o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
    }
    m.instanceMatrix.needsUpdate = true;
  }, [radius, count]);

  useFrame(() => {
    material.opacity = 0.65 + 0.35 * treeGlow.level();
  });

  return <instancedMesh ref={mesh} args={[geometry, material, count]} raycast={() => null} frustumCulled={false} />;
}

/** Specks of light drifting up around the tree and fading out. All the motion is in the shader. */
function Motes({ radius, count = 420 }: { radius: number; count?: number }) {
  const { geometry, material } = useMemo(() => {
    const positions = new Float32Array(count * 3);
    const seeds = new Float32Array(count);
    let seed = 11;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < count; i++) {
      const a = rand() * Math.PI * 2;
      const r = 0.8 + rand() * (radius + 1.5);
      positions.set([Math.cos(a) * r, rand() * TREE_HEIGHT, Math.sin(a) * r], i * 3);
      seeds[i] = rand();
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    g.setAttribute('seed', new THREE.BufferAttribute(seeds, 1));
    const m = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
      uniforms: { uTime: treeGlow.uniforms.uTime, uGlow: treeGlow.uniforms.uGlow, uHeight: { value: TREE_HEIGHT } },
      vertexShader: /* glsl */ `
        uniform float uTime;
        uniform float uHeight;
        attribute float seed;
        varying float vAlpha;
        varying float vHue;
        void main() {
          vec3 p = position;
          // Rise slowly and wrap around; wander sideways.
          p.y = mod(p.y + uTime * (0.12 + seed * 0.18), uHeight);
          p.x += sin(uTime * 0.4 + seed * 40.0) * 0.35;
          p.z += cos(uTime * 0.35 + seed * 31.0) * 0.35;
          float fade = smoothstep(0.0, 0.8, p.y) * (1.0 - smoothstep(uHeight - 1.5, uHeight, p.y));
          vAlpha = fade * (0.55 + 0.45 * sin(uTime * 2.0 + seed * 60.0));
          vHue = seed;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_PointSize = (28.0 + seed * 30.0) / -mv.z;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform float uGlow;
        varying float vAlpha;
        varying float vHue;
        void main() {
          float d = length(gl_PointCoord - 0.5);
          float a = smoothstep(0.5, 0.0, d);
          // Mostly purple, a few cyan.
          vec3 color = mix(vec3(0.75, 0.45, 1.0), vec3(0.4, 0.95, 1.0), step(0.82, vHue));
          gl_FragColor = vec4(color * (1.2 + uGlow), a * vAlpha);
        }`,
    });
    return { geometry: g, material: m };
  }, [radius, count]);
  useEffect(() => () => { geometry.dispose(); material.dispose(); }, [geometry, material]);
  return <points geometry={geometry} material={material} raycast={() => null} frustumCulled={false} />;
}

export function MotherTree({ clearing }: { clearing: Clearing }) {
  const tree = useTreeModel();
  const light = useRef<THREE.PointLight>(null);

  useFrame(({ clock }, dt) => {
    const t = clock.elapsedTime;
    treeGlow.uniforms.uTime.value = t;
    treeGlow.step(dt);
    const glow = treeGlow.level();
    treeGlow.uniforms.uGlow.value = glow;
    // Breathing: the glow swells and fades; praying agents make it brighter (glow.ts).
    const intensity = 0.7 + 0.9 * breath(t) + 1.6 * treeGlow.boost;
    for (const m of tree.materials) m.emissiveIntensity = intensity;
    if (light.current) light.current.intensity = 6 + 10 * breath(t) + 18 * treeGlow.boost;
  });

  return (
    <group position={clearing.center}>
      <primitive object={tree.group} />
      <Tendrils radius={tree.radius} />
      <Motes radius={tree.radius} />
      {/* The tree lights the room around it; no shadows, it's cheap. */}
      <pointLight ref={light} position={[0, 2.6, 0]} color={TREE_PURPLE} distance={14} decay={1.6} />
    </group>
  );
}
