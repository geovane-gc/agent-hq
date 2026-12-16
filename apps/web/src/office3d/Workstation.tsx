import { useEffect, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { Agent, AgentStatus, DeskStyle, Task } from '@agent-hq/protocol';
import type { Speech } from '../orchestrationView.ts';
import { COORDINATOR, hash01, level, STATUS_ICON, STATUS_LABEL } from '../agentUtil.ts';
import { useClient } from '../api.ts';
import { accountOf, planLabel } from '../components/Accounts.tsx';
import { humanize } from '../format.ts';
import type { Interactable } from './interact.ts';
import { Label } from './Label.tsx';
import { DeskSet } from './decor/DeskSet.tsx';
import { Character, type CharacterClip } from './models.tsx';
import { DECAL, getCodeTexture } from './textures.ts';

// One desk: table, monitor, keyboard, chair and (if staffed) the agent.
// Modeled with the agent facing -Z; the parent group rotates it into place.

const SCREEN_COLORS = {
  idle: '#24324d',
  working: '#ffffff',
  awaiting_approval: '#ff9f1a',
  error: '#ff3b4f',
  offline: '#0b0d12',
} as const;

const CLIPS: Record<Exclude<AgentStatus, 'offline'>, CharacterClip> = {
  idle: 'SitIdle',
  working: 'SitType',
  awaiting_approval: 'SitWave',
  error: 'SitError',
};

/** The live screen: scrolling code while working, blinking when the agent needs you. */
function useScreenMaterial(status: AgentStatus) {
  const material = useMemo(() => new THREE.MeshBasicMaterial({ toneMapped: false, ...DECAL }), []);
  const texture = useMemo(() => {
    const t = getCodeTexture().clone();
    t.needsUpdate = true;
    return t;
  }, []);
  useEffect(() => () => { texture.dispose(); material.dispose(); }, [texture, material]);

  useFrame(({ clock }, dt) => {
    const t = clock.elapsedTime;
    if (status === 'working') {
      material.map = texture;
      texture.offset.y -= dt * 0.08;
      material.color.set('#ffffff');
    } else {
      material.map = null;
      material.color.set(SCREEN_COLORS[status]);
      if (status === 'awaiting_approval' || status === 'error') {
        material.color.multiplyScalar(Math.sin(t * 6) > 0 ? 1 : 0.45);
      } else if (status === 'idle') {
        material.color.offsetHSL(Math.sin(t * 0.3) * 0.05, 0, 0);
      }
    }
    material.needsUpdate = true;
  });
  return material;
}

function Bubble({ agent, task, gamification, selected, provider, onClick }: {
  agent: Agent; task: Task | undefined; gamification: boolean; selected: boolean; provider: { label: string; onBackup: boolean } | undefined; onClick: () => void;
}) {
  const icon = STATUS_ICON[agent.status];
  // Whose Claude account (and plan) this computer runs on.
  const { world } = useClient();
  const account = world ? accountOf(world, agent) : undefined;
  const player = world?.users.find((u) => u.id === agent.ownerId);
  return (
    <Label position={[0, 1.65, 0]} center distanceFactor={14} zIndexRange={[20, 0]}>
      <button className={`tag status-${agent.status} ${selected ? 'selected' : ''}`} onClick={onClick}>
        <span className={`tag-icon ${agent.status === 'awaiting_approval' ? 'bounce' : ''}`}>{icon}</span>
        <span className="tag-text">
          <strong>{agent.name}</strong>
          {gamification && <em> Lv{level(agent.xp)}</em>}
          {agent.isManager && <em title={COORDINATOR.label}> ★</em>}
          <small>{agent.activity ? humanize(agent.activity) : (agent.status === 'offline' ? 'Away' : task?.title ?? STATUS_LABEL[agent.status])}</small>
          {provider && (
            <small className={`tag-provider ${provider.onBackup ? 'backup' : ''}`} title={provider.onBackup ? `Working on its backup model, ${provider.label}` : undefined}>
              {provider.onBackup ? `⚡ backup · ${provider.label}` : provider.label}
            </small>
          )}
          {player && (
            <small className="tag-account" title={account?.email ?? account?.label ?? 'Default login'}>
              🔑 {player.name}{account?.plan ? ` · ${planLabel(account.plan)}` : ''}
            </small>
          )}
        </span>
      </button>
    </Label>
  );
}

export function Workstation(props: {
  position: [number, number, number];
  rotation: number;
  accent: string;
  agent: Agent | null;
  task: Task | undefined;
  selected: boolean;
  gamification: boolean;
  canRecruit: boolean;
  /** The provider the agent works on now, and whether that is its floor's backup. */
  provider?: { label: string; onBackup: boolean };
  /** What the agent just said in the channel, as a bubble until it ends. */
  said?: Speech;
  onSaid?: (id: string) => void;
  /** Desk upgrades (decorate mode); null = the basic desk. */
  deskStyle?: DeskStyle | null;
  onSelect: () => void;
  onRecruit: () => void;
}) {
  const { agent } = props;
  const status = agent?.status ?? 'offline';
  const screen = useScreenMaterial(status);
  const screenReplace = useMemo(() => ({ Screen: screen }), [screen]);
  const interact: Interactable | undefined = agent
    ? { label: `${agent.name}'s computer`, action: props.onSelect }
    : props.canRecruit ? { label: 'Empty desk — recruit an agent', action: props.onRecruit } : undefined;

  return (
    <group position={props.position} rotation={[0, props.rotation, 0]} userData={{ interact }}>
      <DeskSet style={props.deskStyle ?? null} accent={props.accent} upholstery={agent ? agent.appearance.shirt : '#5b6170'} screen={screenReplace} />
      {agent && agent.status !== 'offline' && (
        <group position={[0, 0, 0.08]}>
          <Character appearance={agent.appearance} clip={CLIPS[agent.status]} phase={hash01(agent.id)} />
        </group>
      )}
      {props.selected && (
        <mesh position={[0, 0.01, -0.2]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.85, 0.95, 40]} />
          <meshBasicMaterial color={props.accent} />
        </mesh>
      )}
      {agent ? (
        <>
          <Bubble agent={agent} task={props.task} gamification={props.gamification} selected={props.selected} provider={props.provider} onClick={props.onSelect} />
          {props.said && (
            <Label position={[0, 2.9, 0]} center distanceFactor={14} zIndexRange={[19, 0]}>
              <div key={props.said.id} className="speech" onAnimationEnd={() => props.onSaid?.(props.said!.id)}>{props.said.text}</div>
            </Label>
          )}
        </>
      ) : props.canRecruit ? (
        <Label position={[0, 1.2, 0]} center distanceFactor={14} zIndexRange={[20, 0]}>
          <button className="tag recruit" onClick={props.onRecruit}>＋ Recruit</button>
        </Label>
      ) : null}
    </group>
  );
}
