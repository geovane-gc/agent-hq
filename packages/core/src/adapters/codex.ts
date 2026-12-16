import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import type { PermissionMode } from '@agent-hq/protocol';
import { claudeCommand } from './claude-code.ts';
import { cleanEnv } from './env.ts';
import { classifyFailure } from './failure.ts';
import type { AdapterHealth, AgentAdapter, AgentSession, PermissionDecision, SessionEvent, SessionOptions } from './adapter.ts';

// Drives the user's own `codex` CLI (OpenAI Codex), one `codex exec --json` process per turn; a later turn resumes the
// thread. Like Claude Code, Agent HQ never handles the login: Codex uses the one the user made with `codex login`.
//
// `codex exec` cannot stop to ask for approval, so what a session may do is fixed by its sandbox. The sandbox follows the
// permission mode, and any mode this adapter does not know gets the read-only one.

/** Finds the `codex` binary without going through a shell. */
export function resolveCodexBinary(): string {
  const override = process.env.AGENT_HQ_CODEX_PATH;
  if (override) return override;
  const win = process.platform === 'win32';
  const dirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
  dirs.push(path.join(os.homedir(), '.local', 'bin'));
  for (const dir of dirs) {
    const bin = path.join(dir, win ? 'codex.exe' : 'codex');
    if (existsSync(bin)) return bin;
    // npm's global install on Windows puts a .cmd shim next to the package; Node can't spawn it without a shell.
    const script = path.join(dir, 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
    if (win && existsSync(path.join(dir, 'codex.cmd')) && existsSync(script)) return script;
  }
  throw new Error('Codex not found. Install it (npm i -g @openai/codex, then `codex login`) or set AGENT_HQ_CODEX_PATH.');
}

export function sandboxFor(mode: PermissionMode): 'read-only' | 'workspace-write' | 'danger-full-access' {
  if (mode === 'acceptEdits') return 'workspace-write';
  if (mode === 'bypassPermissions') return 'danger-full-access';
  return 'read-only';
}

const MAX_OUTPUT = 4000;
const truncate = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}… (${s.length - n} more chars)` : s);

type Json = Record<string, any>;

class CodexSession implements AgentSession {
  readonly interactive = false;
  private readonly binary: string;
  private readonly opts: SessionOptions;
  private readonly onEvent: (e: SessionEvent) => void;
  private threadId: string | null;
  /** The first prompt of a new thread carries the system prompt: Codex has no flag for it. */
  private fresh: boolean;
  private readonly queue: string[] = [];
  private child: ChildProcess | null = null;
  private interrupted = false;
  private closed = false;
  private readonly exitedPromise: Promise<void>;
  private resolveExited!: () => void;

  constructor(binary: string, opts: SessionOptions, onEvent: (e: SessionEvent) => void) {
    this.binary = binary;
    this.opts = opts;
    this.onEvent = onEvent;
    this.threadId = opts.resumeSessionId;
    this.fresh = !opts.resumeSessionId;
    this.exitedPromise = new Promise((r) => { this.resolveExited = r; });
  }

  private args(): string[] {
    const { opts } = this;
    const args = ['exec', '--json', '--color', 'never', '--skip-git-repo-check', '-C', opts.cwd, '-s', sandboxFor(opts.permissionMode)];
    if (opts.model) args.push('-m', opts.model);
    for (const dir of opts.addDirs) args.push('--add-dir', dir);
    // The prompt comes on stdin ("-"): it can be long and must not be read as an option.
    if (this.threadId) args.push('resume', this.threadId);
    args.push('-');
    return args;
  }

  send(text: string) {
    if (this.closed) return;
    this.queue.push(text);
    this.next();
  }

  private next() {
    if (this.child || this.closed) return;
    const text = this.queue.shift();
    if (text === undefined) return;
    const prompt = this.fresh && this.opts.systemPrompt ? `${this.opts.systemPrompt}\n\n---\n\n${text}` : text;
    this.fresh = false;
    this.onEvent({ type: 'turn_start', prompt: text });
    this.interrupted = false;

    const [command, args] = claudeCommand(this.binary, this.args());
    const child = spawn(command, args, { cwd: this.opts.cwd, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env: cleanEnv() });
    this.child = child;
    let stderr = '';
    let ended = false;
    let lastError: string | null = null;
    const started = new Map<string, true>();
    const end = (ok: boolean, error: string | null, usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, costUsd: 0 }) => {
      if (ended) return;
      ended = true;
      const interrupted = this.interrupted;
      this.onEvent({
        type: 'turn_end', ok: ok && !interrupted, interrupted, error: interrupted ? null : error,
        ...(!ok && !interrupted && error ? { failure: classifyFailure(error) } : {}),
        usage,
      });
    };

    child.stderr!.on('data', (d) => { stderr = (stderr + d).slice(-4000); });
    child.stdin!.on('error', () => {});
    child.stdin!.end(prompt);
    let finished = false;
    const finish = (code: number | null) => {
      if (finished) return;
      finished = true;
      this.child = null;
      if (!ended) end(false, lastError ?? (code ? stderr.trim() || `Codex exited with code ${code}` : 'Codex ended without finishing the turn'));
      if (this.closed) {
        this.onEvent({ type: 'exit', code: 0, error: null });
        this.resolveExited();
      } else {
        this.next();
      }
    };
    child.on('error', (err) => { end(false, `Could not start Codex: ${err.message}`); finish(null); });
    child.on('close', finish);

    createInterface({ input: child.stdout! }).on('line', (line) => {
      let msg: Json;
      try { msg = JSON.parse(line); } catch { return; }
      try {
        const done = this.handle(msg, started, (e) => { lastError = e; });
        if (done) end(done.ok, done.error, done.usage);
      } catch (err) {
        this.onEvent({ type: 'transcript', kind: 'error', text: `Adapter error: ${(err as Error).message}` });
      }
    });
  }

  /** Turns one JSONL event into session events; returns how the turn ended when this one ends it. */
  private handle(msg: Json, started: Map<string, true>, noteError: (e: string) => void) {
    switch (msg.type) {
      case 'thread.started':
        if (msg.thread_id) {
          this.threadId = String(msg.thread_id);
          this.onEvent({ type: 'session', sessionId: this.threadId, interactive: false });
        }
        return;

      case 'item.started':
      case 'item.completed': {
        const item: Json = msg.item ?? {};
        const done = msg.type === 'item.completed';
        switch (item.type) {
          case 'agent_message':
            if (done && String(item.text ?? '').trim()) this.onEvent({ type: 'transcript', kind: 'text', text: String(item.text) });
            return;
          case 'reasoning':
            if (done && String(item.text ?? '').trim()) this.onEvent({ type: 'transcript', kind: 'thinking', text: String(item.text) });
            return;
          case 'command_execution': {
            const summary = `Running ${truncate(String(item.command ?? 'a command'), 80)}`;
            if (!started.has(item.id)) {
              started.set(item.id, true);
              this.onEvent({ type: 'activity', activity: summary });
              this.onEvent({ type: 'transcript', kind: 'tool_use', text: summary, meta: { tool: 'shell', toolUseId: item.id, input: { command: item.command } } });
            }
            if (done) {
              this.onEvent({
                type: 'transcript', kind: 'tool_result', text: truncate(String(item.aggregated_output ?? ''), MAX_OUTPUT),
                meta: { toolUseId: item.id, isError: item.exit_code !== undefined && item.exit_code !== 0 },
              });
            }
            return;
          }
          case 'file_change': {
            if (!done) return;
            const files = (Array.isArray(item.changes) ? item.changes : []).map((c: Json) => path.basename(String(c.path ?? ''))).filter(Boolean);
            const summary = `Editing ${files.join(', ') || 'files'}`;
            this.onEvent({ type: 'activity', activity: summary });
            this.onEvent({ type: 'transcript', kind: 'tool_use', text: summary, meta: { tool: 'file_change', toolUseId: item.id, input: { changes: item.changes } } });
            return;
          }
          case 'mcp_tool_call':
          case 'web_search':
            if (!done) this.onEvent({ type: 'activity', activity: item.type === 'web_search' ? 'Browsing the web' : `Using ${item.server ?? 'a tool'} / ${item.tool ?? ''}` });
            return;
          case 'error':
            if (done) this.onEvent({ type: 'transcript', kind: 'error', text: String(item.message ?? 'Codex reported an error') });
            return;
        }
        return;
      }

      case 'error':
        noteError(String(msg.message ?? 'Codex reported an error'));
        return;

      case 'turn.failed':
        return { ok: false, error: String(msg.error?.message ?? 'The turn failed'), usage: undefined };

      case 'turn.completed': {
        const u = msg.usage ?? {};
        return {
          ok: true, error: null,
          usage: {
            inputTokens: Number(u.input_tokens ?? 0), outputTokens: Number(u.output_tokens ?? 0),
            cacheReadTokens: Number(u.cached_input_tokens ?? 0), cacheCreationTokens: 0, costUsd: 0,
          },
        };
      }
    }
  }

  interrupt() {
    if (!this.child) return;
    this.interrupted = true;
    this.queue.length = 0;
    this.child.kill();
  }

  // Codex never asks (see the top of this file), so there is nothing to answer, type into or resize.
  respondPermission(_requestId: string, _decision: PermissionDecision) {}

  write(_data: string) {}

  resize(_cols: number, _rows: number) {}

  close(): Promise<void> {
    if (this.closed) return this.exitedPromise;
    this.closed = true;
    this.queue.length = 0;
    if (this.child) {
      this.child.kill();
      setTimeout(() => this.child?.kill('SIGKILL'), 5000).unref();
    } else {
      this.onEvent({ type: 'exit', code: 0, error: null });
      this.resolveExited();
    }
    return this.exitedPromise;
  }
}

export class CodexAdapter implements AgentAdapter {
  readonly kind = 'codex';
  private binary: string | null = null;

  private resolve(): string {
    this.binary ??= resolveCodexBinary();
    return this.binary;
  }

  check(): Promise<AdapterHealth> {
    return new Promise((resolve) => {
      let bin: string;
      try { bin = this.resolve(); } catch (err) {
        resolve({ ok: false, version: null, error: (err as Error).message });
        return;
      }
      execFile(...claudeCommand(bin, ['--version']), { timeout: 15000, windowsHide: true }, (err, stdout) => {
        if (err) resolve({ ok: false, version: null, error: err.message });
        else resolve({ ok: true, version: stdout.trim(), error: null });
      });
    });
  }

  start(opts: SessionOptions, onEvent: (e: SessionEvent) => void): AgentSession {
    const session = new CodexSession(this.resolve(), opts, onEvent);
    if (opts.initialPrompt) session.send(opts.initialPrompt);
    return session;
  }
}
