import { useMemo, type CSSProperties } from 'react';
import type { Agent, Appearance, User } from '@agent-hq/protocol';
import { initials } from '../format.ts';
import { usePixelAtlas } from '../pixel/atlas.ts';
import { dressOf, headshot, type Outfit } from '../pixel/avatar.ts';
import './portrait.css';

/**
 * A character's "photo": their pixel-art character's head and shoulders
 * (pixel/avatar.ts), over a disc in their color. Shows their initials until
 * the sprites are loaded.
 */
export function Portrait(props: {
  appearance: Appearance;
  name: string;
  color: string;
  outfit?: Outfit;
  /** CSS pixels. */
  size?: number;
  title?: string;
  className?: string;
}) {
  const { appearance, outfit = 'casual', size = 32 } = props;
  const { atlas } = usePixelAtlas();
  const src = useMemo(() => (atlas ? headshot(atlas, dressOf(appearance, outfit)) : null), [atlas, appearance.skin, appearance.hair, appearance.shirt, appearance.hairStyle, outfit]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <span
      className={`portrait ${src ? 'ready' : ''} ${props.className ?? ''}`}
      style={{ '--portrait-color': props.color, width: size, height: size, fontSize: Math.max(9, Math.round(size * 0.38)) } as CSSProperties}
      title={props.title ?? props.name}
      role="img"
      aria-label={props.title ?? props.name}
    >
      {src ? <img src={src} alt="" draggable={false} /> : initials(props.name)}
    </span>
  );
}

/** A player's portrait; the boss wears a suit, like in the office. */
export function UserPortrait(props: { user: User | undefined; size?: number; title?: string; className?: string }) {
  const { user } = props;
  if (!user) return <span className={`portrait gone ${props.className ?? ''}`} style={{ width: props.size ?? 32, height: props.size ?? 32 }} title="Former player">?</span>;
  return <Portrait appearance={user.appearance} name={user.name} color={user.color} outfit={user.role === 'owner' ? 'suit' : 'casual'} size={props.size} title={props.title} className={props.className} />;
}

/** An agent's portrait, in its shirt color. */
export function AgentPortrait(props: { agent: Agent | undefined; size?: number; title?: string; className?: string }) {
  const { agent } = props;
  if (!agent) return <span className={`portrait gone ${props.className ?? ''}`} style={{ width: props.size ?? 32, height: props.size ?? 32 }} title="Former agent">?</span>;
  return <Portrait appearance={agent.appearance} name={agent.name} color={agent.appearance.shirt} size={props.size} title={props.title} className={props.className} />;
}
