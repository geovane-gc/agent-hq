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
const FAKE_CODEX = path.join(ROOT, 'scripts', 'fake-codex.mjs');
const FAKE_OPENAI = path.join(ROOT, 'scripts', 'fake-openai.mjs');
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
const codexLog = path.join(base, 'fake-codex.log');
const openaiLog = path.join(base, 'fake-openai.log');
// The core's clock for workflow schedules: the test sets the time by writing a number of ms here.
const clockFile = path.join(base, 'clock');
const coreLogFile = path.join(base, 'core.log');

// Everything below (the core, its agents, the fake CLI) sees only the temp dirs.
for (const k of Object.keys(process.env)) if (k.startsWith('AGENT_HQ_') || k.startsWith('FAKE_CLAUDE_') || k.startsWith('FAKE_CODEX_') || k.startsWith('FAKE_OPENAI_')) delete process.env[k];
Object.assign(process.env, {
  AGENT_HQ_CLAUDE_PATH: FAKE,
  AGENT_HQ_CODEX_PATH: FAKE_CODEX,
  FAKE_CODEX_LOG: codexLog,
  FAKE_CODEX_HOME: path.join(base, 'codex-home'),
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
let openai = null;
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

/** The lines a fake provider logged (see FAKE_CODEX_LOG, FAKE_OPENAI_LOG), oldest first. */
function logLines(file) {
  return existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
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
  openai?.kill();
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
  const { DECOR_CATALOG, DESK_MODELS, CHAIR_MODELS, DESK_ITEMS } = await import(pathToFileURL(path.join(ROOT, 'packages/protocol/src/catalog.ts')).href);
  const { ART, DESK_ART, CHAIR_ART, MONITOR_ART, TRINKET_ART } = await import(pathToFileURL(path.join(ROOT, 'apps/web/src/pixel/look.ts')).href);
  const atlas = await (await fetch(`http://127.0.0.1:${port}/pixel/atlas.json`)).json();
  const TILE_M = 0.8;
  const noArt = DECOR_CATALOG.filter((i) => !atlas.furniture[ART[i.id]]).map((i) => i.id);
  check('pixel view: every catalog item has sprites', noArt.length === 0, noArt.join(', '));
  const misfit = DECOR_CATALOG.filter((i) => {
    const rot = atlas.furniture[ART[i.id]]?.rot ?? [];
    return rot.length !== 4 || Math.abs(rot[0][6] - i.footprint[0] / TILE_M) > 0.01 || Math.abs(rot[0][7] - i.footprint[1] / TILE_M) > 0.01;
  }).map((i) => i.id);
  check('pixel view: sprites cover the catalog footprints in four turns', misfit.length === 0, misfit.join(', '));
  const deskArt = [...DESK_MODELS.map((d) => DESK_ART[d.id]), ...CHAIR_MODELS.map((c) => CHAIR_ART[c.id]), ...[1, 2, 3].map((n) => MONITOR_ART[n]), ...DESK_ITEMS.map((i) => TRINKET_ART[i.id])];
  const noDeskArt = deskArt.filter((k) => !atlas.furniture[k]);
  check('pixel view: every desk style has a sprite, each its own', noDeskArt.length === 0 && deskArt.every((k) => k) && new Set(deskArt).size === deskArt.length, noDeskArt.join(', '));

  await orchestrationView();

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
  await providers(owner, snap.floors[0].buildingId, { wsUrl, token });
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

/**
 * Providers: Codex and an OpenAI-compatible endpoint next to Claude Code (hiring on each, a channel reply, a workflow step,
 * what each may do), switching an agent's provider, the floor's backup model, and an agent drafted from one prompt.
 */
async function providers(owner, buildingId, { wsUrl, token }) {
  const encode = (value) => encodeURIComponent(typeof value === 'string' ? value : JSON.stringify(value));
  const setClock = (ms) => writeFileSync(clockFile, String(ms));
  const you = owner.first.snapshot.you;
  await owner.request('update_settings', { patch: { maxAgents: 40 } });
  const world = watchWorld(owner);
  const floor = await owner.request('create_floor', { buildingId, name: 'Providers' });
  await owner.request('update_floor', { id: floor.id, patch: { desks: 24 } });
  await world.until('the new floor has a channel', () => [...world.channels.values()].some((c) => c.floorId === floor.id));
  const channel = [...world.channels.values()].find((c) => c.floorId === floor.id);

  const find = async (what, pred) => {
    let hit;
    await world.until(what, () => (hit = [...world.messages.values()].find(pred)));
    return hit;
  };
  const post = (text) => owner.request('post_channel_message', { channelId: channel.id, text });
  const answerTo = (message, agent) => find(`${agent.name}'s reply`, (m) => m.inReplyTo === message.id && m.author.kind === 'agent' && m.author.id === agent.id);
  const failedReplyTo = (message) => find('the failure note', (m) => m.inReplyTo === message.id && m.author.kind === 'system');
  const ask = async (agent, text) => answerTo(await post(`@${agent.name} ${text}`), agent);
  const backupNotices = () => [...world.messages.values()].filter((m) => m.notice?.kind === 'backup');
  const hire = (name, extra = {}) => owner.request('hire_agent', { name, role: 'Engineer', floorId: floor.id, ...extra });
  const claudeSays = /Hi! I'm a fake Claude Code/;

  // Which providers can run, and what the endpoint's key does not leak into.
  const before = await connect(wsUrl(token));
  const status = (snapshot, kind) => snapshot.providers.find((p) => p.kind === kind);
  check('providers: Claude Code and Codex (the fake) are ready on the host', status(before.first.snapshot, 'claude-code')?.ready && status(before.first.snapshot, 'codex')?.ready && /fake/.test(status(before.first.snapshot, 'codex').version ?? ''), JSON.stringify(before.first.snapshot.providers));
  check('providers: the OpenAI-compatible one waits for an endpoint', status(before.first.snapshot, 'openai-compatible')?.ready === false);
  before.ws.close();
  check('hire_agent: an OpenAI-compatible agent is refused until the endpoint is set up', /not ready/.test(await failure(hire('Early', { adapter: 'openai-compatible' })) ?? ''));
  check('hire_agent: an unknown provider is refused', /Unknown provider/.test(await failure(hire('Odd', { adapter: 'gemini' })) ?? ''));

  openai = spawn(process.execPath, [FAKE_OPENAI], { env: { ...process.env, FAKE_OPENAI_KEY: 'sk-smoke-key', FAKE_OPENAI_LOG: openaiLog }, stdio: ['ignore', 'pipe', 'inherit'] });
  const openaiPort = await new Promise((resolve) => openai.stdout.on('data', (d) => resolve(String(d).match(/listening (\d+)/)?.[1])));
  const endpoint = `http://127.0.0.1:${openaiPort}/v1`;
  check('set_endpoint: a URL with a key inside is refused', /key field/.test(await failure(owner.request('set_endpoint', { baseUrl: `http://user:secret@127.0.0.1:${openaiPort}/v1`, model: 'fake-model' })) ?? ''));
  check('set_endpoint: something that is not http(s) is refused', /http/.test(await failure(owner.request('set_endpoint', { baseUrl: 'ftp://example.com', model: 'fake-model' })) ?? ''));
  const saved = await owner.request('set_endpoint', { baseUrl: `${endpoint}/`, model: 'fake-model', apiKey: 'sk-smoke-key' });
  check('set_endpoint: saved (the trailing slash goes), with a key on the host', saved.baseUrl === endpoint && saved.model === 'fake-model' && saved.hasKey === true, JSON.stringify(saved));
  const after = await connect(wsUrl(token));
  check('the endpoint\'s key never reaches a client', !JSON.stringify(after.first.snapshot).includes('sk-smoke-key') && after.first.snapshot.settings.endpoint?.hasKey === true && status(after.first.snapshot, 'openai-compatible')?.ready === true);
  after.ws.close();

  // Only the boss sets up providers and the backup.
  const invite = await owner.request('create_invite', { name: 'Noor' });
  const noor = await connect(wsUrl(invite.token));
  check('set_endpoint: only the owner', /Only the office owner/.test(await failure(noor.request('set_endpoint', { baseUrl: endpoint, model: 'x' })) ?? ''));
  check('update_floor: only the owner turns the backup model on', /Only the office owner/.test(await failure(noor.request('update_floor', { id: floor.id, patch: { backup: 'claude-code' } })) ?? ''));
  noor.ws.close();

  // Hiring on each provider: a reply in the channel from each.
  const [claire, cody, olly] = [await hire('Claire'), await hire('Cody', { adapter: 'codex' }), await hire('Olly', { adapter: 'openai-compatible', permissionMode: 'bypassPermissions' })];
  check('hire_agent: the agent has the provider it was hired on', claire.adapter === 'claude-code' && cody.adapter === 'codex' && olly.adapter === 'openai-compatible' && cody.backupUntil === null);
  const fromClaire = await ask(claire, 'hello');
  check('channel: a Claude Code agent answers', claudeSays.test(fromClaire.body), fromClaire.body);
  const fromCody = await ask(cody, 'hello');
  check('channel: a Codex agent answers through codex exec', /Hi! I'm a fake Codex \(sandbox: read-only\)\. You said: "Boss in #launch: @Cody hello"/.test(fromCody.body), fromCody.body);
  const fromOlly = await ask(olly, 'hello');
  check('channel: an OpenAI-compatible agent answers through the endpoint', /Hi! I'm a fake model \(fake-model\)\. You said: "Boss in #launch: @Olly hello"/.test(fromOlly.body), fromOlly.body);
  const chat = logLines(openaiLog).find((l) => /hello/.test(l.prompt));
  check('the endpoint got its key, the model from settings, the persona as system prompt and no tools to call', chat?.key === 'ok' && chat.model === 'fake-model' && chat.system === true && chat.tools === false, JSON.stringify(chat));

  // What a provider that cannot ask for approval may do is fixed before it starts.
  const codexRuns = () => logLines(codexLog).filter((l) => l.action === 'exec');
  const write = await ask(cody, 'write the file fake:write=out.txt');
  check('codex on "ask me" permissions runs read-only: a write fails', /could not write out\.txt/.test(write.body) && codexRuns().at(-1).sandbox === 'read-only', write.body);
  check('codex resumes its thread on the next turn', codexRuns().at(-1).resumed === true && codexRuns().at(-1).threadId === codexRuns()[0].threadId);
  const editor = await hire('Edie', { adapter: 'codex', permissionMode: 'acceptEdits' });
  const wrote = await ask(editor, 'write the file fake:write=out.txt');
  check('codex on "accept edits" is sandboxed to its workspace and can write there', /I wrote out\.txt/.test(wrote.body) && codexRuns().at(-1).sandbox === 'workspace-write', wrote.body);
  const boss = await hire('Bosco', { adapter: 'codex', permissionMode: 'bypassPermissions' });
  await ask(boss, 'hello');
  check('codex with "bypass permissions" runs without a sandbox, because the boss chose that', codexRuns().at(-1).sandbox === 'danger-full-access');
  const planner = await hire('Plato', { adapter: 'codex', permissionMode: 'auto' });
  await ask(planner, 'hello');
  check('codex never gets more freedom than its permissions asked: "auto" is workspace-write at most', codexRuns().at(-1).sandbox === 'workspace-write');
  check('the OpenAI-compatible endpoint is only ever sent chat messages', logLines(openaiLog).every((l) => l.route !== '/chat/completions' || l.tools === false));

  // Workflow steps run on any provider.
  const repo = path.join(base, 'repo-providers');
  mkdirSync(repo);
  const git = (...args) => spawnSync('git', ['-C', repo, '-c', 'user.name=Smoke', '-c', 'user.email=smoke@example.com', ...args], { encoding: 'utf8' });
  must('git repo for the provider tasks', git('init', '-q').status === 0 && git('commit', '--allow-empty', '-q', '-m', 'init').status === 0 && git('remote', 'add', 'origin', 'https://github.com/smoke/providers.git').status === 0);
  const project = await owner.request('create_project', { name: 'Providers', repoPath: repo, floorId: floor.id });
  const steps = [cody, olly, claire].map((agent) => ({ kind: 'agent', agentId: agent.id, title: `${agent.name}'s step`, prompt: 'Say what you can see' }));
  const flow = await owner.request('create_workflow', { floorId: floor.id, workflow: { name: 'Every provider', projectId: project.id, trigger: { kind: 'manual' }, steps } });
  const run = await owner.request('run_workflow', { id: flow.id });
  await world.until('the workflow run finishes', () => world.runs.get(run.id)?.status === 'finished', 60_000);
  const stepTasks = world.runs.get(run.id).steps.map((s) => world.tasks.get(s.taskId));
  check('workflow: a Codex, an OpenAI-compatible and a Claude Code step are each done (their task is in review)', stepTasks.every((t) => t.status === 'review') && stepTasks.map((t) => t.assigneeId).join() === [cody, olly, claire].map((a) => a.id).join(), stepTasks.map((t) => t.status).join());
  check('workflow: the Codex step ran in its task\'s worktree and its conversation is its own provider\'s', codexRuns().at(-1).cwd.includes(`${path.sep}wt${path.sep}`) && stepTasks[0].sessionAdapter === 'codex' && stepTasks[1].sessionAdapter === 'openai-compatible' && stepTasks[2].sessionAdapter === 'claude-code');
  check('workflow: the step\'s prompt reached each provider', codexRuns().at(-1).prompt.includes('Say what you can see') && logLines(openaiLog).some((l) => l.prompt.includes('Say what you can see')));

  // Switching an agent's provider, in the Agents tab.
  const toOpenai = await owner.request('update_agent', { id: cody.id, patch: { adapter: 'openai-compatible' } });
  check('update_agent: the provider changes and its model starts over', toOpenai.adapter === 'openai-compatible' && toOpenai.model === null);
  const viaEndpoint = await ask(cody, 'hello again');
  check('switch: the next message is answered by the new provider', /fake model \(fake-model\)/.test(viaEndpoint.body), viaEndpoint.body);
  const toClaude = await owner.request('update_agent', { id: cody.id, patch: { adapter: 'claude-code' } });
  const viaClaude = await ask(cody, 'and now?');
  check('switch: and back to Claude Code', toClaude.adapter === 'claude-code' && claudeSays.test(viaClaude.body), viaClaude.body);
  check('update_agent: an unknown provider is refused', /Unknown provider/.test(await failure(owner.request('update_agent', { id: cody.id, patch: { adapter: 'gemini' } })) ?? ''));
  const busy = await post('@Edie slow job fake:slow=2500');
  await find('Edie starts the slow job', (m) => m.id === busy.id && m.deliveries[0].status === 'working');
  check('update_agent: not while the agent is working', /is working/.test(await failure(owner.request('update_agent', { id: editor.id, patch: { adapter: 'claude-code' } })) ?? ''));
  await answerTo(busy, editor);

  // The backup model: off by default, then on for the floor.
  check('the backup model is off by default', floor.backup === null && !backupNotices().length);
  const off = await post('@Olly this one fails fake:limit');
  const offNote = await failedReplyTo(off);
  check('backup off: a limit is a failed turn, with no switch', /could not answer: HTTP 429/.test(offNote.body) && !backupNotices().length && world.agents.get(olly.id).backupUntil === null && world.agents.get(olly.id).adapter === 'openai-compatible', offNote.body);
  check('update_floor: an unknown backup provider is refused', /Unknown provider/.test(await failure(owner.request('update_floor', { id: floor.id, patch: { backup: 'gemini' } })) ?? ''));
  await owner.request('update_floor', { id: floor.id, patch: { backup: 'claude-code' } });
  const t0 = Date.now();
  setClock(t0);
  const limited = await post('@Olly this one fails fake:limit');
  const notice = await find('the backup notice', (m) => m.notice?.kind === 'backup' && m.notice.agentId === olly.id);
  check('backup on: a limit posts the notice in the channel', notice.body === 'Olly hit the OpenAI-compatible limit. Switched to the backup model, Claude.' && notice.notice.from === 'openai-compatible' && notice.notice.to === 'claude-code' && notice.notice.reason === 'limit', notice.body);
  const rescued = await answerTo(limited, olly);
  check('backup on: the same prompt is answered by the backup provider', claudeSays.test(rescued.body) && /this one fails/.test(rescued.body) && world.messages.get(limited.id).deliveries[0].status === 'done', rescued.body);
  const olly1 = world.agents.get(olly.id);
  check('backup on: the agent keeps its own provider and will be retried later', olly1.adapter === 'openai-compatible' && olly1.backupUntil === t0 + 30 * 60_000, String(olly1.backupUntil));
  const openaiCalls = () => logLines(openaiLog).filter((l) => l.route === '/chat/completions').length;
  const callsBefore = openaiCalls();
  const still = await ask(olly, 'still on the backup?');
  check('on the backup: later messages go to the backup, with no new notice', claudeSays.test(still.body) && openaiCalls() === callsBefore && backupNotices().length === 1, still.body);
  setClock(t0 + 31 * 60_000);
  const retried = await ask(olly, 'back on your own?');
  check('later: the primary provider is tried again', /fake model \(fake-model\)/.test(retried.body) && openaiCalls() === callsBefore + 1, retried.body);

  // Another provider failing, and another backup.
  const rex = await hire('Rex', { adapter: 'codex', permissionMode: 'acceptEdits' });
  await ask(rex, 'warm up');
  await post('@Rex hit the wall fake:limit');
  await find('the Codex backup notice', (m) => m.notice?.kind === 'backup' && m.notice.agentId === rex.id);
  const rexNotice = [...world.messages.values()].find((m) => m.notice?.kind === 'backup' && m.notice.agentId === rex.id);
  const rexReply = await find('Rex on the backup', (m) => m.author.kind === 'agent' && m.author.id === rex.id && /hit the wall/.test(m.body));
  check('a Codex limit switches to the backup too, and the backup answers', rexNotice.body === 'Rex hit the Codex limit. Switched to the backup model, Claude.' && claudeSays.test(rexReply.body), rexNotice.body);
  openai.kill();
  await sleep(300);
  setClock(t0 + 62 * 60_000);
  await post('@Olly are you there?');
  const down = await find('the unreachable notice', (m) => m.notice?.kind === 'backup' && m.notice.agentId === olly.id && m.notice.reason === 'unreachable');
  const downReply = await find('Olly after the outage', (m) => m.author.kind === 'agent' && m.author.id === olly.id && /are you there/.test(m.body));
  check('an endpoint that cannot be reached switches to the backup, and says so', down.body === 'Olly could not reach OpenAI-compatible. Switched to the backup model, Claude.' && claudeSays.test(downReply.body), down.body);

  // Claude Code's own plan limit, with Codex as the backup.
  await owner.request('update_floor', { id: floor.id, patch: { backup: 'codex' } });
  await post('@Claire stop right there fake:claudelimit');
  const claireNotice = await find('the Claude backup notice', (m) => m.notice?.kind === 'backup' && m.notice.agentId === claire.id);
  const claireReply = await find('Claire on Codex', (m) => m.author.kind === 'agent' && m.author.id === claire.id && /stop right there/.test(m.body));
  check('a Claude Code plan limit switches to Codex, running read-only because Claire asks before acting', claireNotice.body === 'Claire hit the Claude limit. Switched to the backup model, Codex.' && /fake Codex \(sandbox: read-only\)/.test(claireReply.body), claireReply.body);
  await owner.request('update_floor', { id: floor.id, patch: { backup: null } });

  // An agent from one prompt: drafted, reviewed, hired.
  check('draft_agent: needs a description', /prompt is required/.test(await failure(owner.request('draft_agent', { prompt: '  ' })) ?? ''));
  const asked = await owner.request('draft_agent', { prompt: `A meticulous release manager who checks changelogs fake:reply=${encode({ name: 'Rhea', role: 'Release manager', instructions: 'You check every changelog entry against the merged work.', provider: 'codex' })}` });
  check('draft_agent: Claude drafts the name, role, instructions and provider', asked.by === 'claude' && asked.name === 'Rhea' && asked.role === 'Release manager' && /changelog entry/.test(asked.instructions) && asked.adapter === 'codex', JSON.stringify(asked));
  const plain = await owner.request('draft_agent', { prompt: 'a careful code reviewer for pull requests that wants a local model' });
  check('draft_agent: without an answer from a model, a plain draft', plain.by === 'basic' && plain.name === null && plain.role === 'Careful code reviewer' && /careful code reviewer for pull requests/.test(plain.instructions) && plain.adapter === 'openai-compatible', JSON.stringify(plain));
  const polite = await owner.request('draft_agent', { prompt: 'a poet fake:reply=not-json' });
  check('draft_agent: an answer that is not a draft is not used', polite.by === 'basic' && polite.adapter === 'claude-code');
  await owner.request('update_floor', { id: floor.id, patch: { desks: 9 } });
  const hired = await hire(asked.name, { role: asked.role, instructions: `${asked.instructions} Be brief.`, adapter: asked.adapter });
  await world.until('the hire shows up', () => world.agents.has(hired.id));
  check('the reviewed draft is hired like any agent: a desk, the edited text, its provider', hired.name === 'Rhea' && hired.adapter === 'codex' && hired.instructions.endsWith('Be brief.') && hired.floorId === floor.id);
  await hire('Filler');
  check('the desk rule is unchanged: a full floor refuses another hire', /No free desk/.test(await failure(hire('Late')) ?? ''));

  rmSync(clockFile, { force: true });
}

/** What the office draws of the orchestration (apps/web/src/orchestrationView.ts), from worlds built by hand. */
async function orchestrationView() {
  const { beamsOf, gatesFor, providerTag, speechOf } = await import(pathToFileURL(path.join(ROOT, 'apps/web/src/orchestrationView.ts')).href);
  const agent = (id, floorId, extra = {}) => ({ id, name: id.toUpperCase(), floorId, adapter: 'claude-code', backupUntil: null, ...extra });
  const agents = [agent('ada', 'f1'), agent('ben', 'f1'), agent('cy', 'f1'), agent('dee', 'f2')];
  const channels = [{ id: 'ch1', floorId: 'f1' }, { id: 'ch2', floorId: 'f2' }];
  const task = (id, status) => ({ id, status });
  const flowStep = (agentId, state, taskId = null) => ({ step: { kind: 'agent', agentId, title: `${agentId}'s step`, prompt: '' }, state, taskId });
  const gate = (state) => ({ step: { kind: 'approval', title: 'Push it' }, state, taskId: null });
  const run = (steps, extra = {}) => ({ id: 'r1', floorId: 'f1', userId: 'you', name: 'Ship it', status: 'running', steps, ...extra });
  const world = (extra = {}) => ({ agents, channels, tasks: [], workflowRuns: [], channelMessages: [], you: { id: 'you' }, ...extra });
  const pair = (list) => list.map((b) => `${b.fromId}>${b.toId}`).join();

  const handedOver = world({ tasks: [task('t1', 'in_progress')], workflowRuns: [run([flowStep('ada', 'done', 't0'), gate('done'), flowStep('ben', 'working', 't1')])] });
  const beams = beamsOf(handedOver, 'f1');
  check('hand-off beam: a workflow step its receiver works on has one beam, from the agent step before it', pair(beams) === 'ada>ben' && beams[0].title === "ben's step", pair(beams));
  const quiet = (label, w, floor = 'f1') => check(`hand-off beam: ${label} has none`, beamsOf(w, floor).length === 0, pair(beamsOf(w, floor)));
  quiet('a step whose task is in the receiver\'s line', world({ ...handedOver, tasks: [task('t1', 'todo')] }));
  quiet('a step whose task is handed back for review', world({ ...handedOver, tasks: [task('t1', 'review')] }));
  quiet('a step that is done', world({ ...handedOver, workflowRuns: [run([flowStep('ada', 'done', 't0'), gate('done'), flowStep('ben', 'done', 't1')])] }));
  quiet('a run that ended', world({ ...handedOver, workflowRuns: [{ ...handedOver.workflowRuns[0], status: 'finished' }] }));
  quiet('an approval step that waits', world({ workflowRuns: [run([flowStep('ada', 'done', 't0'), gate('waiting'), flowStep('ben', 'queued')])] }));
  quiet('the first step (nobody gave it)', world({ tasks: [task('t0', 'in_progress')], workflowRuns: [run([flowStep('ada', 'working', 't0'), flowStep('ben', 'queued')])] }));
  quiet('an agent giving to itself', world({ tasks: [task('t1', 'in_progress')], workflowRuns: [run([flowStep('ada', 'done', 't0'), flowStep('ada', 'working', 't1')])] }));
  quiet('another floor', handedOver, 'f2');

  const handoff = (status, extra = {}) => ({ id: 'm1', channelId: 'ch1', author: { kind: 'agent', id: 'ada' }, body: 'Review my branch', notice: { kind: 'handoff', fromAgentId: 'ada', toAgentId: 'cy' }, deliveries: [{ agentId: 'cy', status }], ...extra });
  check('hand-off beam: a hand-off in the channel lasts while its receiver answers it', pair(beamsOf(world({ channelMessages: [handoff('working')] }), 'f1')) === 'ada>cy');
  quiet('a hand-off still in the receiver\'s line', world({ channelMessages: [handoff('queued')] }));
  quiet('an answered hand-off', world({ channelMessages: [handoff('done')] }));
  quiet('a hand-off from another floor\'s channel', world({ channelMessages: [handoff('working', { channelId: 'ch2' })] }));
  const both = world({ ...handedOver, channelMessages: [handoff('working', { notice: { kind: 'handoff', fromAgentId: 'ada', toAgentId: 'ben' }, deliveries: [{ agentId: 'ben', status: 'working' }] })] });
  check('hand-off beam: the same giver and receiver by workflow and channel draw one beam', pair(beamsOf(both, 'f1')) === 'ada>ben');

  const floor = { backup: 'codex' };
  const soon = Date.now() + 60_000;
  const own = providerTag(agent('ada', 'f1'), floor);
  const onBackup = providerTag(agent('ada', 'f1', { backupUntil: soon }), floor);
  const expired = providerTag(agent('ada', 'f1', { backupUntil: Date.now() - 1 }), floor);
  const noBackup = providerTag(agent('ada', 'f1', { backupUntil: soon }), { backup: null });
  check('provider tag: an agent on its own provider shows it, with no backup marker', own.label === 'Claude' && !own.onBackup);
  check('provider tag: while its backup has its turns it shows the backup, marked', onBackup.label === 'Codex' && onBackup.onBackup);
  check('provider tag: the marker goes once the retry time has passed, and when the floor has no backup', !expired.onBackup && expired.label === 'Claude' && !noBackup.onBackup && noBackup.label === 'Claude');

  const said = (id, extra = {}) => ({ id, channelId: 'ch1', author: { kind: 'agent', id: 'ada' }, body: 'Done: the cart API.', notice: null, deliveries: [], ...extra });
  const speak = (messages, seen = []) => speechOf(world({ channelMessages: messages }), 'f1', new Set(seen));
  check('speech: an agent\'s message not yet seen is a bubble above it', JSON.stringify(speak([said('s1')])) === JSON.stringify([{ id: 's1', agentId: 'ada', text: 'Done: the cart API.' }]));
  check('speech: what was seen, a player\'s message, a system notice and another floor\'s agent are not', speak([said('s1'), said('s2', { author: { kind: 'user', id: 'you' } }), said('s3', { author: { kind: 'system' } }), said('s4', { channelId: 'ch2', author: { kind: 'agent', id: 'dee' } })], ['s1']).length === 0);
  check('speech: a long message is cut to a short bubble', speak([said('s5', { body: 'x'.repeat(200) })])[0].text.length === 46);
  check('speech: a hand-off says who got the task', speak([said('s6', { body: 'Write the notes', notice: { kind: 'handoff', fromAgentId: 'ada', toAgentId: 'ben' } })])[0].text === 'Gave the task to BEN: Write the notes');

  const waiting = world({ workflowRuns: [run([flowStep('ada', 'done', 't0'), gate('waiting')])] });
  const gates = gatesFor(waiting);
  check('approval gate: a run waiting at an approval for you is listed with its step', gates.length === 1 && gates[0].runId === 'r1' && gates[0].step === 1 && gates[0].title === 'Push it', JSON.stringify(gates));
  check('approval gate: not listed for another player, for another floor, once answered or once the run ended', gatesFor({ ...waiting, you: { id: 'mia' } }).length === 0 && gatesFor(waiting, 'f2').length === 0 && gatesFor(world({ workflowRuns: [run([flowStep('ada', 'done', 't0'), gate('done')])] })).length === 0 && gatesFor(world({ workflowRuns: [run([gate('waiting')], { status: 'stopped' })] })).length === 0);
}

/** Follows a client's tasks, workflow runs and channel messages as events update them. */
function watchWorld(client) {
  const snap = client.first.snapshot;
  const world = {
    tasks: new Map(snap.tasks.map((t) => [t.id, t])),
    runs: new Map(snap.workflowRuns.map((r) => [r.id, r])),
    messages: new Map(snap.channelMessages.map((m) => [m.id, m])),
    channels: new Map(snap.channels.map((c) => [c.id, c])),
    agents: new Map(snap.agents.map((a) => [a.id, a])),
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
    else if (e.type === 'channel') world.channels.set(e.channel.id, e.channel);
    else if (e.type === 'agent') world.agents.set(e.agent.id, e.agent);
  });
  return world;
}

/** The error a request fails with, or null when it succeeds. */
const failure = (promise) => promise.then(() => null, (err) => err.message);

/** Workflows: runs that follow their tasks, approvals, schedules on an injected clock, and a host restart. */
async function workflows(owner, floorId, { port, token, wsUrl }) {
  const world = watchWorld(owner);
  const you = owner.first.snapshot.you;
  // What the office would draw at every step of the runs below (apps/web/src/orchestrationView.ts), from the events the player gets.
  const { beamsOf, gatesFor } = await import(pathToFileURL(path.join(ROOT, 'apps/web/src/orchestrationView.ts')).href);
  const view = () => ({ agents: [...world.agents.values()], tasks: [...world.tasks.values()], workflowRuns: [...world.runs.values()], channelMessages: [...world.messages.values()], channels: [...world.channels.values()], you });
  const beamsSeen = new Set();
  owner.ws.addEventListener('message', () => { for (const b of beamsOf(view(), floorId)) beamsSeen.add(`${b.fromId}>${b.toId}`); });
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
  check('the office draws no beam while the run waits at its approval, and lists the approval for the player it is for', beamsOf(view(), floorId).length === 0 && gatesFor(view(), floorId).map((g) => `${g.runId}:${g.step}`).join() === `${first.id}:1`);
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
  check('the office drew one beam, from Wren to Quill, while Quill worked the last step, and none once the run ended', [...beamsSeen].join() === `${wren.id}>${quill.id}` && beamsOf(view(), floorId).length === 0 && gatesFor(view(), floorId).length === 0, [...beamsSeen].join());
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
