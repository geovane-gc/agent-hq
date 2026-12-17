<div align="center">

# 🏢 Agent HQ

**A pixel-art virtual office where AI agents are your employees.**

[![CI](https://github.com/geovane-gc/agent-hq/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/geovane-gc/agent-hq/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node.js >= 22.18](https://img.shields.io/badge/node-%E2%89%A5%2022.18-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org)
[![Platform: Windows | macOS | Linux](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey)](#requirements)
[![Built for Claude Code](https://img.shields.io/badge/built%20for-Claude%20Code-D97757?logo=claude&logoColor=white)](https://claude.com/claude-code)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)

[Features](#features) · [Screenshots](#screenshots) · [Quick start](#quick-start) · [How to play](#how-to-play) ·
[Multiplayer](#multiplayer) · [Architecture](docs/ARCHITECTURE.md) · [Contributing](CONTRIBUTING.md)

</div>

Instead of juggling terminals, you run a company. Build a campus of studios, hire AI developers, hand out tasks on a
whiteboard and walk up to anyone's desk to see exactly what they're doing. By default every employee is a real
[Claude Code](https://claude.com/claude-code) session running in its own git worktree, and clicking their computer zooms
into their monitor so you can type straight into their terminal.

![The office: agents at work, three of them raising a hand for approval](docs/screenshots/office-overview.jpg)

> **Status:** functional but incomplete: early, but fully playable. See [Development status](#development-status).

---

## Features

**The office**
- **Pixel office and campus**: the office opens as an isometric pixel-art hotel, the default view (👾). The campus has
  one tower per building (web, desktop, games) and one storey per floor; click a storey to go in. Agents sit at their
  desks animated by their status; click one to open its monitor, or click an empty desk to recruit.
- **Walk the floor**: click the floor and your character walks there around the furniture. Other players walk the same
  floor and you see them move; the boss computer, task board, whiteboards, elevator, meeting room and the balcony door
  are things you click. Everything has a pixel-style window and toolbar.
- **3D views (being retired)**: the overview and first-person cameras (🗺️ 🚶, React Three Fiber) are still in the app
  for now, behind the view switch.
- **Living agents**: avatars type while their agent works, wave when it needs your approval, put their hands on their
  heads on errors and lean back when idle. Monitors scroll code or blink.
- **Decorate mode**: a build mode for the owner (Menu → Decorate) with a catalog of 43 items in seven categories
  (furniture, plants, lighting, wall decor, rugs, tech, fun). Place them with a ghost preview and grid snapping, drag to
  move, `R` to rotate, `Del` to remove, `Ctrl+Z` to undo; every player sees changes live. In career mode items cost
  cash (and selling refunds it); in sandbox everything is free.
- **Room style**: ten floor materials, five wall finishes (paint, brick, wood panels, concrete, glass), lighting presets
  from daylight to night with real light changes, window views, and one-click themes (Startup loft, Corporate, Cozy
  studio, Neon night, Nordic, Glass tower).
- **Desks and buildings**: upgrade each agent's desk (finish, chair, up to three monitors, desk trinkets), pick
  building exteriors (paint, glass, brick, concrete, timber) and a rooftop sign with your company's name. Desks per
  floor ("expand the office") and each agent's look are customizable too.
- **Hand-drawn sprites**: the furniture, rooms, campus, balcony skyline and characters are drawn by Python scripts and
  shipped as PNG sheets, so you don't need Python to play. The 3D views use Blender-made glTF models the same way.

**The work**
- **The real Claude Code terminal, per agent**: click an agent's computer and its monitor opens (in the 3D views the
  camera flies into it), showing their actual Claude Code session (xterm.js on a PTY). Type to them, approve prompts, interrupt with Esc.
- **Hooks-driven status**: Claude Code hooks and its statusline tell the office what every agent is doing, when it needs
  permission and when a turn ends.
- **Whiteboards**: Excalidraw boards the whole team draws on at once, with live cursors. Open one from the easel next
  to the task board, the meeting room's wall or Menu → Whiteboards; drawings are saved in the office.
- **Task board**: the whiteboard holds To do / In progress / Review / Done. Assign tasks yourself or turn on
  auto-dispatch so idle agents on a floor pick them up.
- **Isolated work**: each task runs in its own git worktree on an `hq/<agent>-<task>` branch. Marking a task done
  cleans up the worktree and keeps the branch for you to merge.
- **Coordinators**: hire an agent as a coordinator and it plans work and delegates tasks to teammates through the built-in
  `agent-hq` MCP tools.
- **Floor channel**: each floor has a `#launch` channel. Write `@Name` to prompt an agent, or write without a mention to
  reach your coordinator on that floor. Busy agents keep prompts in a line and answer in the channel when they are free.
  Agents post there and hand tasks to each other too.
- **Workflows**: a floor's named list of steps, run by hand or daily or weekly at a set time. An agent step is a board
  task for that agent, and an approval step waits until you click Approve or Reject.
- **Providers and a backup model**: each agent runs on Claude Code, the Codex CLI or an OpenAI-compatible endpoint
  (Ollama, LM Studio, vLLM or a hosted one). The boss can set a backup model per floor that takes over when an agent
  hits its plan limit or cannot reach its provider. Describe an agent in one line and the host's Claude drafts it for
  you to review before you hire it.
- **Orchestration you can see**: a dotted beam with a parcel runs from the agent that gave a task to the one working on
  it, speech bubbles show what agents say in the channel, name tags show each agent's provider (and BACKUP while on the
  backup), and a toast asks you to answer workflow approvals.
- **Persistent memory**: each agent keeps notes per project that survive tasks and restarts.
- **Approvals or auto mode**: per agent, from "ask me before sensitive actions" to Claude Code's auto mode.
- **Usage report**: tokens and API-equivalent cost per agent, project and day, plus your subscription's 5-hour and
  7-day meters in the HUD.
- **The balcony crew**: the agents a repository defines in `.claude/agents` hang out on the office balcony, smoking.
  Summon one with a job and it walks to a hot desk and runs `claude --agent <name>` (read-only agents work in the
  repository itself, agents that edit get their own worktree and branch). When it's done it mails you a report and goes
  back to the balcony. They can't be fired. Every floor has a balcony, along most of the front wall; in walk mode you
  go out through its sliding glass door. Until the floor's projects define agents it only has empty benches (click
  them for how to add some, and to re-scan).
- **Boss computer**: your mail: reports from the crew (reply to keep the conversation going: the agent resumes the same
  Claude Code session) and e-mail with your teammates, with their characters' portraits and a private, persistent
  history. For the owner, also a private shell on the host. Mail is reachable from any agent's monitor and the menu too.
- **Optional integrations**: give individual agents MCP servers for browser testing (Playwright), GitHub, Figma,
  Blender or Unity, or add your own.

**Together**
- **Multiplayer**: invite teammates into your office. Their agents run on their own machines with their own Claude
  login through a lightweight runner; everyone sees everyone walking around, and the boss wears a suit.
- **Voice chat**: talk to the players near your avatar (volume fades with distance, nobody hears you from another
  floor) or switch to the company-wide channel. Mic off by default, push-to-talk on `V`, device selection, per-player
  volume and mute, and a ring on whoever is talking.
- **Meeting room**: every floor has one, with a table, a big wall screen and a whiteboard on the wall. Walk in (or click
  *Join meeting*) to be in the room's voice channel; share your screen and it plays on the wall and full size for
  everyone in the meeting.
- **Desktop app**: runs as an Electron app by default; a browser version is available too.

## Development status

**Functional but incomplete.** The core loop the project sets out to deliver works end to end: hire agents, give them
tasks on the board, run each one as a real Claude Code session in its own git worktree, watch and drive them from the
office, and play together in multiplayer. `npm run typecheck`, `npm run build` and the end-to-end smoke test
(`npm run smoke`, 168/168 checks against fake Claude and Codex CLIs and a fake OpenAI-compatible server) pass. A few
planned mechanics are still marked as TODOs in the code, and the app is only tested on Windows. Last commit: 2026-12-16.

Implemented ✅
- Pixel campus and office as the default view, with click-to-walk players (`apps/web/src/pixel/`, sprites from `assets/pixel/`), and the 3D overview and first-person cameras still alongside it (`apps/web/src/office3d/`)
- Per-agent Claude Code terminal over a PTY, status driven by Claude Code hooks (`packages/core/src/terminal.ts`, `packages/core/src/hooks/`)
- Task board with git worktree per task and auto-dispatch (`packages/core/src/orchestrator.ts`, `packages/core/src/git.ts`)
- Coordinators delegating through the built-in `agent-hq` MCP server (`packages/core/src/mcp/hq-mcp.ts`)
- Per-project agent memory, usage report, approvals/auto mode
- Balcony crew from `.claude/agents`, boss mailbox and player mail (`repo-agents.ts`, `mailbox.ts`, `player-mail.ts`)
- Excalidraw whiteboards, decorate mode, room/desk/building customization, career economy
- Multiplayer via remote runners, proximity voice chat and meeting-room screen sharing
- Electron desktop app and browser mode
- In the Pixel view: your walking avatar and the other players, proximity voice, the meeting room with screen sharing, the task board, whiteboards, boss computer and elevator, the campus, the balcony crew and decorate mode with its room themes
- Orchestration: floor channels, workflows with approval steps, Codex and OpenAI-compatible providers, a per-floor
  backup model and the hand-off beams, bubbles and approval toast in both views (`channels.ts`, `workflows.ts`,
  `packages/core/src/adapters/`, `apps/web/src/orchestrationView.ts`)

Missing or partial 🚧
- Economy "phase 2" bonuses: CI-green and no-revert payouts are configured but not applied (`packages/core/src/economy-config.ts`, `economy.ts`)
- Room-style renovations are free in every mode; career pricing is not implemented (`packages/protocol/src/catalog.ts`)
- macOS and Linux are supported by design but untested
- No unit test suite; verification is the typecheck, build and smoke script
- The Pixel view walks by clicking only: there is no WASD or push-to-look, and no zoom-into-the-monitor camera flight
  (the terminal opens at once)
- Codex support follows the fake CLI: its JSONL events and Claude's limit wording are not checked against the real tools
- No Gemini provider, and a running workflow has no stop button (rejecting its approval step stops it)

## Screenshots

| | |
|---|---|
| ![Campus](docs/screenshots/campus.png) **Campus**: one tower per studio; lit windows show who's working. | ![First person](docs/screenshots/first-person.png) **Walk mode**: first person, with collisions and a crosshair. |
| ![Agent terminal](docs/screenshots/agent-terminal.png) **An agent's monitor**: the real Claude Code session, here asking to create a file. | ![Task board](docs/screenshots/task-board.png) **Task board**: worktree branches, assignees and review. |
| ![Recruit](docs/screenshots/recruit-agent.png) **Recruiting**: role, model, permissions, look, coordinator and integrations. | ![Usage](docs/screenshots/usage-report.png) **Usage report**: per agent, project and day. |
| ![Team](docs/screenshots/team-invites.png) **Team**: players and invite links. | |

## Requirements

- **Node.js 22.18 or newer**
- **Claude Code**, installed and logged in (`claude` on your PATH)
- **git**, and projects hosted on **GitHub**; the [GitHub CLI](https://cli.github.com) (`gh auth login`) lets you create
  new repositories from the game
- Optional: the **Codex CLI** (`npm i -g @openai/codex`, then `codex login`) for agents on Codex, and any
  **OpenAI-compatible endpoint** for chat-only agents

That's all. Blender, Unity, Figma and the other tools are only needed if you enable those integrations. Python 3 with
Pillow is only needed to regenerate the pixel sprites. Agent HQ never asks for or stores your Claude credentials: it
drives the `claude` CLI you already installed, so usage counts against your own plan.

Tested on Windows 11; macOS and Linux are supported by design (paths, shells and binary discovery are cross-platform).

## Quick start

```sh
git clone https://github.com/geovane-gc/agent-hq.git
cd agent-hq
npm install
npm run dev
```

`npm run dev` opens the Agent HQ desktop app with hot reload. Electron is downloaded automatically on the first run, and
closing the window stops everything. After you pull changes, `npm run dev` and `npm start` run `npm install` themselves
when dependencies changed, and the window restarts when `apps/desktop` changes.

| Command | What it does |
|---|---|
| `npm start` | The desktop app in production mode (builds the UI on first run) |
| `npm run dev:web` / `npm run start:web` | The same in your browser: open the printed `?token=…` link |
| `npm run join -- <host-url> --token <invite>` | Join a teammate's office as a runner (see [Multiplayer](#multiplayer)) |
| `npm run models` | Regenerate the 3D models with Blender (optional) |
| `npm run pixel` | Regenerate the Pixel view's sprites with Python 3 and Pillow (optional) |
| `npm run smoke` | End-to-end test against the fakes in `scripts/` (no Claude, Codex or OpenAI account needed) |
| `npm run typecheck` / `npm run build` | Type-check everything / build the web UI |

The `?token=…` in the link makes you the office owner. Keep it private.

## How to play

1. **Pick a floor.** From the campus, click a building's storey, or use the elevator and the directory in the office.
2. **Add a project.** A project is a GitHub repository (Menu → Add a project): a local clone whose `origin` is on
   GitHub, or a new repository created from the game with `gh`. **Browse…** opens your system's folder chooser (or type
   the path). Tasks always belong to a project.
3. **Recruit.** Click an empty desk. Choose a name, role, model, permission mode and look; tick *Coordinator* if this agent
   should plan and delegate; pick optional integrations.
4. **Give work.** Open the board (the whiteboard, or the HUD button) and add tasks, or click an agent's computer and use
   **＋ Task**. With auto-dispatch on, idle agents pick up unassigned tasks from their floor's projects.
5. **Talk to agents.** Click an agent (or its computer): the monitor opens and you are in their real Claude
   Code session. Type anything. Agents without a task are happy to just chat about the project. `Alt+Q` (or
   **← Office**) takes you back; Esc belongs to Claude Code (it interrupts).
6. **Approve.** When an agent raises its hand, answer in its terminal or with **✓ Approve** / **✕ Deny**.
7. **Review.** Finished turns move the task to *Review*. Read the branch, then mark it *Done*.

Pixel view (👾, the default): click the floor to walk there; click an agent or an empty desk, the task board, the
whiteboards, the boss computer, the elevator (next floor), the meeting room's screen or the balcony door to use them.
The 🔍 button changes the zoom. In decorate mode, click an item to select it, `R` turns it, the arrow keys move it and
`Delete` removes it.
3D views (🗺️ 🚶): walk mode uses `W A S D` to move, `Shift` to run, mouse to look, click to use, `Esc` to release the
mouse. Overview: drag to rotate, right-drag or `W A S D` to pan, wheel to zoom.

**Orchestration** (Menu → 🤝 Orchestration) has three tabs for the floor you are on:

- **#launch**: the channel. `@Name` prompts that agent; a message without a mention goes to your coordinator on the
  floor, if you have one, and is plain chat otherwise. You can only prompt agents that run on your Claude account.
- **Workflows**: create a workflow (a project of the floor, a trigger, and agent or approval steps), then **Run now** or
  let its schedule start it. Only the player a run is for can approve its steps.
- **Agents**: change an agent's provider while it is free, turn on the floor's backup model (boss only), draft a new
  agent from one line, and set up the OpenAI-compatible endpoint (base URL, model and an optional key).

**Voice** lives in the bottom-right corner: the mic button (red **● Live** while it transmits), 📍 *Nearby* or 🌐
*Everyone*, and the people list (devices, push-to-talk, per-player volume and mute). In proximity mode you hear players
within 8 m of your avatar on your floor (the boss can change the radius). Inside the **meeting room** (next to the boss
room) everyone in the room hears each other; **🖥 Share screen** puts your screen on the wall for the people in the
meeting, one sharer at a time. Walking out stops your share.

## Multiplayer

1. Start the host where teammates can reach it, for example `npm run start:web -- --host 0.0.0.0` on a LAN, or behind a
   tunnel.
2. **Team → Invite teammate** creates a link. The teammate opens it to walk the office, use the board and hire agents.
3. To make their agents work, the teammate runs a **runner** on their own computer, with Agent HQ installed and Claude
   Code logged in:

   ```sh
   npm run join -- http://host:4317 --token <their invite token> --repo "Project name=/path/to/their/clone"
   ```

   Projects with a git `origin` are cloned automatically when `--repo` is omitted. Remote agents push their branches
   to `origin` so the team can review them.

The building owner is the **boss**; everyone invited is a **manager**. Each agent runs on its owner's machine, on one of
their Claude accounts (connect several in **Settings → Claude accounts**; each employee's monitor shows the account's
email, plan and player, and lets its owner switch). Claude accounts are personal: only the player whose account runs an
agent can type into its terminal, approve its actions or give it board tasks. Everyone else can watch, or use
**⇄ Take over** on the monitor to move the task, its branch (committed and pushed to `origin`) and a summary of the work
so far onto their own machine and account. By default the agent's owner must approve a takeover; the boss can make it
free in Settings.

## Configuration

| Flag / env var | Default | |
|---|---|---|
| `--data-dir` / `AGENT_HQ_DATA_DIR` | `~/.agent-hq` | Database, worktrees, agent notes, owner token |
| `--port` / `AGENT_HQ_PORT` | `4317` | |
| `--host` / `AGENT_HQ_HOST` | `127.0.0.1` | Agents run commands on your machine: expose with care |
| `AGENT_HQ_CLAUDE_PATH` | auto-detected | Path to the `claude` binary (a `.js`/`.mjs` path runs with Node, e.g. the test fake in `scripts/fake-claude.mjs`) |
| `AGENT_HQ_CODEX_PATH` | auto-detected | Path to the `codex` binary (the smoke test points it at `scripts/fake-codex.mjs`) |
| `AGENT_HQ_CLOCK_FILE` | real time | Tests only: a file whose number (ms) replaces the clock that workflow schedules follow |

For tests, `node scripts/fake-openai.mjs` starts a fake OpenAI-compatible server; use the `http://127.0.0.1:<port>/v1`
it prints as the endpoint.

Voice and screen sharing go peer to peer (WebRTC). **Settings → General → Voice & screen sharing** (boss only) holds
the proximity radius, the STUN servers (default: a public Google STUN server) and an optional **TURN** relay (URL,
username, credential). Players behind strict NATs or corporate firewalls can't connect without TURN (for example
[coturn](https://github.com/coturn/coturn)). The TURN credential stays on the host and is only handed to players when
they join voice. Every player connects to every other one, which works well up to about 8 people in voice.

On macOS, screen sharing needs the Screen Recording permission: **System Settings → Privacy & Security → Screen & System
Audio Recording**, turn on Agent HQ (listed as **Electron** when run with `npm run dev`, or your browser), then restart
it. The app offers to open that pane when the permission is missing.

The OpenAI-compatible endpoint is set by the boss in Orchestration → Agents. Its key stays on the host. Only agents
that run on the host's machine can use it.

Integrations (MCP servers) are edited in **Settings → Integrations**. Each entry is a Claude Code `mcpServers` config
plus the setup it needs (for example the Blender add-on or the Unity package).

## Project layout

```
packages/protocol   shared types: client/server protocol and runner protocol
packages/core       host server, orchestrator, runners, Claude Code adapters, hooks, HQ MCP tools, terminal, SQLite
apps/web            the game: the Pixel office and campus (default), the 3D views (React Three Fiber) and the HUD
apps/desktop        the Electron app: starts the host server and shows the office
assets/blender      the Blender script that generates every 3D model
assets/pixel        the Python scripts that draw the Pixel view's sprites, characters and scenery
docs                architecture notes and screenshots
```

### Regenerating the 3D models

The models in `apps/web/public/models` are built by `assets/blender/build_assets.py`. With Blender 4.2+ on your PATH:

```sh
npm run models
# or, with an explicit Blender path and preview renders:
blender --background --factory-startup --python assets/blender/build_assets.py -- \
  --out apps/web/public/models --preview ./previews
```

### Regenerating the pixel sprites

The sprites in `apps/web/public/pixel` (four PNG sheets and `atlas.json`) are drawn by `assets/pixel/build_assets.py`.
It needs Python 3 with Pillow (`pip install pillow`):

```sh
npm run pixel
```

The output is deterministic, so unchanged art leaves no diff.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for how the pieces fit together.

## Security notes

- The server listens on `127.0.0.1` by default. Agents can run commands on the machine that hosts them, so only expose
  the server to people you trust, and prefer a tunnel or reverse proxy with HTTPS.
- Access is token-based: the owner token in `<data-dir>/owner-token`, one token per invite, and short-lived tokens for
  each agent's MCP tools.
- Agent HQ never handles Claude credentials. Each player's agents use that player's own Claude Code login, and Codex
  agents use the login made with `codex login`.
- Codex and the OpenAI-compatible endpoint cannot ask for approval, so an agent on them never gets more than its
  permission mode allows. Codex runs in a read-only sandbox, a sandbox that can write only in its workspace, or with no
  sandbox, following the mode. The OpenAI-compatible endpoint is chat only: it cannot read files or run commands.
- The endpoint's key is stored on the host only. It is never broadcast to players or sent to a teammate's runner.
- Voice: the mic is never on until you turn it on, and the HUD shows when it is live or your screen is shared. Audio
  and screens travel directly between players' computers, so players in voice together can see each other's IP
  address. Agents are never part of voice.
- Folder trust: Claude Code asks whether to trust new folders. Agent HQ answers "yes" only for the worktrees and scratch
  folders it creates from repositories you added.

To report a vulnerability, see [SECURITY.md](SECURITY.md).

## Contributing

Bug reports, ideas and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) to get set up, and note that
this project follows a [Code of Conduct](CODE_OF_CONDUCT.md).

## License

[MIT](LICENSE)
