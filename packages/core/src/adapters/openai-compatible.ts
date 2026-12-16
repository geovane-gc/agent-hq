import { randomUUID } from 'node:crypto';
import type { AdapterHealth, AgentAdapter, AgentSession, PermissionDecision, SessionEvent, SessionOptions } from './adapter.ts';
import { classifyFailure, failureOfStatus } from './failure.ts';

// Talks to any server that speaks the chat completions API (Ollama, LM Studio, vLLM, a hosted one): the base URL, model
// and key come from the host's settings. It is a chat model with no tools: it cannot read files, edit them or run
// commands, so nothing it does could need an approval. Its conversation lives in memory, so a later session starts over.

const TURN_TIMEOUT_MS = 10 * 60_000;

type Json = Record<string, any>;
type Message = { role: 'system' | 'user' | 'assistant'; content: string };

function replyText(body: Json): string {
  const content = body.choices?.[0]?.message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((part: Json) => (typeof part?.text === 'string' ? part.text : '')).join('');
  return '';
}

class OpenAIChatSession implements AgentSession {
  readonly interactive = false;
  private readonly endpoint: NonNullable<SessionOptions['endpoint']>;
  private readonly model: string;
  private readonly onEvent: (e: SessionEvent) => void;
  private readonly history: Message[];
  private readonly queue: string[] = [];
  private readonly sessionId = randomUUID();
  private announced = false;
  private busy: AbortController | null = null;
  private interrupted = false;
  private closed = false;

  constructor(opts: SessionOptions, onEvent: (e: SessionEvent) => void) {
    if (!opts.endpoint) throw new Error('No OpenAI-compatible endpoint is set up. Add one in Settings.');
    this.endpoint = opts.endpoint;
    this.model = opts.model || opts.endpoint.model;
    this.onEvent = onEvent;
    this.history = opts.systemPrompt ? [{ role: 'system', content: opts.systemPrompt }] : [];
  }

  send(text: string) {
    if (this.closed) return;
    this.queue.push(text);
    void this.next();
  }

  private async next() {
    if (this.busy) return;
    const text = this.queue.shift();
    if (text === undefined) return;
    if (!this.announced) {
      this.announced = true;
      this.onEvent({ type: 'session', sessionId: this.sessionId, interactive: false });
    }
    this.onEvent({ type: 'turn_start', prompt: text });
    this.interrupted = false;
    const controller = new AbortController();
    this.busy = controller;
    this.history.push({ role: 'user', content: text });
    const usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, costUsd: 0 };
    try {
      const reply = await this.ask(AbortSignal.any([controller.signal, AbortSignal.timeout(TURN_TIMEOUT_MS)]), usage);
      this.history.push({ role: 'assistant', content: reply });
      this.onEvent({ type: 'transcript', kind: 'text', text: reply });
      this.onEvent({ type: 'turn_end', ok: true, interrupted: false, error: null, usage });
    } catch (err) {
      this.history.pop();
      const { message, failure } = err as Error & { failure?: 'limit' | 'unreachable' };
      if (this.interrupted) this.onEvent({ type: 'turn_end', ok: false, interrupted: true, error: null, usage });
      else this.onEvent({ type: 'turn_end', ok: false, interrupted: false, error: message, ...(failure ? { failure } : {}), usage });
    } finally {
      this.busy = null;
      if (this.closed) this.onEvent({ type: 'exit', code: 0, error: null });
      else void this.next();
    }
  }

  private async ask(signal: AbortSignal, usage: { inputTokens: number; outputTokens: number }): Promise<string> {
    const { baseUrl, apiKey } = this.endpoint;
    const url = `${baseUrl.replace(/\/+$/, '')}/chat/completions`;
    let res: Response;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
        body: JSON.stringify({ model: this.model, messages: this.history, stream: false }),
        signal,
      });
    } catch (err) {
      if (signal.aborted && !this.interrupted) throw Object.assign(new Error(`${new URL(url).origin} did not answer in time`), { failure: 'unreachable' });
      const cause = (err as { cause?: { code?: string; message?: string } }).cause;
      const why = cause?.code ?? cause?.message ?? (err as Error).message;
      throw Object.assign(new Error(`Could not reach ${new URL(url).origin}: ${why}`), { failure: 'unreachable' });
    }
    const raw = await res.text();
    let body: Json = {};
    try { body = JSON.parse(raw); } catch {}
    if (!res.ok) {
      const detail = String(body.error?.message ?? body.error ?? raw).slice(0, 300);
      throw Object.assign(new Error(`HTTP ${res.status}: ${detail}`), { failure: failureOfStatus(res.status, detail) ?? classifyFailure(String(body.error?.code ?? '')) });
    }
    usage.inputTokens = Number(body.usage?.prompt_tokens ?? 0);
    usage.outputTokens = Number(body.usage?.completion_tokens ?? 0);
    return replyText(body).trim() || '(The model sent an empty reply.)';
  }

  interrupt() {
    this.interrupted = true;
    this.queue.length = 0;
    this.busy?.abort();
  }

  // A chat has nothing to approve, no terminal to type into and no size.
  respondPermission(_requestId: string, _decision: PermissionDecision) {}

  write(_data: string) {}

  resize(_cols: number, _rows: number) {}

  close(): Promise<void> {
    if (this.closed) return Promise.resolve();
    this.closed = true;
    this.queue.length = 0;
    if (this.busy) {
      this.interrupted = true;
      this.busy.abort();
    } else {
      this.onEvent({ type: 'exit', code: 0, error: null });
    }
    return Promise.resolve();
  }
}

export class OpenAICompatibleAdapter implements AgentAdapter {
  readonly kind = 'openai-compatible';

  /** Nothing to install: whether it can run depends on the endpoint in settings. */
  check(): Promise<AdapterHealth> {
    return Promise.resolve({ ok: true, version: null, error: null });
  }

  start(opts: SessionOptions, onEvent: (e: SessionEvent) => void): AgentSession {
    const session = new OpenAIChatSession(opts, onEvent);
    if (opts.initialPrompt) session.send(opts.initialPrompt);
    return session;
  }
}
