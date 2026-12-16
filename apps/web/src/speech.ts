import { useEffect, useRef, useState } from 'react';
import type { ID, Snapshot } from '@agent-hq/protocol';
import { speechOf, type Speech } from './orchestrationView.ts';

/** How many bubbles stay up at once. */
const BUBBLES = 3;

/**
 * The agents' channel messages that arrive while the office is on screen, as bubbles above them. What was said before
 * stays in the channel. A bubble goes when its animation ends (`done`): nothing is polled.
 */
export function useSpeech(world: Snapshot, floorId: ID): { said: Speech[]; done: (id: ID) => void } {
  const [said, setSaid] = useState<Speech[]>([]);
  const seen = useRef<Set<ID> | null>(null);
  useEffect(() => {
    const fresh = seen.current ? speechOf(world, floorId, seen.current) : [];
    seen.current = new Set(world.channelMessages.map((m) => m.id));
    if (fresh.length) setSaid((list) => [...list, ...fresh].slice(-BUBBLES));
  }, [world.channelMessages]); // eslint-disable-line react-hooks/exhaustive-deps
  return { said, done: (id) => setSaid((list) => list.filter((s) => s.id !== id)) };
}
