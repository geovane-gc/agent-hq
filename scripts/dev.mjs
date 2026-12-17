// Development: core server + Vite, shown in the Agent HQ desktop window.
// `--web` skips the window and prints the browser link instead.
//
// The core restarts when its sources change. We watch files ourselves rather
// than using `node --watch`, which intercepts worker-thread messages and
// breaks node-pty (the agents' terminals) on Windows.
import { spawn } from 'node:child_process';
import { watch } from 'node:fs';
import { ensureDependencies } from './deps.mjs';
import { electronBinary, killTree } from './electron.mjs';

const web = process.argv.includes('--web');
ensureDependencies();

let stopping = false;
let core = null;
let vite = null;
let win = null;

/** Stops the window, Vite and the core, waits for them to go (the core frees its port on the way out), then exits. */
const stop = (code = 0) => {
  if (stopping) return;
  stopping = true;
  const running = [win, vite, core].filter((p) => p && p.exitCode === null && p.signalCode === null);
  let left = running.length;
  const oneGone = () => { if (--left <= 0) process.exit(code); };
  for (const p of running) {
    p.once('exit', oneGone);
    killTree(p);
  }
  setTimeout(() => process.exit(code), 8000).unref();
  if (left === 0) process.exit(code);
};
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => stop());
// A crash of this script must not leave the core holding its port.
process.on('uncaughtException', (err) => { console.error(err); stop(1); });

let out = '';
let coreOpened = false;
function startCore() {
  out = '';
  const child = spawn(process.execPath, ['packages/core/src/index.ts', '--dev'], { stdio: ['ignore', 'pipe', 'inherit'] });
  core = child;
  child.stdout.on('data', (d) => {
    process.stdout.write(d);
    out += d;
    const url = out.match(/open: (http\S+)/)?.[1];
    if (url) coreOpened = true;
    if (url && !windowUrl && !web) openWindow(url);
  });
  child.on('exit', (code, signal) => {
    if (child !== core || stopping) return;
    if (!coreOpened) {
      console.error(`\n✖ [dev] the core exited (${code ?? signal}) before it was ready. If the error above says the port is in use, another Agent HQ is still running: stop it, or free the port (on Linux and macOS: lsof -i :4317).`);
      stop(1);
      return;
    }
    console.log(`\n[dev] core exited (${code}); waiting for changes…`);
  });
}

let windowUrl = null;
/** Windows being restarted: their exit doesn't end the session. */
const restarting = new WeakSet();
function openWindow(url) {
  windowUrl = url;
  electronBinary().then((binary) => {
    if (stopping) return;
    const child = spawn(binary, ['apps/desktop'], { stdio: 'inherit', env: { ...process.env, AGENT_HQ_URL: url } });
    win = child;
    // Closing the window ends the dev session (unless we're restarting it).
    child.on('exit', () => { if (child === win && !restarting.has(child)) stop(0); });
  }, (err) => {
    console.error(`\n✖ ${err.message}`);
    stop(1);
  });
}

// The page reloads by itself, the window's main process (apps/desktop) doesn't:
// restart the window when it changes, or the page would talk to an old one.
let windowTimer = null;
function restartWindow(file) {
  clearTimeout(windowTimer);
  windowTimer = setTimeout(() => {
    const old = win;
    if (!old || old.exitCode !== null || stopping) return;
    console.log(`\n[dev] ${file} changed; restarting the window…`);
    // `win` stays set until the new one starts, so the core's next "open:" line doesn't open another.
    restarting.add(old);
    old.once('exit', () => { if (!stopping) openWindow(windowUrl); });
    killTree(old);
  }, 250);
}
if (!web) watch('apps/desktop', (_event, file) => { if (file && /\.cjs$/.test(file)) restartWindow(file); });

// New dependencies (a pull, a branch switch) need an install and a restart.
let lockTimer = null;
watch('.', (_event, file) => {
  if (file !== 'package-lock.json') return;
  clearTimeout(lockTimer);
  lockTimer = setTimeout(() => console.log('\n[dev] package-lock.json changed: stop with Ctrl+C and run npm run dev again (it installs what changed).'), 500);
});

let timer = null;
function restartCore(file) {
  clearTimeout(timer);
  timer = setTimeout(() => {
    console.log(`\n[dev] ${file} changed; restarting core…`);
    const old = core;
    core = null;
    killTree(old);
    startCore();
  }, 250);
}
for (const dir of ['packages/core/src', 'packages/protocol/src']) {
  watch(dir, { recursive: true }, (_event, file) => { if (file && /\.(ts|mjs|js|json)$/.test(file)) restartCore(file); });
}

startCore();
vite = spawn('npm run dev -w @agent-hq/web', { stdio: 'inherit', shell: true });
vite.on('exit', (code) => stop(code ?? 1));
