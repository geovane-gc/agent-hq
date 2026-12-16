import { Fragment, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import type { Agent, ChannelMessage, Floor, Snapshot } from '@agent-hq/protocol';
import { STATUS_ICON, STATUS_LABEL } from '../agentUtil.ts';
import { run } from '../api.ts';
import { ago, stamp } from '../format.ts';
import { Modal } from './Modal.tsx';
import { AgentPortrait, UserPortrait } from './Portrait.tsx';
import { AgentsTab } from './Agents.tsx';
import { ApprovalButtons, WorkflowsTab } from './Workflows.tsx';
import './orchestration.css';

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The text with each `@Name` of a floor's agents shown as a chip. */
function WithMentions({ text, agents }: { text: string; agents: Agent[] }) {
  if (!agents.length) return <>{text}</>;
  const names = agents.map((a) => escapeRegex(a.name)).sort((a, b) => b.length - a.length).join('|');
  const parts = text.split(new RegExp(`((?<![\\w@])@(?:${names})(?![\\w-]))`, 'giu'));
  return <>{parts.map((part, i) => (i % 2 ? <span key={i} className="orch-mention">{part}</span> : <Fragment key={i}>{part}</Fragment>))}</>;
}

/** Where each prompt stands: running, in line (and how far back), or ended without a reply. */
function Deliveries({ message, world, line }: { message: ChannelMessage; world: Snapshot; line: Map<string, number> }) {
  return (
    <div className="orch-deliveries">
      {message.deliveries.map((d) => {
        const name = world.agents.find((a) => a.id === d.agentId)?.name ?? 'The agent';
        if (d.status === 'done') return null;
        const text = d.status === 'queued'
          ? `queued, ${line.get(`${message.id}:${d.agentId}`) ?? 1} in line`
          : d.status === 'working' ? 'working on it' : 'did not answer';
        return <span key={d.agentId} className={`orch-delivery ${d.status}`}><strong>{name}</strong> · {text}</span>;
      })}
    </div>
  );
}

function Message({ message, world, agents, line }: { message: ChannelMessage; world: Snapshot; agents: Agent[]; line: Map<string, number> }) {
  const { author, notice } = message;
  const when = <time title={stamp(message.createdAt)}>{ago(message.createdAt)}</time>;
  if (notice?.kind === 'handoff') {
    const from = world.agents.find((a) => a.id === notice.fromAgentId);
    const to = world.agents.find((a) => a.id === notice.toAgentId);
    return (
      <li className="orch-event handoff">
        <div><strong>{from?.name ?? 'An agent'}</strong> gave the task to <strong>{to?.name ?? 'a teammate'}</strong>: <WithMentions text={message.body} agents={agents} /> {when}</div>
        <Deliveries message={message} world={world} line={line} />
      </li>
    );
  }
  if (notice?.kind === 'workflow') {
    const workflowRun = world.workflowRuns.find((r) => r.id === notice.runId);
    return (
      <li className={`orch-event workflow ${notice.event}`}>
        <div>{message.body} {when}</div>
        {notice.event === 'approval' && workflowRun && <ApprovalButtons world={world} workflowRun={workflowRun} step={notice.step} />}
      </li>
    );
  }
  if (notice?.kind === 'backup') return <li className="orch-event backup">⚡ {message.body} {when}</li>;
  if (author.kind === 'system') return <li className="orch-event system">{message.body} {when}</li>;
  const agent = author.kind === 'agent' ? world.agents.find((a) => a.id === author.id) : undefined;
  const user = author.kind === 'user' ? world.users.find((u) => u.id === author.id) : undefined;
  const name = agent?.name ?? user?.name ?? 'Someone';
  return (
    <li className={`orch-message ${author.kind} ${author.id === world.you.id ? 'mine' : ''}`}>
      {agent ? <AgentPortrait agent={agent} size={32} /> : <UserPortrait user={user} size={32} />}
      <div className="orch-bubble">
        <header><strong>{name}</strong>{agent && <span className="orch-role">{agent.role}</span>} {when}</header>
        <p><WithMentions text={message.body} agents={agents} /></p>
        <Deliveries message={message} world={world} line={line} />
      </div>
    </li>
  );
}

/** The floor's channel and the agents you can prompt in it. */
function Channel({ world, floor }: { world: Snapshot; floor: Floor }) {
  const channel = world.channels.find((c) => c.floorId === floor.id);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const end = useRef<HTMLLIElement>(null);
  const agents = useMemo(() => world.agents.filter((a) => a.floorId === floor.id && a.kind !== 'repo'), [world.agents, floor.id]);
  const messages = useMemo(() => world.channelMessages.filter((m) => m.channelId === channel?.id), [world.channelMessages, channel?.id]);

  // Position in each agent's line, oldest prompt first, and how many wait per agent.
  const { line, waiting } = useMemo(() => {
    const position = new Map<string, number>();
    const perAgent = new Map<string, number>();
    for (const m of messages) {
      for (const d of m.deliveries) {
        if (d.status !== 'queued') continue;
        const n = (perAgent.get(d.agentId) ?? 0) + 1;
        perAgent.set(d.agentId, n);
        position.set(`${m.id}:${d.agentId}`, n);
      }
    }
    return { line: position, waiting: perAgent };
  }, [messages]);

  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [messages.length]);

  const coordinator = agents.find((a) => a.isManager);
  const hint = agents.length === 0
    ? 'No agents on this floor yet: recruit one from the menu to talk to it here.'
    : `@mention an agent to prompt it${coordinator ? `; without one, ${coordinator.name} (the coordinator) answers` : '; without one it is just chat'}.`;

  const send = async (e?: FormEvent) => {
    e?.preventDefault();
    const text = draft.trim();
    if (!text || !channel || sending) return;
    setSending(true);
    try {
      await run('post_channel_message', { channelId: channel.id, text });
      setDraft('');
    } catch {
      // run() already told the player; the text stays in the box.
    } finally {
      setSending(false);
      input.current?.focus();
    }
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); }
  };
  const mention = (name: string) => {
    setDraft((d) => `${d}${d && !/\s$/.test(d) ? ' ' : ''}@${name} `);
    input.current?.focus();
  };

  if (!channel) return <p className="muted">This floor has no channel.</p>;
  return (
    <div className="orch-channel">
      <section className="orch-feed" aria-label={`#${channel.name}`}>
        <ul className="orch-messages" aria-live="polite">
          {messages.length === 0 && <li className="orch-event system">#{channel.name} is quiet. Say something, or @mention an agent.</li>}
          {messages.map((m) => <Message key={m.id} message={m} world={world} agents={agents} line={line} />)}
          <li ref={end} aria-hidden />
        </ul>
        <form className="orch-compose" onSubmit={send}>
          <textarea
            ref={input}
            value={draft}
            rows={2}
            maxLength={4000}
            placeholder={`Message #${channel.name}`}
            aria-label={`Message #${channel.name}`}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKey}
          />
          <button type="submit" disabled={!draft.trim() || sending}>Send</button>
        </form>
        <p className="hint">{hint}</p>
      </section>
      <aside className="orch-team" aria-label="Agents on this floor">
        <h3>On this floor</h3>
        {agents.length === 0 && <p className="muted small-text">Nobody yet.</p>}
        {agents.map((a) => (
          <button key={a.id} type="button" className="orch-agent" onClick={() => mention(a.name)} title={`Mention ${a.name}`}>
            <AgentPortrait agent={a} size={28} />
            <span className="orch-agent-main">
              <strong>@{a.name}{a.isManager && <span className="orch-role"> coordinator</span>}</strong>
              <span className={`orch-agent-state ${a.status}`}>
                {STATUS_ICON[a.status]} {STATUS_LABEL[a.status]}{waiting.get(a.id) ? ` · ${waiting.get(a.id)} in line` : ''}
              </span>
            </span>
          </button>
        ))}
      </aside>
    </div>
  );
}

/** Orchestration: how the players and agents of a floor work together: its channel and its workflows. */
export function OrchestrationModal({ world, floor, onClose }: { world: Snapshot; floor: Floor; onClose: () => void }) {
  const [tab, setTab] = useState<'channel' | 'workflows' | 'agents'>('channel');
  return (
    <Modal title="🤝 Orchestration" subtitle={floor.name} onClose={onClose} wide>
      <div className="seg small orch-tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'channel'} className={tab === 'channel' ? 'active' : ''} onClick={() => setTab('channel')}>#{world.channels.find((c) => c.floorId === floor.id)?.name ?? 'launch'}</button>
        <button role="tab" aria-selected={tab === 'workflows'} className={tab === 'workflows' ? 'active' : ''} onClick={() => setTab('workflows')}>Workflows</button>
        <button role="tab" aria-selected={tab === 'agents'} className={tab === 'agents' ? 'active' : ''} onClick={() => setTab('agents')}>Agents</button>
      </div>
      {tab === 'channel' ? <Channel world={world} floor={floor} /> : tab === 'workflows' ? <WorkflowsTab world={world} floor={floor} /> : <AgentsTab world={world} floor={floor} />}
    </Modal>
  );
}
