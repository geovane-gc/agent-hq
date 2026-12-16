// What the office shows of the floor's orchestration, derived from the world: hand-off beams, speech bubbles, which provider an
// agent works on and the approvals waiting for you. Pure, so scripts/smoke.mjs checks them without a browser.

import type { Agent, AgentAdapterKind, Floor, ID, Snapshot } from '@agent-hq/protocol';
import { PROVIDERS } from '@agent-hq/protocol/providers';

/** The provider an agent works on now: its floor's backup while the backup has its turns. */
export function providerNow(agent: Agent, floor: Floor | undefined, now = Date.now()): { kind: AgentAdapterKind; onBackup: boolean } {
  const onBackup = !!floor?.backup && agent.backupUntil !== null && now < agent.backupUntil;
  return { kind: onBackup ? floor!.backup! : agent.adapter, onBackup };
}

/** The tag beside an agent's name: the provider it works on now, and whether that is its floor's backup. */
export function providerTag(agent: Agent, floor: Floor | undefined, now = Date.now()): { label: string; onBackup: boolean } {
  const { kind, onBackup } = providerNow(agent, floor, now);
  return { label: PROVIDERS[kind].short, onBackup };
}

/** A task handed from one agent to another that the receiver is working on now. */
export interface Beam {
  key: string;
  fromId: ID;
  toId: ID;
  title: string;
}

type WorldPart<K extends keyof Snapshot> = Pick<Snapshot, K>;

/**
 * The hand-offs in flight on a floor. A hand-off a teammate gave through the channel lasts while its receiver answers it.
 * A workflow step lasts while the receiver works on its task, counted from the agent step before it; a step still in the
 * receiver's line, one that waits for a player's OK and one that is done have none.
 */
export function beamsOf(world: WorldPart<'agents' | 'tasks' | 'workflowRuns' | 'channelMessages' | 'channels'>, floorId: ID): Beam[] {
  const onFloor = new Set(world.agents.filter((a) => a.floorId === floorId).map((a) => a.id));
  const beams = new Map<string, Beam>();
  const add = (fromId: ID, toId: ID, title: string) => {
    if (fromId !== toId && onFloor.has(fromId) && onFloor.has(toId)) beams.set(`${fromId}>${toId}`, { key: `${fromId}>${toId}`, fromId, toId, title });
  };

  const channel = world.channels.find((c) => c.floorId === floorId);
  for (const m of world.channelMessages) {
    const { notice } = m;
    if (m.channelId !== channel?.id || notice?.kind !== 'handoff') continue;
    if (m.deliveries.some((d) => d.agentId === notice.toAgentId && d.status === 'working')) add(notice.fromAgentId, notice.toAgentId, m.body);
  }

  for (const run of world.workflowRuns) {
    if (run.floorId !== floorId || run.status !== 'running') continue;
    run.steps.forEach((s, k) => {
      if (s.step.kind !== 'agent' || s.state !== 'working' || !s.taskId) return;
      // The task is out of the receiver's line and not yet handed back for review.
      if (world.tasks.find((t) => t.id === s.taskId)?.status !== 'in_progress') return;
      const before = run.steps.slice(0, k).reverse().find((p) => p.step.kind === 'agent')?.step;
      if (before?.kind === 'agent') add(before.agentId, s.step.agentId, s.step.title);
    });
  }
  return [...beams.values()];
}

/** What an agent said in the channel, to show as a bubble above it. */
export interface Speech {
  id: ID;
  agentId: ID;
  text: string;
}

const SAID_MAX = 46;

/** The bubbles for the agents' messages on a floor that are not in `seen`, oldest first. */
export function speechOf(world: WorldPart<'agents' | 'channels' | 'channelMessages'>, floorId: ID, seen: ReadonlySet<ID>): Speech[] {
  const channel = world.channels.find((c) => c.floorId === floorId);
  const out: Speech[] = [];
  for (const m of world.channelMessages) {
    if (seen.has(m.id) || m.channelId !== channel?.id || m.author.kind !== 'agent') continue;
    const author = m.author.id;
    if (world.agents.find((a) => a.id === author)?.floorId !== floorId) continue;
    const { notice } = m;
    const receiver = notice?.kind === 'handoff' ? world.agents.find((a) => a.id === notice.toAgentId)?.name : undefined;
    const text = receiver ? `Gave the task to ${receiver}: ${m.body}` : m.body;
    out.push({ id: m.id, agentId: author, text: text.length > SAID_MAX ? `${text.slice(0, SAID_MAX - 1)}…` : text });
  }
  return out;
}

/** An approval step a running workflow waits at. */
export interface Gate {
  runId: ID;
  step: number;
  floorId: ID;
  workflow: string;
  title: string;
}

/** The approvals waiting for you: only the player a run is for may answer its approvals. */
export function gatesFor(world: WorldPart<'workflowRuns' | 'you'>, floorId?: ID): Gate[] {
  return world.workflowRuns
    .filter((r) => r.status === 'running' && r.userId === world.you.id && (!floorId || r.floorId === floorId))
    .flatMap((r) => r.steps.flatMap((s, step) => (s.state === 'waiting' ? [{ runId: r.id, step, floorId: r.floorId, workflow: r.name, title: s.step.title }] : [])));
}
