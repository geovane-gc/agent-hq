import { useMemo, useState, type FormEvent } from 'react';
import type { Agent, AgentAdapterKind, AgentDraft, Floor, PermissionMode, Snapshot } from '@agent-hq/protocol';
import { PROVIDER_KINDS, PROVIDERS, sessionMode } from '@agent-hq/protocol/providers';
import { run } from '../api.ts';
import { randomAgentName } from '../names.ts';
import { HiringFeeNote } from './Finance.tsx';
import { PERMISSION_MODES } from './forms.tsx';
import { AgentPortrait } from './Portrait.tsx';

/** What a mode means for a provider that cannot ask for approval: the word shown next to the agent. */
const SANDBOX: Partial<Record<PermissionMode, string>> = { plan: 'read-only', acceptEdits: 'edits its workspace', bypassPermissions: 'full access' };

/** How an agent works on its provider, when the provider cannot ask a player first. */
export function limits(agent: Agent): string | null {
  const provider = PROVIDERS[agent.adapter];
  if (provider.approvals) return null;
  return provider.tools ? SANDBOX[sessionMode(agent.adapter, agent.permissionMode)] ?? null : 'chat only';
}

const isReady = (world: Snapshot, kind: AgentAdapterKind) => world.providers.find((p) => p.kind === kind)?.ready ?? false;

/** The provider an agent works on now: its floor's backup while the backup has its turns. */
export function providerNow(agent: Agent, floor: Floor | undefined, now = Date.now()): { kind: AgentAdapterKind; onBackup: boolean } {
  const onBackup = !!floor?.backup && agent.backupUntil !== null && now < agent.backupUntil;
  return { kind: onBackup ? floor!.backup! : agent.adapter, onBackup };
}

function ProviderPill({ agent, floor }: { agent: Agent; floor: Floor }) {
  const { kind, onBackup } = providerNow(agent, floor);
  const own = PROVIDERS[agent.adapter];
  const note = limits(agent);
  const title = onBackup
    ? `${own.label} failed (limit or unreachable). ${agent.name} works on the backup model, ${PROVIDERS[kind].label}, and tries ${own.label} again at ${new Date(agent.backupUntil!).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.`
    : `${own.label}. ${own.modeNote}`;
  return (
    <span className={`ag-pill prov-${kind} ${onBackup ? 'backup' : ''}`} title={title}>
      {PROVIDERS[kind].short}{onBackup ? ' · backup' : ''}{!onBackup && note ? <small> · {note}</small> : null}
    </span>
  );
}

function RosterRow({ world, floor, agent, waiting }: { world: Snapshot; floor: Floor; agent: Agent; waiting: number }) {
  const mine = agent.ownerId === world.you.id;
  const working = agent.status === 'working' || agent.status === 'awaiting_approval';
  const state = agent.status === 'offline' ? 'Offline' : agent.status === 'error' ? 'Error' : working ? `Busy${waiting ? ` · ${waiting} in line` : ''}` : waiting ? `Queue: ${waiting}` : 'Free';
  const choices = PROVIDER_KINDS.filter((k) => k === agent.adapter || isReady(world, k));
  return (
    <li className="ag-row">
      <AgentPortrait agent={agent} size={30} />
      <span className="ag-who">
        <strong>{agent.name}{agent.isManager && <span className="orch-role"> coordinator</span>}</strong>
        <span className="ag-sub">{agent.role}</span>
      </span>
      <span className="ag-status">
        <ProviderPill agent={agent} floor={floor} />
        <span className={`ag-state ${agent.status}`}>{state}</span>
      </span>
      <select
        className="ag-change"
        aria-label={`Change ${agent.name}'s provider`}
        value={agent.adapter}
        disabled={!mine || working}
        title={!mine ? `${agent.name} works for someone else` : working ? `${agent.name} is working: change the provider when they are free` : `Change ${agent.name}'s provider`}
        onChange={(e) => run('update_agent', { id: agent.id, patch: { adapter: e.target.value as AgentAdapterKind } }).catch(() => {})}
      >
        {choices.map((k) => <option key={k} value={k}>{PROVIDERS[k].label}</option>)}
      </select>
    </li>
  );
}

/** The floor's backup model: off by default; the boss turns it on and picks the provider that takes over. */
function Backup({ world, floor }: { world: Snapshot; floor: Floor }) {
  const owner = world.you.role === 'owner';
  const choices = PROVIDER_KINDS.filter((k) => k === floor.backup || isReady(world, k));
  const set = (backup: AgentAdapterKind | null) => run('update_floor', { id: floor.id, patch: { backup } }).catch(() => {});
  return (
    <section className="ag-card ag-backup">
      <label className="ag-backup-main">
        <span>
          <strong>Backup model</strong>
          <small>When an agent's provider hits its plan limit or cannot be reached, its turn is retried on the backup, the channel says so, and the provider is tried again later.</small>
        </span>
        <input
          type="checkbox" role="switch" aria-label="Backup model" checked={floor.backup !== null} disabled={!owner}
          title={owner ? undefined : 'Only the boss changes this'}
          onChange={(e) => set(e.target.checked ? (choices.includes('claude-code') ? 'claude-code' : choices[0]) : null)}
        />
      </label>
      {floor.backup && (
        <label className="ag-backup-pick">
          <span>Switch to</span>
          <select aria-label="Backup provider" value={floor.backup} disabled={!owner} onChange={(e) => set(e.target.value as AgentAdapterKind)}>
            {choices.map((k) => <option key={k} value={k}>{PROVIDERS[k].label}</option>)}
          </select>
        </label>
      )}
    </section>
  );
}

/** A one-line description becomes a draft to review: name, role, instructions and provider, hired like any agent. */
function FromPrompt({ world, floor }: { world: Snapshot; floor: Floor }) {
  const [text, setText] = useState('');
  const [drafting, setDrafting] = useState(false);
  const [draft, setDraft] = useState<AgentDraft | null>(null);
  const [hiring, setHiring] = useState(false);
  const taken = world.agents.map((a) => a.name);

  const makeDraft = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!text.trim() || drafting) return;
    setDrafting(true);
    try {
      const made = await run('draft_agent', { prompt: text });
      setDraft({ ...made, name: made.name ?? randomAgentName(taken) });
    } catch {
      // run() already told the player; the description stays in the box.
    } finally {
      setDrafting(false);
    }
  };

  const hire = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const d = new FormData(e.currentTarget);
    const field = (k: string) => String(d.get(k) ?? '').trim();
    setHiring(true);
    try {
      await run('hire_agent', {
        name: field('name'), role: field('role'), instructions: field('instructions'), floorId: floor.id,
        adapter: field('adapter') as AgentAdapterKind, permissionMode: field('permissionMode') as PermissionMode,
      });
      setDraft(null);
      setText('');
    } catch {
      // The draft stays open so it can be changed (a full floor, no cash, a provider that is not ready).
    } finally {
      setHiring(false);
    }
  };

  return (
    <section className="ag-create">
      <form className="ag-prompt" onSubmit={makeDraft}>
        <input
          value={text} maxLength={500} aria-label="Describe a new agent" placeholder="Describe a new agent in one prompt"
          onChange={(e) => setText(e.target.value)}
        />
        <button type="submit" disabled={!text.trim() || drafting}>{drafting ? 'Drafting…' : 'Draft'}</button>
      </form>
      {draft && <DraftReview key={`${draft.role}|${draft.instructions}`} world={world} draft={draft} taken={taken} hiring={hiring} onHire={hire} onCancel={() => setDraft(null)} />}
    </section>
  );
}

function DraftReview({ world, draft, taken, hiring, onHire, onCancel }: {
  world: Snapshot; draft: AgentDraft; taken: string[]; hiring: boolean; onHire: (e: FormEvent<HTMLFormElement>) => void; onCancel: () => void;
}) {
  const [name, setName] = useState(draft.name ?? '');
  const [adapter, setAdapter] = useState(draft.adapter);
  const modes = PERMISSION_MODES.filter((m) => PROVIDERS[adapter].modes.includes(m.value));
  const provider = PROVIDERS[adapter];
  return (
    <form className="ag-review" onSubmit={onHire} aria-label="Review the new agent">
      <p className="hint">
        {draft.by === 'claude' ? 'Drafted by your Claude. Change anything before hiring.' : 'A plain draft: no model answered. Change anything before hiring.'}
      </p>
      <HiringFeeNote world={world} />
      <div className="ag-grid">
        <label>Name
          <span className="input-with-btn">
            <input name="name" required value={name} onChange={(e) => setName(e.target.value)} />
            <button type="button" className="icon-btn" onClick={() => setName(randomAgentName([...taken, name]))} aria-label="Random name" title="Random name">🎲</button>
          </span>
        </label>
        <label>Role
          <input name="role" required defaultValue={draft.role} />
        </label>
        <label>Provider
          <select name="adapter" value={adapter} onChange={(e) => setAdapter(e.target.value as AgentAdapterKind)}>
            {PROVIDER_KINDS.filter((k) => k === draft.adapter || isReady(world, k)).map((k) => <option key={k} value={k}>{PROVIDERS[k].label}</option>)}
          </select>
        </label>
        <label>Permissions
          <select name="permissionMode" key={adapter} defaultValue={modes.some((m) => m.value === 'manual') ? 'manual' : modes[0].value}>
            {modes.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
          </select>
        </label>
      </div>
      <p className="hint">{provider.modeNote}</p>
      <label>Instructions
        <textarea name="instructions" rows={4} defaultValue={draft.instructions} />
      </label>
      <footer className="ag-actions">
        <button type="button" className="ghost" onClick={onCancel}>Cancel</button>
        <button type="submit" disabled={hiring}>{hiring ? 'Hiring…' : 'Hire'}</button>
      </footer>
    </form>
  );
}

/** Owner: where the OpenAI-compatible provider connects. The key stays on the host: this form only ever sends it. */
function EndpointForm({ world }: { world: Snapshot }) {
  const current = world.settings.endpoint;
  const [baseUrl, setBaseUrl] = useState(current?.baseUrl ?? '');
  const [model, setModel] = useState(current?.model ?? '');
  const [apiKey, setApiKey] = useState('');
  const [saved, setSaved] = useState(false);
  const save = (e: FormEvent) => {
    e.preventDefault();
    setSaved(false);
    // An empty key box keeps the stored key.
    run('set_endpoint', { baseUrl, model, ...(apiKey ? { apiKey } : {}) }).then(() => { setApiKey(''); setSaved(true); }).catch(() => {});
  };
  const remove = () => run('set_endpoint', { baseUrl: '', model: '' }).then(() => { setBaseUrl(''); setModel(''); setApiKey(''); }).catch(() => {});
  return (
    <form className="ag-endpoint" onSubmit={save}>
      <div className="ag-grid">
        <label>Base URL
          <input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="http://localhost:11434/v1" spellCheck={false} required />
        </label>
        <label>Model
          <input value={model} onChange={(e) => setModel(e.target.value)} placeholder="llama3.1" spellCheck={false} required />
        </label>
        <label>Key <small className="muted">(optional, kept on this machine{current?.hasKey ? ': one is saved' : ''})</small>
          <input type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder={current?.hasKey ? 'Leave empty to keep it' : 'Not needed for local servers'} autoComplete="off" />
        </label>
      </div>
      <footer className="ag-actions">
        {saved && <span className="hint">Saved.</span>}
        {current && <button type="button" className="ghost" onClick={remove}>Remove</button>}
        <button type="submit">Save</button>
      </footer>
    </form>
  );
}

const CAPABILITIES: Array<['approvals' | 'tools' | 'mcp' | 'terminal', string]> = [
  ['approvals', 'Asks approval'], ['tools', 'Files & commands'], ['mcp', 'HQ tools'], ['terminal', 'Terminal'],
];

/** What each provider is, whether it can run here, and what it can and cannot do. */
function Providers({ world }: { world: Snapshot }) {
  const owner = world.you.role === 'owner';
  return (
    <details className="ag-card ag-providers">
      <summary><strong>Providers</strong> <span className="muted">· what each can do</span></summary>
      <ul>
        {PROVIDER_KINDS.map((kind) => {
          const status = world.providers.find((p) => p.kind === kind);
          const info = PROVIDERS[kind];
          return (
            <li key={kind}>
              <div className="ag-prov-head">
                <span className={`ag-pill prov-${kind}`}>{info.short}</span>
                <span className={`ag-ready ${status?.ready ? 'ok' : 'no'}`}>{status?.ready ? `Ready${status.version ? ` · ${status.version}` : ''}` : status?.problem ?? 'Not ready'}</span>
              </div>
              <div className="ag-caps">
                {CAPABILITIES.map(([key, label]) => <span key={key} className={`ag-cap ${info[key] ? 'on' : 'off'}`}>{info[key] ? '✓' : '✗'} {label}</span>)}
              </div>
              <p className="hint">{info.modeNote}</p>
              {kind === 'openai-compatible' && owner && <EndpointForm world={world} />}
            </li>
          );
        })}
      </ul>
    </details>
  );
}

/** The Agents tab: who is on the floor and on what, the backup model, and a new agent from one prompt. */
export function AgentsTab({ world, floor }: { world: Snapshot; floor: Floor }) {
  const agents = useMemo(() => world.agents.filter((a) => a.floorId === floor.id && a.kind !== 'repo'), [world.agents, floor.id]);
  // Prompts in an agent's line: channel messages waiting for it, and tasks queued on its board.
  const waiting = useMemo(() => {
    const perAgent = new Map<string, number>();
    const add = (id: string) => perAgent.set(id, (perAgent.get(id) ?? 0) + 1);
    for (const m of world.channelMessages) for (const d of m.deliveries) if (d.status === 'queued') add(d.agentId);
    for (const t of world.tasks) if (t.status === 'todo' && t.assigneeId) add(t.assigneeId);
    return perAgent;
  }, [world.channelMessages, world.tasks]);

  return (
    <div className="ag-tab">
      <ul className="ag-roster" aria-label="Agents on this floor">
        {agents.length === 0 && <li className="muted">Nobody works here yet. Describe an agent below to hire one.</li>}
        {agents.map((a) => <RosterRow key={a.id} world={world} floor={floor} agent={a} waiting={waiting.get(a.id) ?? 0} />)}
      </ul>
      <Backup world={world} floor={floor} />
      <FromPrompt world={world} floor={floor} />
      <Providers world={world} />
    </div>
  );
}
