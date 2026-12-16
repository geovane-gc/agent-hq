import { randomUUID } from 'node:crypto';
import type {
  Agent, ChannelAuthor, ChannelNotice, ID, Task, User, Workflow, WorkflowInput, WorkflowRun, WorkflowStep, WorkflowTrigger,
} from '@agent-hq/protocol';
import type { Channels } from './channels.ts';
import { MAX_MESSAGE } from './channels.ts';
import type { Db } from './db.ts';
import type { Store } from './store.ts';

// A floor's workflows and their runs. Both are small JSON entities in the
// office database, so a run survives a host restart: it follows its task
// (still queued, or resumed by a player) or waits for its approval, whenever
// it comes back. A step starts when the one before is done, which is when its
// task reaches review or done; every task event of a running step moves the
// run along (see `advance`). Scheduled triggers fire from a timer while the
// host runs and are not made up for the time it was off.

/** How often the clock is checked against the schedules. */
const SCHEDULE_CHECK_MS = 5_000;
const MAX_STEPS = 20;
const MAX_NAME = 60;
const MAX_TITLE = 120;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** What a run needs from the rest of the office. */
export interface WorkflowHost {
  /** Throws unless the player's own Claude account runs the agent. */
  assertCanRun(agent: Agent, userId: ID): void;
  /** Puts a task on the agent's board; it starts when the agent is free. */
  assign(userId: ID, task: { projectId: ID; title: string; description: string; agentId: ID }): Task;
}

/** The first time after `after` (ms) a schedule fires, on the host's local clock. */
export function nextRun(trigger: Exclude<WorkflowTrigger, { kind: 'manual' }>, after: number): number {
  const [hours, minutes] = trigger.time.split(':').map(Number);
  for (let day = 0; ; day++) {
    const at = new Date(after);
    at.setDate(at.getDate() + day);
    at.setHours(hours, minutes, 0, 0);
    if (at.getTime() > after && (trigger.kind === 'daily' || at.getDay() === trigger.weekday)) return at.getTime();
  }
}

function text(value: unknown, field: string, max: number): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${field} is required`);
  if (value.trim().length > max) throw new Error(`${field} is limited to ${max} characters`);
  return value.trim();
}

function parseTrigger(raw: WorkflowTrigger | undefined): WorkflowTrigger {
  if (raw?.kind === 'manual') return { kind: 'manual' };
  if (raw?.kind === 'daily' || raw?.kind === 'weekly') {
    if (typeof raw.time !== 'string' || !TIME.test(raw.time)) throw new Error('The time must look like 09:00');
    if (raw.kind === 'daily') return { kind: 'daily', time: raw.time };
    if (!Number.isInteger(raw.weekday) || raw.weekday < 0 || raw.weekday > 6) throw new Error('The weekday must be 0 (Sunday) to 6 (Saturday)');
    return { kind: 'weekly', weekday: raw.weekday, time: raw.time };
  }
  throw new Error('Pick a trigger: manual, daily or weekly');
}

export class Workflows {
  private readonly db: Db;
  private readonly store: Store;
  private readonly channels: Channels;
  private readonly host: WorkflowHost;
  private readonly now: () => number;
  private readonly workflows = new Map<ID, Workflow>();
  private readonly runsById = new Map<ID, WorkflowRun>();
  /** When each scheduled workflow fires next. */
  private readonly due = new Map<ID, number>();
  private timer: NodeJS.Timeout | null = null;

  constructor(db: Db, store: Store, channels: Channels, host: WorkflowHost, now: () => number) {
    this.db = db;
    this.store = store;
    this.channels = channels;
    this.host = host;
    this.now = now;
    for (const w of db.loadEntities<Workflow>('workflow')) {
      this.workflows.set(w.id, w);
      this.arm(w);
    }
    for (const r of db.loadEntities<WorkflowRun>('workflow_run')) this.runsById.set(r.id, r);
    store.on('event', (e) => {
      if (e.type === 'task' || e.type === 'task_removed') {
        const taskId = e.type === 'task' ? e.task.id : e.id;
        for (const run of this.runsById.values()) {
          // Deferred: the event comes from inside whatever changed the task.
          if (run.status === 'running' && run.steps.some((s) => s.state === 'working' && s.taskId === taskId)) setImmediate(() => this.advanceSafely(run.id));
        }
      } else if (e.type === 'floor_removed') {
        for (const w of this.all().filter((x) => x.floorId === e.id)) this.drop(w, 'The floor was removed.');
      } else if (e.type === 'project_removed') {
        for (const w of this.all().filter((x) => x.projectId === e.id)) this.drop(w, 'The project was removed.');
      }
    });
  }

  all(): Workflow[] {
    return [...this.workflows.values()];
  }

  /** Each workflow has at most one run kept besides a running one: its latest. */
  runs(): WorkflowRun[] {
    return [...this.runsById.values()];
  }

  /** Starts watching the clock for scheduled triggers. */
  start() {
    this.timer = setInterval(() => this.fireDue(), SCHEDULE_CHECK_MS);
    this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
  }

  // ------------------------------------------------------------------ commands

  create(floorId: ID, input: WorkflowInput, user: User): Workflow {
    this.store.require('floor', floorId);
    const workflow: Workflow = { ...this.parse(floorId, input, user.id), id: randomUUID(), floorId, ownerId: user.id, createdAt: Date.now() };
    return this.saveWorkflow(workflow);
  }

  update(id: ID, input: WorkflowInput, user: User): Workflow {
    const before = this.mine(id, user);
    return this.saveWorkflow({ ...before, ...this.parse(before.floorId, input, before.ownerId) });
  }

  remove(id: ID, user: User) {
    this.drop(this.mine(id, user), 'The workflow was deleted.');
  }

  run(id: ID, user: User): WorkflowRun {
    const workflow = this.workflows.get(id);
    if (!workflow) throw new Error('Workflow not found');
    return this.startRun(workflow, user.id, 'manual');
  }

  resolve(runId: ID, step: number, decision: 'approve' | 'reject', user: User): WorkflowRun {
    const run = this.runsById.get(runId);
    if (!run) throw new Error('Workflow run not found');
    // Nothing approves on a person's behalf: only the player the run is for.
    if (user.id !== run.userId) throw new Error(`Only ${this.store.get('user', run.userId)?.name ?? 'the player this run is for'} can answer this approval`);
    const gate = run.steps[step];
    if (run.status !== 'running' || gate?.state !== 'waiting') throw new Error('That approval was already answered');
    const title = gate.step.title;
    if (decision === 'reject') {
      this.say(run.floorId, `${user.name} rejected "${title}".`);
      this.end(run, 'stopped', `${user.name} rejected step ${step + 1}.`);
    } else {
      this.say(run.floorId, `${user.name} approved "${title}".`);
      this.setStep(run, step, { state: 'done' });
      this.advance(run.id);
    }
    return this.runsById.get(run.id)!;
  }

  // ------------------------------------------------------------------ definitions

  /** A workflow its owner or the office owner may change. */
  private mine(id: ID, user: User): Workflow {
    const workflow = this.workflows.get(id);
    if (!workflow) throw new Error('Workflow not found');
    if (user.role !== 'owner' && user.id !== workflow.ownerId) throw new Error('Only the player this workflow runs for can change it');
    return workflow;
  }

  /** What a player sent, checked once here; the rest of the code trusts the result. */
  private parse(floorId: ID, raw: WorkflowInput, ownerId: ID): WorkflowInput {
    const project = this.store.get('project', raw?.projectId);
    if (!project || project.floorId !== floorId) throw new Error('Pick a project of this floor for the tasks');
    if (!Array.isArray(raw.steps) || raw.steps.length < 1 || raw.steps.length > MAX_STEPS) throw new Error(`A workflow has 1 to ${MAX_STEPS} steps`);
    const steps = raw.steps.map((s, i): WorkflowStep => {
      const where = `Step ${i + 1}`;
      if (s?.kind === 'approval') return { kind: 'approval', title: text(s.title, `${where}: the title`, MAX_TITLE) };
      if (s?.kind !== 'agent') throw new Error(`${where} must be an agent step or an approval`);
      const agent = this.store.get('agent', s.agentId);
      if (!agent || agent.kind === 'repo' || agent.floorId !== floorId) throw new Error(`${where}: pick an agent of this floor`);
      this.host.assertCanRun(agent, ownerId);
      const prompt = typeof s.prompt === 'string' ? s.prompt.trim() : '';
      if (prompt.length > MAX_MESSAGE) throw new Error(`${where}: the task is limited to ${MAX_MESSAGE} characters`);
      return { kind: 'agent', agentId: agent.id, title: text(s.title, `${where}: the title`, MAX_TITLE), prompt };
    });
    return { name: text(raw.name, 'The name', MAX_NAME), projectId: project.id, trigger: parseTrigger(raw.trigger), steps };
  }

  private saveWorkflow(workflow: Workflow): Workflow {
    this.workflows.set(workflow.id, workflow);
    this.db.putEntity('workflow', workflow.id, workflow);
    this.arm(workflow);
    this.store.broadcast({ type: 'workflow', workflow });
    return workflow;
  }

  /** Deletes a workflow and its runs, stopping the one that is running. */
  private drop(workflow: Workflow, reason: string) {
    for (const run of this.runsById.values()) {
      if (run.workflowId !== workflow.id) continue;
      if (run.status === 'running') this.end(run, 'stopped', reason);
      this.runsById.delete(run.id);
      this.db.deleteEntity('workflow_run', run.id);
    }
    this.workflows.delete(workflow.id);
    this.due.delete(workflow.id);
    this.db.deleteEntity('workflow', workflow.id);
    this.store.broadcast({ type: 'workflow_removed', id: workflow.id });
  }

  // ------------------------------------------------------------------ schedule

  private arm(workflow: Workflow) {
    if (workflow.trigger.kind === 'manual') this.due.delete(workflow.id);
    else this.due.set(workflow.id, nextRun(workflow.trigger, this.now()));
  }

  private fireDue() {
    const at = this.now();
    for (const [id, due] of this.due) {
      const workflow = this.workflows.get(id);
      if (!workflow || at < due) continue;
      this.arm(workflow);
      try {
        this.startRun(workflow, workflow.ownerId, 'schedule');
      } catch (err) {
        this.say(workflow.floorId, `Workflow "${workflow.name}" did not start on schedule: ${(err as Error).message}`);
      }
    }
  }

  // ------------------------------------------------------------------ runs

  private startRun(workflow: Workflow, userId: ID, by: WorkflowRun['by']): WorkflowRun {
    if (this.runs().some((r) => r.workflowId === workflow.id && r.status === 'running')) throw new Error(`"${workflow.name}" is still running`);
    for (const step of workflow.steps) {
      if (step.kind !== 'agent') continue;
      const agent = this.store.get('agent', step.agentId);
      if (!agent) throw new Error('An agent of this workflow is no longer in the office');
      this.host.assertCanRun(agent, userId);
    }
    // Only the latest run is kept.
    for (const old of this.runs().filter((r) => r.workflowId === workflow.id)) {
      this.runsById.delete(old.id);
      this.db.deleteEntity('workflow_run', old.id);
    }
    const run: WorkflowRun = {
      id: randomUUID(), workflowId: workflow.id, floorId: workflow.floorId, projectId: workflow.projectId, name: workflow.name, by, userId, status: 'running',
      steps: workflow.steps.map((step) => ({ step, state: 'queued', taskId: null })), stopReason: null, startedAt: Date.now(), endedAt: null,
    };
    this.saveRun(run);
    const who = by === 'schedule' ? 'on schedule' : `by ${this.store.get('user', userId)?.name ?? 'a player'}`;
    this.say(run.floorId, `Workflow "${run.name}" started ${who}.`, { kind: 'workflow', runId: run.id, event: 'started' });
    this.advance(run.id);
    return this.runsById.get(run.id)!;
  }

  private advanceSafely(runId: ID) {
    try {
      this.advance(runId);
    } catch (err) {
      console.warn(`Could not move a workflow run along: ${(err as Error).message}`);
    }
  }

  /** Moves a run as far as it can go: done steps are skipped, the next one starts, and it stops at one that is waiting or working. Safe to call again at any time. */
  private advance(runId: ID) {
    for (;;) {
      const run = this.runsById.get(runId);
      if (!run || run.status !== 'running') return;
      const k = run.steps.findIndex((s) => s.state !== 'done');
      if (k < 0) return this.end(run, 'finished', null);
      const { step, state, taskId } = run.steps[k];
      if (state === 'waiting') return;
      if (state === 'working') {
        const task = taskId ? this.store.get('task', taskId) : undefined;
        if (!task) return this.end(run, 'stopped', `The task of step ${k + 1} was deleted.`);
        if (task.status === 'failed') return this.end(run, 'stopped', `The task of step ${k + 1} failed.`);
        if (task.status === 'todo' || task.status === 'in_progress') return;
        this.setStep(run, k, { state: 'done' });
        continue;
      }
      if (step.kind === 'approval') {
        this.setStep(run, k, { state: 'waiting' });
        const approver = this.store.get('user', run.userId)?.name ?? 'the player';
        this.say(run.floorId, `Approval step: ${step.title}. The workflow waits for ${approver}.`, { kind: 'workflow', runId, event: 'approval', step: k });
        return;
      }
      let task: Task;
      try {
        task = this.host.assign(run.userId, { projectId: run.projectId, title: step.title, description: step.prompt, agentId: step.agentId });
      } catch (err) {
        return this.end(run, 'stopped', `Step ${k + 1} could not start: ${(err as Error).message}`);
      }
      this.setStep(run, k, { state: 'working', taskId: task.id });
      const before = run.steps.slice(0, k).reverse().find((s) => s.step.kind === 'agent')?.step;
      if (before?.kind === 'agent' && before.agentId !== step.agentId) {
        this.say(run.floorId, step.title, { kind: 'handoff', fromAgentId: before.agentId, toAgentId: step.agentId }, { kind: 'agent', id: before.agentId });
      }
    }
  }

  private setStep(run: WorkflowRun, k: number, patch: Partial<WorkflowRun['steps'][number]>) {
    this.saveRun({ ...run, steps: run.steps.map((s, i) => (i === k ? { ...s, ...patch } : s)) });
  }

  private end(run: WorkflowRun, status: 'finished' | 'stopped', reason: string | null) {
    const done = run.steps.filter((s) => s.state === 'done').length;
    this.saveRun({ ...run, status, stopReason: reason, endedAt: Date.now() });
    this.say(
      run.floorId,
      status === 'finished'
        ? `Workflow "${run.name}" finished: ${done} of ${run.steps.length} steps.`
        : `Workflow "${run.name}" stopped after ${done} of ${run.steps.length} steps. ${reason}`,
      { kind: 'workflow', runId: run.id, event: status },
    );
  }

  private saveRun(run: WorkflowRun) {
    this.runsById.set(run.id, run);
    this.db.putEntity('workflow_run', run.id, run);
    this.store.broadcast({ type: 'workflow_run', run });
  }

  /** Posts to the floor's channel, if the floor still has one. */
  private say(floorId: ID, body: string, notice?: ChannelNotice, author: ChannelAuthor = { kind: 'system' }) {
    const channel = this.channels.all().find((c) => c.floorId === floorId);
    if (channel) this.channels.post({ channelId: channel.id, author, body, notice });
  }
}
