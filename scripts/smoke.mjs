// End-to-end smoke test with the fake Claude Code (scripts/fake-claude.mjs):
// starts the core on a temp data dir and a free port, then drives it over
// HTTP and WebSocket as the owner. Never touches ~/.agent-hq or a real
// Claude login. Needs the built UI (`npm run build`).
//
//   npm run smoke                  # temp dir, removed afterwards
//   SMOKE_DIR=/some/dir npm run smoke   # keep everything there (logs, data)
//   SMOKE_KEEP=1 npm run smoke     # keep the temp dir
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const FAKE = path.join(ROOT, 'scripts', 'fake-claude.mjs');
const TIMEOUT_MS = Number(process.env.SMOKE_TIMEOUT_MS ?? 180_000);

const base = process.env.SMOKE_DIR ? path.resolve(process.env.SMOKE_DIR) : mkdtempSync(path.join(os.tmpdir(), 'agent-hq-smoke-'));
const MARKER = path.join(base, '.agent-hq-smoke');
if (process.env.SMOKE_DIR && existsSync(base)) {
  // Only ever wipe a dir an earlier smoke run created.
  if (readdirSync(base).length && !existsSync(MARKER)) {
    console.error(`smoke: SMOKE_DIR ${base} is not empty and was not created by the smoke test; refusing to wipe it`);
    process.exit(2);
  }
  rmSync(base, { recursive: true, force: true });
}
mkdirSync(base, { recursive: true });
writeFileSync(MARKER, '');
const dirs = {
  data: path.join(base, 'data'),
  claude: path.join(base, 'claude-default'),
  home: path.join(base, 'home'),
  headless: path.join(base, 'headless'),
};
for (const d of Object.values(dirs)) mkdirSync(d, { recursive: true });
const fakeLog = path.join(base, 'fake-claude.log');
// The core's clock for workflow schedules: the test sets the time by writing a number of ms here.
const clockFile = path.join(base, 'clock');
const coreLogFile = path.join(base, 'core.log');

// Everything below (the core, its agents, the fake CLI) sees only the temp dirs.
for (const k of Object.keys(process.env)) if (k.startsWith('AGENT_HQ_') || k.startsWith('FAKE_CLAUDE_')) delete process.env[k];
Object.assign(process.env, {
  AGENT_HQ_CLAUDE_PATH: FAKE,
  CLAUDE_CONFIG_DIR: dirs.claude,
  HOME: dirs.home,
  USERPROFILE: dirs.home,
  FAKE_CLAUDE_LOG: fakeLog,
  FAKE_CLAUDE_MCP: 'agent-hq',
  FAKE_CLAUDE_DELAY: '150',
  AGENT_HQ_CLOCK_FILE: clockFile,
});

// ------------------------------------------------------------------ reporting

const results = [];
let core = null;
let coreLog = '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function check(name, pass, detail = '') {
  results.push({ name, pass: !!pass });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
  return !!pass;
}

function must(name, pass, detail) {
  if (!check(name, pass, detail)) throw new Error(`required check failed: ${name}`);
}

function fakeEvents() {
  if (!existsSync(fakeLog)) return [];
  return readFileSync(fakeLog, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

const isAlive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

/** Stops the core with SIGTERM; true when it exited by itself. */
async function stopCore() {
  const exited = new Promise((r) => core.once('exit', r));
  core.kill('SIGTERM');
  const done = await Promise.race([exited.then(() => true), sleep(10_000).then(() => false)]);
  if (!done) { core.kill('SIGKILL'); await exited; }
  return done;
}

/** Starts the core on `port`; true once it listens. */
async function startCore(port) {
  const from = coreLog.length;
  core = spawn(process.execPath, ['packages/core/src/index.ts', '--data-dir', dirs.data, '--port', String(port)], {
    cwd: ROOT, env: process.env, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const onOut = (d) => { coreLog += d; };
  core.stdout.setEncoding('utf8').on('data', onOut);
  core.stderr.setEncoding('utf8').on('data', onOut);
  return Promise.race([
    new Promise((r) => { const t = setInterval(() => { if (/open: http/.test(coreLog.slice(from))) { clearInterval(t); r(true); } }, 100); }),
    new Promise((r) => core.once('exit', () => r(false))),
    sleep(30_000).then(() => false),
  ]);
}

async function shutdown() {
  if (core && core.exitCode === null && core.signalCode === null) check('core shuts down on SIGTERM', await stopCore());
  // Agent sessions must not outlive the core.
  const pids = [...new Set(fakeEvents().filter((e) => e.action === 'session_start').map((e) => e.pid))];
  for (let i = 0; i < 30 && pids.some(isAlive); i++) await sleep(100);
  const left = pids.filter(isAlive);
  for (const pid of left) { try { process.kill(pid, 'SIGKILL'); } catch {} }
  if (pids.length) check('no fake Claude Code session outlives the core', left.length === 0, left.length ? `killed ${left.join(', ')}` : `${pids.length} sessions`);
}

// ------------------------------------------------------------------ helpers

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function connect(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const client = {
      ws, first: null, events: [], closed: null, nextId: 1, pending: new Map(), waiters: [],
      request(command, args = {}) {
        return new Promise((res, rej) => {
          const id = client.nextId++;
          client.pending.set(id, { res, rej });
          ws.send(JSON.stringify({ type: 'request', id, command, args }));
        });
      },
      /**
       * Resolves with the next event matching `pred`, already received or not.
       * Events are consumed in order: everything up to the match is dropped.
       */
      waitFor(what, pred, ms = 20_000) {
        const i = client.events.findIndex(pred);
        if (i >= 0) return Promise.resolve(client.events.splice(0, i + 1)[i]);
        return new Promise((res, rej) => {
          const w = { pred, res, timer: setTimeout(() => { client.waiters = client.waiters.filter((x) => x !== w); rej(new Error(`timed out waiting for ${what}`)); }, ms) };
          client.waiters.push(w);
        });
      },
    };
    ws.onmessage = (ev) => {
      const msg = JSON.parse(String(ev.data));
      // Events can arrive before the snapshot (e.g. the owner going online).
      if (!client.first && (msg.type === 'snapshot' || msg.type === 'lobby')) { client.first = msg; resolve(client); }
      if (msg.type === 'reply') {
        const p = client.pending.get(msg.id);
        client.pending.delete(msg.id);
        if (msg.ok) p?.res(msg.result); else p?.rej(new Error(msg.error));
      } else if (msg.type === 'event') {
        const w = client.waiters.find((x) => x.pred(msg.event));
        if (w) { clearTimeout(w.timer); client.waiters = client.waiters.filter((x) => x !== w); client.events.length = 0; w.res(msg.event); }
        else client.events.push(msg.event);
      }
    };
    ws.onclose = (ev) => { client.closed = ev.code; if (!client.first) reject(Object.assign(new Error(`closed ${ev.code} ${ev.reason}`), { code: ev.code })); };
    ws.onerror = () => {};
  });
}

const agentEvent = (id, pred) => (e) => e.type === 'agent' && e.agent.id === id && pred(e.agent);

// ------------------------------------------------------------------ the test

async function main() {
  console.log(`smoke: working in ${base}`);
  if (!existsSync(path.join(ROOT, 'apps/web/dist/index.html'))) throw new Error('apps/web/dist is missing: run `npm run build` first');

  // The fake's default login, as a player would have after `claude auth login`.
  const seed = spawnSync(process.execPath, [FAKE, 'auth', 'login'], { input: '', encoding: 'utf8', env: process.env });
  must('fake claude: seeded default login', seed.status === 0, seed.stderr.trim());

  const port = await freePort();
  const started = await startCore(port);
  must('core starts and listens', started, `port ${port}`);
  check('core reports the fake Claude Code version', /Claude Code 2\.1\.0 \(Claude Code\)/.test(coreLog));

  // HTTP: the built UI is served.
  const page = await fetch(`http://127.0.0.1:${port}/`);
  const html = await page.text();
  must('HTTP serves the web UI', page.status === 200 && /<div id="root">/.test(html), `status ${page.status}`);

  // Pixel view: every catalog item has a sprite in the shipped atlas, as big as the footprint the game checks placement against.
  const { DECOR_CATALOG } = await import(pathToFileURL(path.join(ROOT, 'packages/protocol/src/catalog.ts')).href);
  const { ART } = await import(pathToFileURL(path.join(ROOT, 'apps/web/src/pixel/look.ts')).href);
  const atlas = await (await fetch(`http://127.0.0.1:${port}/pixel/atlas.json`)).json();
  const TILE_M = 0.8;
  const noArt = DECOR_CATALOG.filter((i) => !atlas.furniture[ART[i.id]]).map((i) => i.id);
  check('pixel view: every catalog item has sprites', noArt.length === 0, noArt.join(', '));
  const misfit = DECOR_CATALOG.filter((i) => {
    const rot = atlas.furniture[ART[i.id]]?.rot ?? [];
    return rot.length !== 4 || Math.abs(rot[0][6] - i.footprint[0] / TILE_M) > 0.01 || Math.abs(rot[0][7] - i.footprint[1] / TILE_M) > 0.01;
  }).map((i) => i.id);
  check('pixel view: sprites cover the catalog footprints in four turns', misfit.length === 0, misfit.join(', '));

  const token = readFileSync(path.join(dirs.data, 'owner-token'), 'utf8').trim();
  const wsUrl = (t) => `ws://127.0.0.1:${port}/ws?token=${encodeURIComponent(t)}`;
  const rejected = await connect(wsUrl('not-the-token')).then(() => null, (err) => err.code);
  check('WebSocket rejects a wrong token', rejected === 4001, `close code ${rejected}`);

  // Fresh install: the owner lands in the lobby and creates an office.
  let owner = await connect(wsUrl(token));
  if (owner.first.type === 'lobby') {
    check('owner gets the lobby on a fresh install', owner.first.offices.length === 0);
    const office = await owner.request('create_office', { name: 'Smoke office', mode: 'sandbox' });
    check('create_office', office?.name === 'Smoke office');
    for (let i = 0; i < 50 && owner.closed === null; i++) await sleep(100);
    owner = await connect(wsUrl(token));
  }
  must('owner gets a snapshot', owner.first.type === 'snapshot', owner.first.type);
  const snap = owner.first.snapshot;
  must('snapshot has the owner and a floor', snap.you.role === 'owner' && snap.floors.length > 0, `floors ${snap.floors.length}`);

  // The default login, through `claude auth status --json`.
  const accounts = await owner.request('refresh_accounts');
  const def = accounts.find((a) => a.configDir === null);
  check('default login is logged in (auth status)', def?.loggedIn && def.email === 'fake-claude-default@example.com' && def.plan === 'max', JSON.stringify(def && { loggedIn: def.loggedIn, email: def.email, plan: def.plan }));

  // Hire an agent and talk to it: TUI session in a PTY, hooks drive its status.
  const agent = await owner.request('hire_agent', { name: 'Smokey', role: 'QA', floorId: snap.floors[0].id, permissionMode: 'manual' });
  must('hire_agent', agent?.id && agent.status === 'idle', agent?.status);

  await owner.request('send_message', { agentId: agent.id, text: 'Hello from the smoke test' });
  await owner.waitFor('agent working', agentEvent(agent.id, (a) => a.status === 'working'));
  check('UserPromptSubmit hook: agent is working', true);
  await owner.waitFor('agent idle after the turn', agentEvent(agent.id, (a) => a.status === 'idle' && a.live));
  check('Stop hook: agent back to idle', true);
  let transcript = await owner.request('get_transcript', { agentId: agent.id });
  check('trust dialog answered by the adapter', transcript.some((t) => t.kind === 'system' && /Trusted the workspace folder/.test(t.text)));
  check('transcript has the prompt', transcript.some((t) => t.kind === 'user' && t.text === 'Hello from the smoke test'));
  check('transcript has the reply (Stop last_assistant_message)', transcript.some((t) => t.kind === 'text' && /You said: "Hello from the smoke test"/.test(t.text)));
  check('transcript has the turn result', transcript.some((t) => t.kind === 'result' && t.text === 'Turn finished.'));

  // A tool that needs permission: an HQ MCP tool, approved from the agent's terminal.
  await owner.request('send_message', { agentId: agent.id, text: 'Who is on the team? fake:tool=mcp__agent-hq__list_team' });
  await owner.waitFor('permission prompt', agentEvent(agent.id, (a) => a.status === 'awaiting_approval'));
  check('Notification hook: agent awaits approval', true);
  const term = await owner.request('agent_terminal_open', { agentId: agent.id, cols: 120, rows: 34 });
  check('agent terminal opens with the TUI', term.interactive && term.canType && /Do you want to proceed/.test(term.history));
  await owner.request('agent_terminal_input', { agentId: agent.id, data: '\r' });
  await owner.waitFor('agent idle after the tool turn', agentEvent(agent.id, (a) => a.status === 'idle'));
  await owner.request('agent_terminal_close', { agentId: agent.id });
  transcript = await owner.request('get_transcript', { agentId: agent.id });
  check('PreToolUse hook: tool use in the transcript', transcript.some((t) => t.kind === 'tool_use' && t.text === 'Using agent-hq / list_team'));
  check('HQ MCP tool answered through the host', transcript.some((t) => t.kind === 'text' && /I used mcp__agent-hq__list_team: .*Smokey/.test(t.text)));

  // Esc interrupts a turn (no Stop hook; the adapter reads the screen).
  await owner.request('send_message', { agentId: agent.id, text: 'Take your time fake:slow=15000' });
  await owner.waitFor('agent working (slow turn)', agentEvent(agent.id, (a) => a.status === 'working'));
  await owner.request('interrupt_agent', { agentId: agent.id });
  await owner.waitFor('agent idle after the interrupt', agentEvent(agent.id, (a) => a.status === 'idle'));
  transcript = await owner.request('get_transcript', { agentId: agent.id });
  check('interrupt (Esc) ends the turn', transcript.at(-1)?.kind === 'result' && transcript.at(-1).text === 'Interrupted.', transcript.at(-1)?.text);

  // A second Claude account: `claude auth login` in a PTY, typed into from the game, then removed (logout).
  const acct = await owner.request('add_account', { label: 'Smoke account' });
  let loginScreen = '';
  const loginOutput = (pattern) => owner.waitFor(`login output ${pattern}`, (e) => {
    if (e.type !== 'account_login_output' || e.accountId !== acct.id) return false;
    loginScreen += e.data;
    return pattern.test(loginScreen.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, ''));
  });
  await loginOutput(/Select login method/);
  await owner.request('account_login_input', { accountId: acct.id, data: '\r' });
  await loginOutput(/Paste code here/);
  await owner.request('account_login_input', { accountId: acct.id, data: 'smoke@example.com\r' });
  const loggedIn = await owner.waitFor('account logged in', (e) => e.type === 'account' && e.account.id === acct.id && e.account.loggedIn);
  check('auth login: account logged in from the game', loggedIn.account.email === 'smoke@example.com' && loggedIn.account.plan === 'max', loggedIn.account.email);
  const removal = await owner.request('remove_account', { id: acct.id });
  check('auth logout: account removed and logged out', removal.loggedOut && !removal.warning, removal.warning ?? '');
  check('account config dir deleted', !existsSync(path.join(dirs.data, acct.configDir)));

  await channels(owner, snap.floors[0].id);
  await workflows(owner, snap.floors[0].id, { port, token, wsUrl });

  owner.ws.close();

  // What the fake saw from the core.
  const ev = fakeEvents();
  const tui = ev.find((e) => e.action === 'session_start' && e.mode === 'tui');
  check('session flags: permission mode, system prompt, MCP config, add-dir', tui && tui.permissionMode === 'manual' && tui.appendSystemPrompt > 0 && tui.mcpServers.includes('agent-hq') && tui.addDirs.length > 0);
  check('session settings: hooks and statusline', tui && ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Notification', 'Stop'].every((h) => tui.hookEvents.includes(h)) && tui.statusLine);
  const hookRuns = ev.filter((e) => e.action === 'hook');
  check('hooks ran and exited 0', ['SessionStart', 'UserPromptSubmit', 'Stop'].every((h) => hookRuns.some((r) => r.event === h)) && hookRuns.every((r) => r.codes.every((c) => c === 0)), `${hookRuns.length} hook runs`);
  check('statusline ran', ev.some((e) => e.action === 'statusline' && e.code === 0));
  const mcp = ev.find((e) => e.action === 'mcp' && e.server === 'agent-hq');
  check('HQ MCP server starts and lists its tools', mcp?.ok && mcp.tools.includes('list_tasks'), mcp?.error ?? mcp?.tools?.join(','));
  check('auth logout ran on the account dir only', ev.filter((e) => e.action === 'auth_logout').every((e) => e.configDir.includes('claude-accounts')) && ev.some((e) => e.action === 'auth_logout'));

  await headless();
}

/** Follows a client's channel messages (a message is updated in place as its prompts move along). */
function watchChannel(client) {
  const messages = new Map(client.first.snapshot.channelMessages.map((m) => [m.id, m]));
  client.ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.type === 'event' && msg.event.type === 'channel_message') messages.set(msg.event.message.id, msg.event.message);
  });
  return {
    messages,
    async until(what, pred, ms = 20_000) {
      for (const deadline = Date.now() + ms; ; await sleep(50)) {
        const hit = [...messages.values()].find(pred);
        if (hit) return hit;
        if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
      }
    },
  };
}

/** The floor's channel: posting, @mentions, the line of a busy agent, and agents handing tasks to each other. */
async function channels(owner, floorId) {
  const channel = owner.first.snapshot.channels.find((c) => c.floorId === floorId);
  check('the floor has a #launch channel', channel?.name === 'launch');
  const feed = watchChannel(owner);
  const post = (text) => owner.request('post_channel_message', { channelId: channel.id, text });
  const replyTo = (message, agent) => feed.until(`${agent.name}'s reply`, (m) => m.inReplyTo === message.id && m.author.kind === 'agent' && m.author.id === agent.id);
  const encode = (input) => `fake:input=${encodeURIComponent(JSON.stringify(input))}`;

  const hello = await post('Morning everyone');
  check('post: a message with no mention and no coordinator is plain chat', hello.author.kind === 'user' && hello.body === 'Morning everyone' && hello.deliveries.length === 0);
  const nobody = await post('@Nobody are you there?');
  const note = await feed.until('the unknown-mention note', (m) => m.author.kind === 'system' && m.inReplyTo === nobody.id);
  check('@mention of nobody posts a note and prompts no one', /No agent called @Nobody/.test(note.body) && nobody.deliveries.length === 0, note.body);

  const floor = (name, extra = {}) => owner.request('hire_agent', { name, role: 'Engineer', floorId, permissionMode: 'bypassPermissions', ...extra });
  const [ada, linus] = [await floor('Ada'), await floor('Linus')];

  // A free agent answers a mention in the channel.
  const first = await post('@Ada are you there?');
  check('@mention routes the message to that agent', first.deliveries.length === 1 && first.deliveries[0].agentId === ada.id);
  const answer = await replyTo(first, ada);
  check('@mention to a free agent: the fake Claude CLI replies in the channel', /You said: "Boss in #launch: @Ada are you there\?"/.test(answer.body), answer.body);
  check('the prompt is marked done once the reply is posted', feed.messages.get(first.id).deliveries[0].status === 'done');

  // A busy agent keeps the prompt in its line and answers it when it is free.
  const long = await post('@Linus long job fake:slow=2500');
  await feed.until('Linus starts the long job', (m) => m.id === long.id && m.deliveries[0].status === 'working');
  const second = await post('@Linus second job');
  await sleep(400);
  check('@mention to a busy agent: queued, not answered while the agent works', feed.messages.get(second.id).deliveries[0].status === 'queued' && ![...feed.messages.values()].some((m) => m.inReplyTo === second.id || m.inReplyTo === long.id));
  const longReply = await replyTo(long, linus);
  const secondReply = await replyTo(second, linus);
  check('the queued prompt is answered after the running one, in order', secondReply.createdAt >= longReply.createdAt && /second job/.test(secondReply.body), secondReply.body);
  check('the queued prompt is done after its reply', feed.messages.get(second.id).deliveries[0].status === 'done');

  // Without a mention the floor's coordinator takes the message.
  const grace = await floor('Grace', { isManager: true });
  const plan = await post('Plan the week');
  check('no mention: the floor\'s coordinator is prompted', plan.deliveries.length === 1 && plan.deliveries[0].agentId === grace.id);
  await replyTo(plan, grace);

  // An agent hands a task to another through the HQ MCP tools.
  const task = 'Write the release notes';
  const pass = await post(`@Ada pass this on ${encode({ to: 'Linus', task })} fake:tool=mcp__agent-hq__hand_off_task`);
  const handoff = await feed.until('the hand-off in the channel', (m) => m.notice?.kind === 'handoff');
  check('hand-off via MCP appears in the channel from the giver to the receiver', handoff.notice.fromAgentId === ada.id && handoff.notice.toAgentId === linus.id && handoff.body === task && handoff.author.id === ada.id, JSON.stringify(handoff.notice));
  check('the hand-off enqueues a prompt for the receiver', handoff.deliveries.length === 1 && handoff.deliveries[0].agentId === linus.id);
  const received = await replyTo(handoff, linus);
  check('hand-off reaches the receiver, who answers in the channel', /Ada handed you a task in #launch: Write the release notes/.test(received.body), received.body);
  const passReply = await replyTo(pass, ada);
  check('the giver\'s own reply reports the tool result', /I used mcp__agent-hq__hand_off_task: Handed off\./.test(passReply.body), passReply.body);

  // Agents post on their own, too.
  const say = await post(`@Ada say it ${encode({ text: 'Status: all green' })} fake:tool=mcp__agent-hq__post_to_channel`);
  const status = await feed.until('the agent post', (m) => m.author.kind === 'agent' && m.author.id === ada.id && m.body === 'Status: all green');
  check('an agent posts to the channel through MCP without prompting anyone', status.deliveries.length === 0 && status.inReplyTo === null);
  await replyTo(say, ada);

  check('plain chat got no reply', ![...feed.messages.values()].some((m) => m.inReplyTo === hello.id));
  const fresh = await connect(`ws://127.0.0.1:${new URL(owner.ws.url).port}/ws?token=${new URL(owner.ws.url).searchParams.get('token')}`);
  check('a new connection gets the channel history in its snapshot', fresh.first.snapshot.channelMessages.some((m) => m.id === first.id) && fresh.first.snapshot.channelMessages.some((m) => m.id === answer.id));
  fresh.ws.close();
}

/** Follows a client's tasks, workflow runs and channel messages as events update them. */
function watchWorld(client) {
  const snap = client.first.snapshot;
  const world = {
    tasks: new Map(snap.tasks.map((t) => [t.id, t])),
    runs: new Map(snap.workflowRuns.map((r) => [r.id, r])),
    messages: new Map(snap.channelMessages.map((m) => [m.id, m])),
    async until(what, pred, ms = 30_000) {
      for (const deadline = Date.now() + ms; ; await sleep(50)) {
        if (pred()) return;
        if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
      }
    },
  };
  client.ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.type !== 'event') return;
    const e = msg.event;
    if (e.type === 'task') world.tasks.set(e.task.id, e.task);
    else if (e.type === 'workflow_run') world.runs.set(e.run.id, e.run);
    else if (e.type === 'channel_message') world.messages.set(e.message.id, e.message);
  });
  return world;
}

/** The error a request fails with, or null when it succeeds. */
const failure = (promise) => promise.then(() => null, (err) => err.message);

/** Workflows: runs that follow their tasks, approvals, schedules on an injected clock, and a host restart. */
async function workflows(owner, floorId, { port, token, wsUrl }) {
  const world = watchWorld(owner);
  const you = owner.first.snapshot.you;
  const repo = path.join(base, 'repo');
  mkdirSync(repo);
  const git = (...args) => spawnSync('git', ['-C', repo, '-c', 'user.name=Smoke', '-c', 'user.email=smoke@example.com', ...args], { encoding: 'utf8' });
  must('git repo for the workflow tasks', git('init', '-q').status === 0 && git('commit', '--allow-empty', '-q', '-m', 'init').status === 0 && git('remote', 'add', 'origin', 'https://github.com/smoke/shop.git').status === 0);
  const project = await owner.request('create_project', { name: 'Shop', repoPath: repo, floorId });
  const hire = (name) => owner.request('hire_agent', { name, role: 'Engineer', floorId, permissionMode: 'bypassPermissions' });
  const [wren, quill] = [await hire('Wren'), await hire('Quill')];

  const build = { kind: 'agent', agentId: wren.id, title: 'Build the cart API', prompt: 'Add the cart endpoints' };
  const approve = { kind: 'approval', title: 'Push the branch' };
  const notes = { kind: 'agent', agentId: quill.id, title: 'Write the release notes', prompt: '' };
  const input = { name: 'Ship a feature', projectId: project.id, trigger: { kind: 'manual' }, steps: [build, approve, notes] };

  check('create_workflow: rejects a workflow without steps', /1 to 20 steps/.test(await failure(owner.request('create_workflow', { floorId, workflow: { ...input, steps: [] } })) ?? ''));
  check('create_workflow: rejects a time that is not HH:MM', /09:00/.test(await failure(owner.request('create_workflow', { floorId, workflow: { ...input, trigger: { kind: 'daily', time: '9am' } } })) ?? ''));
  check('create_workflow: rejects an approval step without a title', /title is required/.test(await failure(owner.request('create_workflow', { floorId, workflow: { ...input, steps: [{ kind: 'approval', title: ' ' }] } })) ?? ''));
  const flow = await owner.request('create_workflow', { floorId, workflow: input });
  check('create_workflow: saved with its steps in order, for the player who made it', flow.ownerId === you.id && flow.steps.map((x) => x.title).join('|') === 'Build the cart API|Push the branch|Write the release notes');
  const renamed = await owner.request('update_workflow', { id: flow.id, workflow: { ...input, name: 'Ship it' } });
  check('update_workflow: renames it', renamed.name === 'Ship it' && renamed.steps.length === 3);

  const messages = (pred) => [...world.messages.values()].filter(pred);
  const notice = (run, event) => messages((m) => m.notice?.kind === 'workflow' && m.notice.runId === run.id && m.notice.event === event);
  const task = (run, k) => world.tasks.get(world.runs.get(run.id).steps[k].taskId);
  const state = (run, k) => world.runs.get(run.id).steps[k].state;
  const waitsAtApproval = (run) => world.until('the run waits at its approval step', () => state(run, 0) === 'done' && state(run, 1) === 'waiting');

  // A manual run of agent, approval, agent: tasks in order, a pause at the approval, Approve carries on.
  const first = await owner.request('run_workflow', { id: flow.id });
  check('run_workflow: the run starts for the player who asked', first.status === 'running' && first.by === 'manual' && first.userId === you.id);
  check('run_workflow: a second run is refused while one is running', /still running/.test(await failure(owner.request('run_workflow', { id: flow.id })) ?? ''));
  await waitsAtApproval(first);
  const built = task(first, 0);
  check('step 1 is a board task for its agent with the step\'s title and details', built.title === 'Build the cart API' && built.description === 'Add the cart endpoints' && built.assigneeId === wren.id && built.projectId === project.id && built.createdBy === you.id);
  check('step 1 ran like any board task: worktree branch, and in review when the agent finished', !!built.branch && built.status === 'review', `${built.branch} ${built.status}`);
  check('the run pauses at the approval: step 3 has no task yet', world.runs.get(first.id).steps[2].taskId === null && ![...world.tasks.values()].some((t) => t.title === 'Write the release notes'));
  check('the channel says the run started and waits for approval, naming the step', notice(first, 'started').length === 1 && notice(first, 'approval').some((m) => m.notice.step === 1 && /Push the branch/.test(m.body)));
  check('no hand-off is posted before the next agent step starts', messages((m) => m.notice?.kind === 'handoff' && m.body === 'Write the release notes').length === 0);
  check('answering a step that is not waiting is refused', /already answered/.test(await failure(owner.request('resolve_workflow_approval', { runId: first.id, step: 0, decision: 'approve' })) ?? ''));

  // Nothing approves on a person's behalf: another player cannot.
  const invite = await owner.request('create_invite', { name: 'Mia' });
  const mia = await connect(wsUrl(invite.token));
  const denied = await failure(mia.request('resolve_workflow_approval', { runId: first.id, step: 1, decision: 'approve' }));
  check('another player cannot approve the run\'s approval step', /Only .* can answer/.test(denied ?? ''), denied ?? 'allowed');
  mia.ws.close();
  await sleep(300);
  check('the approval is still waiting after the attempts', state(first, 1) === 'waiting');

  await owner.request('resolve_workflow_approval', { runId: first.id, step: 1, decision: 'approve' });
  await world.until('the run finishes', () => world.runs.get(first.id).status === 'finished');
  const written = task(first, 2);
  check('after Approve step 3 becomes a task for the next agent, ending the run in review', written.title === 'Write the release notes' && written.assigneeId === quill.id && written.status === 'review');
  const hop = messages((m) => m.notice?.kind === 'handoff' && m.body === 'Write the release notes')[0];
  check('the hand-off between the agent steps is posted from Wren to Quill, without prompting anyone', hop?.notice.fromAgentId === wren.id && hop.notice.toAgentId === quill.id && hop.author.id === wren.id && hop.deliveries.length === 0, JSON.stringify(hop?.notice));
  check('the channel says the run finished', notice(first, 'finished').some((m) => /3 of 3 steps/.test(m.body)));
  check('the run keeps its steps in order: tasks were created one after the other', built.createdAt <= written.createdAt && built.updatedAt <= written.createdAt);

  // Reject stops the run before the next task starts.
  const second = await owner.request('run_workflow', { id: flow.id });
  await waitsAtApproval(second);
  await owner.request('resolve_workflow_approval', { runId: second.id, step: 1, decision: 'reject' });
  const stopped = world.runs.get(second.id);
  check('Reject stops the run, saying who rejected it', stopped.status === 'stopped' && /rejected step 2/.test(stopped.stopReason ?? ''), stopped.stopReason);
  check('a rejected run starts no further task', stopped.steps[2].state === 'queued' && stopped.steps[2].taskId === null);
  check('the channel says the run stopped', notice(second, 'stopped').some((m) => /stopped after 1 of 3 steps/.test(m.body)));
  check('a stopped run cannot be approved afterwards', /already answered/.test(await failure(owner.request('resolve_workflow_approval', { runId: second.id, step: 1, decision: 'approve' })) ?? ''));

  // Schedules fire on the injected clock: daily and weekly, once per time, and not while the last run is still running.
  const day = (offset, h, m, sec) => {
    const d = new Date(2031, 0, 1);
    d.setDate(d.getDate() + ((7 - d.getDay()) % 7) + offset); // offset 0 is a Sunday
    d.setHours(h, m, sec, 0);
    return d.getTime();
  };
  const setClock = (ms) => writeFileSync(clockFile, String(ms));
  setClock(day(0, 8, 59, 30));
  const scheduled = (name, trigger) => owner.request('create_workflow', { floorId, workflow: { name, projectId: project.id, trigger, steps: [{ kind: 'approval', title: `${name}: go ahead` }] } });
  const [daily, mondays, tuesdays] = [
    await scheduled('Daily check', { kind: 'daily', time: '09:00' }),
    await scheduled('Monday plan', { kind: 'weekly', weekday: 1, time: '09:00' }),
    await scheduled('Tuesday review', { kind: 'weekly', weekday: 2, time: '09:00' }),
  ];
  const runOf = (workflow) => [...world.runs.values()].find((r) => r.workflowId === workflow.id);
  await sleep(1_500);
  check('nothing fires before its time', !runOf(daily) && !runOf(mondays) && !runOf(tuesdays));
  setClock(day(0, 9, 0, 1));
  await world.until('the daily workflow fires on Sunday 09:00', () => runOf(daily));
  const dailyRun = runOf(daily);
  check('a daily schedule fires at its time, as a scheduled run for the workflow\'s player', dailyRun.by === 'schedule' && dailyRun.userId === you.id && dailyRun.steps[0].state === 'waiting');
  check('the channel says it started on schedule', notice(dailyRun, 'started').some((m) => /on schedule/.test(m.body)));
  check('a weekly schedule does not fire on another weekday', !runOf(mondays) && !runOf(tuesdays));
  setClock(day(1, 9, 0, 1));
  await world.until('the Monday workflow fires', () => runOf(mondays));
  check('a weekly schedule fires on its weekday', runOf(mondays).by === 'schedule');
  await world.until('the daily workflow is skipped while its run is waiting', () => messages((m) => /"Daily check" did not start on schedule: .*still running/.test(m.body)).length === 1);
  check('a schedule that comes due during a run does not start a second one', runOf(daily).id === dailyRun.id && !runOf(tuesdays));
  setClock(day(2, 9, 0, 1));
  await world.until('the Tuesday workflow fires', () => runOf(tuesdays));
  const tuesdayRun = runOf(tuesdays);
  await sleep(6_500);
  check('a schedule fires once per time, not on every check', runOf(tuesdays).id === tuesdayRun.id && messages((m) => m.notice?.kind === 'workflow' && m.notice.event === 'started' && m.notice.runId === tuesdayRun.id).length === 1 && messages((m) => /"Tuesday review" did not start/.test(m.body)).length === 0);

  // A run waiting for an approval survives a host restart, and Approve carries it on.
  const third = await owner.request('run_workflow', { id: flow.id });
  await waitsAtApproval(third);
  owner.ws.close();
  check('the core stops for the restart', await stopCore());
  must('the core starts again on the same data', await startCore(port));
  const back = await connect(wsUrl(token));
  const kept = back.first.snapshot.workflowRuns.find((r) => r.id === third.id);
  check('a run waiting at its approval survives a host restart', kept?.status === 'running' && kept.steps[1].state === 'waiting' && kept.steps[0].state === 'done');
  check('the workflows are still there after the restart', back.first.snapshot.workflows.some((w) => w.id === flow.id) && back.first.snapshot.workflows.some((w) => w.id === daily.id));
  const after = watchWorld(back);
  await back.request('resolve_workflow_approval', { runId: third.id, step: 1, decision: 'approve' });
  await after.until('the restarted run finishes', () => after.runs.get(third.id)?.status === 'finished');
  check('the run carries on after the restart: step 3 is done', after.tasks.get(after.runs.get(third.id).steps[2].taskId)?.assigneeId === quill.id);
  back.ws.close();
}

/** The headless (stream-json) fallback, driven through the core's adapter in-process, plus --resume. */
async function headless() {
  const { ClaudeCodeAdapter } = await import(pathToFileURL(path.join(ROOT, 'packages/core/src/adapters/claude-code.ts')).href);
  const adapter = new ClaudeCodeAdapter();
  const health = await adapter.check();
  check('headless: adapter health check', health.ok, health.version ?? health.error);

  const run = (opts) => {
    const events = [];
    const waiters = [];
    const session = adapter.start({
      cwd: dirs.headless, model: 'claude-sonnet-4-5', permissionMode: 'manual', systemPrompt: 'You are a smoke test.',
      resumeSessionId: null, configDir: null, addDirs: [], mcpServers: {}, agentName: null, initialPrompt: null, hooks: null, ...opts,
    }, (e) => {
      events.push(e);
      for (const w of [...waiters]) if (w.pred(e)) { waiters.splice(waiters.indexOf(w), 1); clearTimeout(w.timer); w.res(e); }
    });
    const waitFor = (what, pred, ms = 15_000) => {
      const found = events.find(pred);
      if (found) return Promise.resolve(found);
      return new Promise((res, rej) => waiters.push({ pred, res, timer: setTimeout(() => rej(new Error(`headless: timed out waiting for ${what}`)), ms) }));
    };
    return { session, events, waitFor };
  };

  const a = run({ initialPrompt: 'Hello headless fake:tool=Bash' });
  check('headless: not interactive', a.session.interactive === false);
  const { sessionId } = await a.waitFor('init', (e) => e.type === 'session');
  const perm = await a.waitFor('permission request', (e) => e.type === 'permission_request');
  check('headless: can_use_tool permission request', perm.toolName === 'Bash' && perm.canAlwaysAllow);
  a.session.respondPermission(perm.requestId, { allow: true });
  const end = await a.waitFor('turn end', (e) => e.type === 'turn_end');
  check('headless: turn ends ok with usage', end.ok && end.usage.costUsd > 0 && end.usage.inputTokens > 0);
  check('headless: tool result and reply', a.events.some((e) => e.type === 'transcript' && e.kind === 'tool_result' && /hello from fake claude/.test(e.text))
    && a.events.some((e) => e.type === 'transcript' && e.kind === 'text' && /I used Bash/.test(e.text)));
  check('headless: rate limits reported', a.events.some((e) => e.type === 'rate_limits' && e.rateLimits.fiveHour));
  await a.session.close();
  check('headless: session exits cleanly on close', a.events.some((e) => e.type === 'exit' && e.code === 0));

  const b = run({ resumeSessionId: sessionId });
  b.session.send('Do you remember me?');
  const resumed = await b.waitFor('resumed init', (e) => e.type === 'session');
  await b.waitFor('resumed turn end', (e) => e.type === 'turn_end');
  check('headless: --resume continues the same session', resumed.sessionId === sessionId);
  await b.session.close();
}

// ------------------------------------------------------------------ run

const deadline = setTimeout(() => {
  console.error(`smoke: timed out after ${TIMEOUT_MS} ms`);
  shutdown().finally(() => process.exit(1));
}, TIMEOUT_MS);

let failed = false;
try {
  await main();
} catch (err) {
  failed = true;
  console.error(`\nsmoke: ${err.stack ?? err.message}`);
} finally {
  await shutdown();
  clearTimeout(deadline);
}
failed ||= results.some((r) => !r.pass);
console.log(`\n${results.filter((r) => r.pass).length}/${results.length} checks passed`);
if (failed) {
  console.log(`\n--- core log (tail) ---\n${coreLog.split('\n').slice(-40).join('\n')}`);
  console.log(`--- fake claude log (tail) ---\n${fakeEvents().slice(-30).map((e) => JSON.stringify(e)).join('\n')}`);
  console.log(`\nsmoke: kept ${base}`);
} else if (!process.env.SMOKE_DIR && process.env.SMOKE_KEEP !== '1') {
  rmSync(base, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
