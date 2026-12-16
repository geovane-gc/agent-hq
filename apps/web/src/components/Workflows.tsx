import { useState } from 'react';
import type { Agent, Floor, ID, Snapshot, Workflow, WorkflowInput, WorkflowRun, WorkflowStep, WorkflowStepState, WorkflowTrigger } from '@agent-hq/protocol';
import { run } from '../api.ts';
import { ago, stamp } from '../format.ts';
import { assignBlocked } from './Accounts.tsx';
import { AgentPortrait } from './Portrait.tsx';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const clock = (time: string) => `${Number(time.slice(0, 2))}${time.slice(2)}`;

export function describeTrigger(t: WorkflowTrigger): string {
  if (t.kind === 'daily') return `Every day at ${clock(t.time)}`;
  if (t.kind === 'weekly') return `Every ${WEEKDAYS[t.weekday]} at ${clock(t.time)}`;
  return 'Manual';
}

/** Approve / Reject for the approval step a run waits at, to the player it runs for; the others see who it waits for. */
export function ApprovalButtons({ world, workflowRun, step }: { world: Snapshot; workflowRun: WorkflowRun; step: number }) {
  if (workflowRun.status !== 'running' || workflowRun.steps[step]?.state !== 'waiting') return null;
  if (workflowRun.userId !== world.you.id) {
    return <span className="muted small-text">Waiting for {world.users.find((u) => u.id === workflowRun.userId)?.name ?? 'the player'}</span>;
  }
  const answer = (decision: 'approve' | 'reject') => run('resolve_workflow_approval', { runId: workflowRun.id, step, decision }).catch(() => {});
  return (
    <span className="wf-gate">
      <button type="button" className="small" onClick={() => answer('approve')}>Approve</button>
      <button type="button" className="small ghost" onClick={() => answer('reject')}>Reject</button>
    </span>
  );
}

const CHIP: Record<WorkflowStepState, string> = { queued: 'Queued', working: 'Working', waiting: 'Your OK', done: 'Done' };

function StepRow({ world, workflowRun, k, step, state }: { world: Snapshot; workflowRun: WorkflowRun | null; k: number; step: WorkflowStep; state: WorkflowStepState | null }) {
  const agent = step.kind === 'agent' ? world.agents.find((a) => a.id === step.agentId) : undefined;
  const task = workflowRun?.steps[k]?.taskId ? world.tasks.find((t) => t.id === workflowRun.steps[k].taskId) : undefined;
  // A task still in the agent's line has not started.
  const shown = state === 'working' && task?.status === 'todo' ? 'queued' : state;
  const approver = world.users.find((u) => u.id === workflowRun?.userId)?.name ?? 'the player';
  return (
    <li className="wf-step">
      <span className="wf-n">{k + 1}</span>
      {step.kind === 'agent' ? (agent ? <AgentPortrait agent={agent} size={24} /> : <span className="wf-ok" title="This agent left">?</span>) : <span className="wf-ok" title="Needs a player's approval">OK</span>}
      <span className="wf-what">
        <strong>{step.kind === 'agent' ? (agent?.name ?? 'Someone who left') : 'Approval'}</strong>
        <span>{step.title}</span>
      </span>
      {shown && <span className={`wf-chip ${shown}`}>{shown === 'waiting' && workflowRun?.userId !== world.you.id ? `${approver}'s OK` : CHIP[shown]}</span>}
      {workflowRun && state === 'waiting' && <ApprovalButtons world={world} workflowRun={workflowRun} step={k} />}
    </li>
  );
}

function WorkflowCard({ world, workflow, onEdit }: { world: Snapshot; workflow: Workflow; onEdit: () => void }) {
  const last = world.workflowRuns.find((r) => r.workflowId === workflow.id) ?? null;
  const running = last?.status === 'running' ? last : null;
  const project = world.projects.find((p) => p.id === workflow.projectId);
  const mine = world.you.role === 'owner' || world.you.id === workflow.ownerId;
  return (
    <article className="wf-card">
      <header>
        <div className="wf-title">
          <strong>{workflow.name}</strong>
          <span className="muted small-text">Trigger: {describeTrigger(workflow.trigger)}{project && ` · tasks in ${project.name}`}</span>
        </div>
        <button type="button" className="small" disabled={!!running} title={running ? 'It is running' : 'Run it now'} onClick={() => run('run_workflow', { id: workflow.id }).catch(() => {})}>
          {running ? 'Running' : 'Run now'}
        </button>
        {mine && <button type="button" className="small ghost" onClick={onEdit} disabled={!!running} title={running ? 'Wait for the run to end' : undefined}>Edit</button>}
        {mine && (
          <button type="button" className="icon-btn danger" aria-label={`Delete ${workflow.name}`} title="Delete workflow" onClick={() => window.confirm(`Delete "${workflow.name}"?`) && run('remove_workflow', { id: workflow.id }).catch(() => {})}>🗑</button>
        )}
      </header>
      <ol className="wf-steps">
        {running
          ? running.steps.map((s, k) => <StepRow key={k} world={world} workflowRun={running} k={k} step={s.step} state={s.state} />)
          : workflow.steps.map((s, k) => <StepRow key={k} world={world} workflowRun={null} k={k} step={s} state={null} />)}
      </ol>
      {last && !running && (
        <p className={`wf-last ${last.status}`} title={stamp(last.endedAt ?? last.startedAt)}>
          Last run {last.status === 'finished' ? 'finished' : `stopped: ${last.stopReason ?? ''}`} {ago(last.endedAt ?? last.startedAt)}
        </p>
      )}
    </article>
  );
}

const blankStep = (kind: WorkflowStep['kind'], agents: Agent[]): WorkflowStep =>
  kind === 'approval' ? { kind, title: '' } : { kind, agentId: agents[0]?.id ?? '', title: '', prompt: '' };

/** Creates a workflow, or edits `workflow`. */
function Editor({ world, floor, workflow, onDone }: { world: Snapshot; floor: Floor; workflow?: Workflow; onDone: () => void }) {
  const projects = world.projects.filter((p) => p.floorId === floor.id);
  const agents = world.agents.filter((a) => a.floorId === floor.id && a.kind !== 'repo');
  const [name, setName] = useState(workflow?.name ?? '');
  const [projectId, setProjectId] = useState<ID>(workflow?.projectId ?? projects[0]?.id ?? '');
  const [trigger, setTrigger] = useState<WorkflowTrigger>(workflow?.trigger ?? { kind: 'manual' });
  const [steps, setSteps] = useState<WorkflowStep[]>(workflow?.steps ?? [blankStep('agent', agents)]);
  const [saving, setSaving] = useState(false);

  const setStep = (k: number, patch: Partial<WorkflowStep>) => setSteps((l) => l.map((s, i) => (i === k ? ({ ...s, ...patch } as WorkflowStep) : s)));
  const move = (k: number, by: -1 | 1) => setSteps((l) => {
    const next = l.slice();
    [next[k], next[k + by]] = [next[k + by], next[k]];
    return next;
  });
  const time = trigger.kind === 'manual' ? '09:00' : trigger.time;
  const save = async () => {
    const input: WorkflowInput = { name, projectId, trigger, steps };
    setSaving(true);
    try {
      await (workflow ? run('update_workflow', { id: workflow.id, workflow: input }) : run('create_workflow', { floorId: floor.id, workflow: input }));
      onDone();
    } catch {
      // run() already told the player; the form stays as it is.
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="wf-editor" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <label className="field"><span className="field-label">Name</span><input value={name} maxLength={60} placeholder="Ship a feature" onChange={(e) => setName(e.target.value)} /></label>
      <div className="wf-row">
        <label className="field"><span className="field-label">Trigger</span>
          <select value={trigger.kind} onChange={(e) => setTrigger(e.target.value === 'manual' ? { kind: 'manual' } : e.target.value === 'daily' ? { kind: 'daily', time } : { kind: 'weekly', weekday: 1, time })}>
            <option value="manual">Manual (Run now)</option>
            <option value="daily">Every day</option>
            <option value="weekly">Every week</option>
          </select>
        </label>
        {trigger.kind === 'weekly' && (
          <label className="field"><span className="field-label">On</span>
            <select value={trigger.weekday} onChange={(e) => setTrigger({ ...trigger, weekday: Number(e.target.value) })}>{WEEKDAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</select>
          </label>
        )}
        {trigger.kind !== 'manual' && (
          <label className="field"><span className="field-label">At</span>
            <input type="time" value={trigger.time} onChange={(e) => e.target.value && setTrigger({ ...trigger, time: e.target.value })} />
          </label>
        )}
        <label className="field"><span className="field-label">Tasks go to project</span>
          <select value={projectId} onChange={(e) => setProjectId(e.target.value)}>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        </label>
      </div>
      <p className="hint">A schedule uses this computer's clock and fires only while Agent HQ runs. Run now always works.</p>
      <ol className="wf-edit-steps">
        {steps.map((s, k) => (
          <li key={k} className="wf-edit-step">
            <span className="wf-n">{k + 1}</span>
            <div className="wf-edit-fields">
              <div className="wf-row">
                {s.kind === 'agent' ? (
                  <select aria-label={`Step ${k + 1} agent`} value={s.agentId} onChange={(e) => setStep(k, { agentId: e.target.value })}>
                    {agents.map((a) => { const why = assignBlocked(world, a); return <option key={a.id} value={a.id} disabled={!!why} title={why ?? undefined}>{a.name}{why ? ' (other account)' : ''}</option>; })}
                  </select>
                ) : <strong className="wf-approval-label">Approval</strong>}
                <input aria-label={`Step ${k + 1} title`} value={s.title} maxLength={120} placeholder={s.kind === 'agent' ? 'Task title' : 'What needs your OK'} onChange={(e) => setStep(k, { title: e.target.value })} />
              </div>
              {s.kind === 'agent' && <textarea aria-label={`Step ${k + 1} task details`} rows={2} value={s.prompt} placeholder="Details for the agent (optional)" onChange={(e) => setStep(k, { prompt: e.target.value })} />}
            </div>
            <div className="wf-edit-actions">
              <button type="button" className="icon-btn" aria-label="Move up" disabled={k === 0} onClick={() => move(k, -1)}>↑</button>
              <button type="button" className="icon-btn" aria-label="Move down" disabled={k === steps.length - 1} onClick={() => move(k, 1)}>↓</button>
              <button type="button" className="icon-btn danger" aria-label={`Remove step ${k + 1}`} disabled={steps.length === 1} onClick={() => setSteps((l) => l.filter((_, i) => i !== k))}>🗑</button>
            </div>
          </li>
        ))}
      </ol>
      <div className="row">
        <button type="button" className="small ghost" disabled={agents.length === 0} onClick={() => setSteps((l) => [...l, blankStep('agent', agents)])}>+ Agent step</button>
        <button type="button" className="small ghost" onClick={() => setSteps((l) => [...l, blankStep('approval', agents)])}>+ Approval step</button>
        <span className="spacer" />
        <button type="button" className="ghost" onClick={onDone}>Cancel</button>
        <button type="submit" disabled={saving || !name.trim() || !projectId}>{workflow ? 'Save' : 'Create workflow'}</button>
      </div>
    </form>
  );
}

/** A floor's workflows: what runs, in which order, and where each run stands. */
export function WorkflowsTab({ world, floor }: { world: Snapshot; floor: Floor }) {
  const [editing, setEditing] = useState<Workflow | 'new' | null>(null);
  const workflows = world.workflows.filter((w) => w.floorId === floor.id);
  const hasProject = world.projects.some((p) => p.floorId === floor.id);
  if (editing) return <Editor world={world} floor={floor} workflow={editing === 'new' ? undefined : editing} onDone={() => setEditing(null)} />;
  return (
    <div className="wf-list">
      <div className="row">
        <p className="hint wf-intro">A workflow hands work from one agent to the next. Each agent step becomes a board task, and an approval step waits for you.</p>
        <button type="button" className="small" disabled={!hasProject} title={hasProject ? undefined : 'Add a project to this floor first: the tasks need one'} onClick={() => setEditing('new')}>+ New workflow</button>
      </div>
      {workflows.length === 0 && <p className="muted">No workflows on this floor yet.</p>}
      {workflows.map((w) => <WorkflowCard key={w.id} world={world} workflow={w} onEdit={() => setEditing(w)} />)}
    </div>
  );
}
