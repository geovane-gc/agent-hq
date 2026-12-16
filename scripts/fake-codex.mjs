#!/usr/bin/env node
// A fake `codex` CLI for testing Agent HQ in isolation: no network, no login, no OpenAI account, Node built-ins only.
// Point Agent HQ at it with
//
//   AGENT_HQ_CODEX_PATH=/path/to/agent-hq/scripts/fake-codex.mjs
//
// It covers the ways the core drives the real CLI:
//
//   codex --version
//   codex exec [options] [resume <thread>] -     the prompt on stdin; JSONL events on stdout with --json
//
// Options the core passes are checked like the real CLI does (an unknown one fails with exit 2), and each run is logged
// with the sandbox it got, so a test can tell what the agent was allowed to do. A resumed thread must exist, like in Codex.
//
// Knobs (environment):
//   FAKE_CODEX_LOG       append one JSON line per run to this file
//   FAKE_CODEX_HOME      where threads are kept (default <tmp>/fake-codex-home)
//   FAKE_CODEX_DELAY     ms of "thinking" per turn (default 150)
//   FAKE_CODEX_VERSION   what --version prints (default "codex-cli 0.177.4 (fake)")
//
// Per-prompt directives (anywhere in the prompt): fake:slow=<ms>, fake:limit (the plan's usage limit is hit),
// fake:down (the API cannot be reached), fake:write=<file> (try to write a file: only a sandbox that allows it succeeds),
// fake:exit=<code>.

import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const env = process.env;
const argv = process.argv.slice(2);
const HOME = path.resolve(env.FAKE_CODEX_HOME || path.join(os.tmpdir(), 'fake-codex-home'));
const SANDBOXES = ['read-only', 'workspace-write', 'danger-full-access'];

const log = (action, data = {}) => {
  if (!env.FAKE_CODEX_LOG) return;
  try { appendFileSync(env.FAKE_CODEX_LOG, `${JSON.stringify({ ts: new Date().toISOString(), pid: process.pid, action, ...data })}\n`); } catch {}
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (message, code = 2) => { process.stderr.write(`error: ${message}\n`); process.exit(code); };
const emit = (event) => process.stdout.write(`${JSON.stringify(event)}\n`);

if (argv[0] === '--version' || argv[0] === '-V') {
  process.stdout.write(`${env.FAKE_CODEX_VERSION || 'codex-cli 0.177.4 (fake)'}\n`);
  process.exit(0);
}
if (argv[0] !== 'exec') fail(`the fake only knows \`codex exec\` and --version (got ${argv[0] ?? 'nothing'})`);

// ------------------------------------------------------------------ arguments

const WITH_VALUE = new Set(['--color', '-C', '--cd', '-s', '--sandbox', '-m', '--model', '--add-dir', '-c', '--config', '-o', '--output-last-message', '-p', '--profile']);
const FLAGS = new Set(['--json', '--skip-git-repo-check', '--ephemeral', '--dangerously-bypass-approvals-and-sandbox', '--ignore-user-config', '--ignore-rules', '--trust']);
const opts = { addDirs: [] };
const positionals = [];
const rest = argv.slice(1);
for (let i = 0; i < rest.length; i++) {
  const a = rest[i];
  if (a === '-') positionals.push(a);
  else if (a.startsWith('-')) {
    if (FLAGS.has(a)) opts[a] = true;
    else if (WITH_VALUE.has(a)) {
      const value = rest[++i];
      if (value === undefined) fail(`a value is required for '${a}'`);
      if (a === '--add-dir') opts.addDirs.push(value); else opts[a] = value;
    } else fail(`unexpected argument '${a}' found`);
  } else positionals.push(a);
}
const resume = positionals[0] === 'resume';
const threadId = resume ? positionals[1] : null;
const sandbox = opts['--dangerously-bypass-approvals-and-sandbox'] ? 'danger-full-access' : (opts['-s'] ?? opts['--sandbox'] ?? 'read-only');
if (!SANDBOXES.includes(sandbox)) fail(`invalid value '${sandbox}' for '--sandbox'`);
const cwd = path.resolve(opts['-C'] ?? opts['--cd'] ?? process.cwd());
if (!existsSync(cwd)) fail(`working directory ${cwd} does not exist`, 1);

// ------------------------------------------------------------------ the turn

let stdin = '';
if (positionals.at(-1) === '-' || positionals.length === (resume ? 2 : 0)) {
  stdin = await new Promise((resolve) => {
    let s = '';
    process.stdin.setEncoding('utf8').on('data', (d) => { s += d; }).on('end', () => resolve(s));
  });
}
const prompt = stdin || positionals.at(-1) || '';
if (!prompt.trim()) fail('no prompt was given', 1);

// A new thread's first prompt carries the system prompt in front of the lead's words, after a rule.
const split = prompt.lastIndexOf('\n\n---\n\n');
const said = split >= 0 ? prompt.slice(split + 7) : prompt;
const directives = {};
for (const m of prompt.matchAll(/fake:(\w+)(?:=([^\s]+))?/g)) directives[m[1]] = m[2] ?? true;
const clean = said.replace(/fake:\w+(=[^\s]+)?/g, '').replace(/\s+/g, ' ').trim().slice(0, 160);

mkdirSync(path.join(HOME, 'threads'), { recursive: true });
const id = threadId ?? randomUUID();
const file = path.join(HOME, 'threads', `${id}.json`);
if (resume && !existsSync(file)) fail(`no recorded session found with id ${id}`, 1);
const thread = resume ? JSON.parse(readFileSync(file, 'utf8')) : { turns: 0 };
thread.turns++;
writeFileSync(file, JSON.stringify(thread));

log('exec', {
  threadId: id, resumed: resume, sandbox, model: opts['-m'] ?? opts['--model'] ?? null, cwd, addDirs: opts.addDirs, json: !!opts['--json'],
  systemPrompt: split >= 0, prompt: said.slice(0, 300), args: rest.filter((a) => !a.startsWith('fake:')).slice(0, 30),
});

emit({ type: 'thread.started', thread_id: id });
emit({ type: 'turn.started' });
await sleep(Number(directives.slow ?? env.FAKE_CODEX_DELAY ?? 150));

if (directives.exit !== undefined) process.exit(Number(directives.exit) || 1);
if (directives.limit) {
  const message = "You've hit your usage limit. Upgrade to Pro or try again in 3 hours 12 minutes.";
  emit({ type: 'error', message });
  emit({ type: 'turn.failed', error: { message } });
  process.exit(1);
}
if (directives.down) {
  const message = 'stream disconnected before completion: error sending request for url (https://api.openai.com/v1/responses): connection refused';
  emit({ type: 'error', message });
  emit({ type: 'turn.failed', error: { message } });
  process.exit(1);
}

let wrote = '';
if (typeof directives.write === 'string') {
  const target = path.resolve(cwd, decodeURIComponent(directives.write));
  const itemId = 'item_1';
  const command = `touch ${path.basename(target)}`;
  emit({ type: 'item.started', item: { id: itemId, type: 'command_execution', command, aggregated_output: '', exit_code: null, status: 'in_progress' } });
  let output;
  let code = 0;
  if (sandbox === 'read-only') {
    output = `touch: cannot touch '${path.basename(target)}': Read-only file system`;
    code = 1;
  } else if (sandbox === 'workspace-write' && path.relative(cwd, target).startsWith('..')) {
    output = `touch: cannot touch '${target}': Operation not permitted (outside the workspace)`;
    code = 1;
  } else {
    writeFileSync(target, 'written by the fake codex\n');
    output = '';
  }
  emit({ type: 'item.completed', item: { id: itemId, type: 'command_execution', command, aggregated_output: output, exit_code: code, status: code ? 'failed' : 'completed' } });
  wrote = code ? ` I could not write ${path.basename(target)}: ${output}` : ` I wrote ${path.basename(target)}.`;
}

const text = `Hi! I'm a fake Codex (sandbox: ${sandbox}). You said: "${clean}"${wrote}`;
emit({ type: 'item.completed', item: { id: 'item_2', type: 'reasoning', text: 'Thinking about the request.' } });
emit({ type: 'item.completed', item: { id: 'item_3', type: 'agent_message', text } });
emit({ type: 'turn.completed', usage: { input_tokens: 1000 + prompt.length, cached_input_tokens: 0, output_tokens: Math.ceil(text.length / 4) + 20 } });
log('reply', { threadId: id, text });
process.exit(0);
