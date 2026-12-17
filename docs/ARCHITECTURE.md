# Architecture

## Principles

- **Only Node.js and Claude Code are required.** Blender, Unity, Figma, GitHub and browser testing are optional MCP
  integrations given to individual agents.
- **The host server is the single source of truth.** Clients get a snapshot on connect, then a stream of events.
  Browser players, the Electron window, teammates' runners and agents' HQ tools all use one WebSocket endpoint and the
  types in `packages/protocol`.
- **Agents run on their owner's machine.** Agent HQ never embeds Claude login and never uses subscription credentials
  through the Agent SDK. It spawns each user's own `claude` binary (or `codex`, logged in with `codex login`) on that
  user's computer. The OpenAI-compatible endpoint is the exception: its key stays on the host, so only agents on the
  host's machine use it.
- **No compilers needed.** SQLite comes from `node:sqlite` and the build uses WebAssembly Rollup, so installs work
  without a C++ toolchain and under Windows Smart App Control. Terminals use the prebuilt, optional
  `@lydell/node-pty`; without it agents fall back to headless sessions and the boss terminal to a piped shell.

## Components

```
                 +--------------------- host (owner's machine) ---------------------+
browser /  --ws->|  server.ts      auth: owner token, invites, agent tokens          |
Electron         |  orchestrator   commands, roles, dispatch, sessions, terminals    |
                 |  store + db     world state, SQLite persistence                   |
                 |  terminal       boss PTY (owner only)                             |
                 |  channels       floor channels, each agent's line of prompts      |
                 |  workflows      floor workflows, their runs, the schedule timer   |
                 |  LocalRunner -> per agent: claude in a PTY, codex exec, or an     |
                 |                 OpenAI-compatible chat API (host only)            |
                 |  RemoteRunner <-ws- teammate's `agent-hq join`                    |
                 +-------------------------------------------------------------------+
claude --stdio--> hq-mcp.ts --ws--> host          (board tools for agents/coordinators)
claude --hooks--> hq-hook.ts --http--> runner     (agent status, usage, rate limits)
```

The customization catalog (every decoration, desk option, room style and theme, with prices) is data in
`packages/protocol/src/catalog.ts`, shared by the host (validation, prices) and the web app (one sprite per item in
`apps/web/src/pixel/look.ts`'s `ART` table, and one 3D builder per item in `apps/web/src/office3d/decor/items.ts`). The color and appearance palettes live there too.

What each agent provider can do (approvals, tools, HQ MCP tools, terminal, resume, the permission modes it honors) is
the `PROVIDERS` table in `packages/protocol/src/providers.ts`. The host enforces it when a session starts and the web
app shows it, so both read the same table.

### packages/core

| File | Role |
|---|---|
| `server.ts` | HTTP (static UI) and WebSocket. Resolves each connection to an actor: owner, member, agent (HQ MCP) or runner. Relays agent terminal output to the clients watching it |
| `orchestrator.ts` | Commands, permission checks (owner-only, agent-owner-only, coordinator-only), dispatch, session lifecycle, terminal buffers |
| `store.ts`, `db.ts` | In-memory world backed by SQLite: entities, transcript, usage. Normalizes records saved by older versions |
| `runner/local.ts` | Runs sessions on this machine: worktree, memory and system prompt, MCP config, adapter |
| `runner/hook-server.ts` | Loopback HTTP endpoint receiving Claude Code hook events for this runner's sessions |
| `runner/remote.ts` | Host-side proxy that sends runner ops (start, input, resize, close…) to a teammate's machine |
| `runner/join.ts` | `agent-hq join`: the teammate's side. Clones or maps repos and runs a LocalRunner |
| `adapters/claude-code-tui.ts` | The default: Claude Code's interactive UI in a PTY, status from hooks and the statusline |
| `adapters/claude-code.ts` | Binary discovery (a `.js`/`.mjs` `AGENT_HQ_CLAUDE_PATH`, like the test fake `scripts/fake-claude.mjs`, runs with Node) and the headless `claude -p` stream-json fallback |
| `adapters/env.ts` | Strips inherited Claude Code session variables from spawned processes |
| `hooks/hq-hook.ts` | Hook/statusline command that forwards events to the runner |
| `mcp/hq-mcp.ts` | Stdio MCP server giving agents `list_team`, `list_projects`, `list_tasks`, `post_to_channel` and `hand_off_task`; coordinators also get `create_task` and `assign_task`. Claude Code agents only |
| `adapters/codex.ts` | Drives the `codex` CLI: one `codex exec --json` process per turn, resuming the thread on later turns. Binary discovery (`AGENT_HQ_CODEX_PATH`, then PATH) and the sandbox per permission mode |
| `adapters/openai-compatible.ts` | Chat completions against the endpoint in settings (base URL, model, key). No tools; the conversation is kept in memory, so a new session starts over |
| `adapters/failure.ts` | Reads a provider's error text or HTTP status as a plan limit, an unreachable provider or neither; only the first two switch an agent to its floor's backup |
| `channels.ts` | Floor channels: one `channel` entity per floor (`#launch`), messages in the `channel_messages` table, `@Name` parsing, and each agent's line of queued prompts |
| `workflows.ts` | Floor workflows and their runs (`workflow` and `workflow_run` entities): validation, the schedule timer, moving a run from step to step, approval gates |
| `agent-draft.ts` | `draft_agent`: the host's `claude -p`, with no tools, turns one line into a name, role, instructions and provider; a template fills the same fields when Claude is missing or its answer is unusable |
| `config.ts` | Flags and env vars, the owner token, and `now()`: the clock workflow schedules follow (`AGENT_HQ_CLOCK_FILE` replaces it in tests) |
| `integrations.ts` | Default optional MCP catalog and the Windows `cmd /c` wrapping for npx/uvx |
| `terminal.ts` | Boss terminal |
| `offices.ts` | Offices as separate saves (`<data>/offices.json`, one data dir each; a pre-offices install becomes the sandbox save "My office"). Opens one at a time and switches in-process; also answers the host commands (offices, ledger) |
| `machine-accounts.ts` | The host owner's Claude accounts are machine-wide: records in `<data>/claude-accounts.json`, config dirs in `<data>/claude-accounts`, shown in every office. Teammates' accounts stay in the office database |
| `economy.ts`, `economy-config.ts` | The ledger: revenue for verified merged work (once per task), token costs as expenses, hiring fees and career-mode gating. Every balance number lives in `economy-config.ts` |
| `whiteboards.ts` | Drawing boards (Excalidraw): per-office tables, element reconciliation, relaying changes and cursors to a board's viewers, debounced saves, pasted images and thumbnails. Its commands are routed by the server |
| `folder-picker.ts` | The system folder chooser for browser players: AppleScript `choose folder` on macOS, a WinForms `FolderBrowserDialog` through PowerShell on Windows, zenity or kdialog on Linux. Cancel resolves null; one dialog at a time; closed after 10 minutes |
| `mailbox.ts`, `player-mail.ts` | Mail. Agent reports are `mail` entities. Player-to-player mail lives in its own tables in the office database (`player_mail` plus one `player_mail_box` row per participant: sent/received, read, archived); every query is scoped to the caller's rows, events go only to participants, and deleting removes only your row |
| `decor.ts` | Office customization: decorations per floor and desk setups per agent (entities `decor` and `desk_setup`), with career pricing through the ledger (`furnishing` entries: bought items cost their catalog price, sold ones refund it) |
| `delivery.ts` | Git checks behind revenue: is a task branch merged into the default branch (merge, rebase or squash), and how many lines changed |
| `media.ts` | Voice and screen sharing: who is in voice (runtime only), one screen share per floor's meeting room, WebRTC signaling relay to one player's tab, STUN/TURN settings (the TURN credential is kept out of the broadcast settings) |

### apps/web

| Path | Role |
|---|---|
| `office3d/OfficeScene.tsx` | One floor: lights, room, workstations, players, and the camera director (controls, zoom into a monitor and back) |
| `office3d/Room.tsx` | Themed floor and walls (cut away in the overview), ceiling with lights (first person), windows, the front glass with the balcony's sliding door, boss room, whiteboard, elevator, lounge, plants |
| `office3d/Balcony.tsx` | The balcony: deck, railing, benches, hot desks and the repo agents smoking or walking along the aisles to a desk and back |
| `office3d/layout.ts` | Floor plan, fixture positions and collision boxes shared by the room, cameras and players |
| `office3d/Workstation.tsx` | Desk, monitor (live screen), keyboard and chair with the seated agent; status picks the animation clip |
| `office3d/models.tsx` | Loads the Blender glTF models; per-instance recoloring; the animated `Character` (hair styles, suit) |
| `office3d/Controls.tsx` | Overview orbit camera (+WASD); first-person walking with raw pointer lock, smoothing and sliding collisions; camera flights |
| `office3d/Players.tsx` | Other players: walking avatars, the boss at their desk, everyone else by the elevator |
| `office3d/CampusScene.tsx` | Buildings as towers with one storey per floor; lit windows show activity |
| `office3d/Label.tsx` | In-world HTML labels through a stable portal |
| `office3d/MeetingRoom.tsx` | The meeting room: partitions with a door, table and chairs, the wall screen (shared screen as a video texture) and the whiteboard anchor |
| `voice/engine.ts` | Voice and screen sharing in the browser: WebRTC mesh, mic and screen capture, Web Audio graph (gain by distance, panner, speaking detection), push-to-talk, local preferences |
| `voice/spatial.ts` | Who hears whom: avatar positions in metres (as `pixel/People.tsx` and `Players.tsx` draw them), meeting membership, channels, proximity gain |
| `components/Voice.tsx` | Voice dock (mic, nearby/everyone, people and devices), meeting card, full-size shared screen |
| `office3d/decor/*` | Decorate mode: item builders (`items.ts`; parts merged per material and drawn with instancing), placement and collisions, the in-scene editor, desk sets, room styles (floor, walls, windows, lighting presets) and building exteriors |
| `components/Decorate.tsx` | Decorate mode's HUD: catalog with the items' sprites as thumbnails, room style and themes (swatches from `pixel/look.ts`), desk upgrades, undo/redo |
| `components/AgentTerminal.tsx` | An agent's real Claude Code terminal (xterm.js) shown on the zoomed monitor |
| `components/Whiteboards.tsx`, `WhiteboardEditor.tsx` | The Whiteboards list and the full-screen editor; the editor (Excalidraw) is a lazy chunk loaded on first open |
| `office3d/WhiteboardStand.tsx` | A drawing whiteboard in the world (easel or wall), showing its board's live thumbnail; placeable anywhere, bound to a board id or a spot |
| `components/MailClient.tsx` | The mail client on every office computer (boss computer, an agent's monitor, the menu): folders, conversations, compose with recipient autocomplete, agent reports |
| `components/Portrait.tsx` | Character "photos": the head and shoulders of the pixel character (`pixel/avatar.ts` `headshot`), cached per look as data URLs, initials while the sprites load |
| `pixel/PixelScene.tsx` | The Pixel view (the default): the current floor as isometric sprites. Sprites are DOM elements in painter's order, so they take clicks, focus and CSS animation; only the room shell is a canvas. It wires the room's pieces to their actions (task board, boss computer, elevator, whiteboards, meeting screen, balcony door), click-to-walk, decorate mode, speech bubbles and the hand-off beams (an SVG layer over the room) |
| `pixel/layout.ts` | Pure function from the world to tiles (desks, decorations, the boss and meeting rooms, the room's pieces, partitions, walkable tiles), and the isometric maths between tiles and screen pixels. `toMeters`/`toTile` convert to the metres that presence, voice and decorations are stored in. `TILE_M` (0.8 m per tile) must equal the one in `assets/pixel/common.py` |
| `pixel/People.tsx`, `pixel/useWalk.ts`, `pixel/walk.ts` | You and the other players: your avatar walks to the tile you click (A* over the free tiles, `walk.ts`, pure) at the first-person pace and sends `presence` in metres every 150 ms; others are drawn where their presence is, walking while it changes. `avatar.ts` paints a character's look onto the hand-drawn template (cached per look) |
| `pixel/Rooms.tsx`, `pixel/Meeting.tsx`, `pixel/face.ts` | The boss and meeting rooms' carpets and partitions, the sliding doors, the sign buttons, sticky notes of the task board and the whiteboards' thumbnails; the meeting room's wall screen (the shared screen as a `<video>`, and the sign that joins the meeting or shares your screen). `face.ts` skews a flat box onto a wall |
| `pixel/Balcony.tsx`, `pixel/balcony.ts` | The balcony: the deck (laid against the front wall so voices carry between the two), hot desks, the repo agents smoking or walking to a desk and back, summon on click. `balcony.ts` is the pure layout |
| `pixel/Campus.tsx` | The campus: one tower per building and one storey per floor (click one to go in), lit windows for who is working, the rooftop sign and the plot to build on |
| `pixel/Shell.tsx`, `pixel/Sprites.tsx`, `pixel/Frame.tsx`, `pixel/tint.ts` | The room shell canvas (floor, walls and windows in the floor's style), the furniture, desk, staff and decoration sprites, the scrolling and zoomable frame around every pixel scene, and colour helpers |
| `pixel/atlas.ts`, `pixel/look.ts` | The types of `public/pixel/atlas.json`, and the tables that map statuses, catalog items, floor materials and lighting to sprites and tints |
| `pixel.css`, `pixelUi.css` | The scene's sprites and animations, and the pixel-style chrome. `App.tsx` sets `.pixel-ui` on the app root while the Pixel view is on (office or campus); `pixelUi.css` re-skins the HUD and panels through the shared CSS tokens under that class |
| `components/Orchestration.tsx`, `Workflows.tsx`, `Agents.tsx` | The Orchestration panel (Menu → Orchestration): the channel, the Workflows tab and editor, and the Agents tab (providers, the floor's backup, drafting an agent, the endpoint) |
| `orchestrationView.ts` | Pure functions over the world, shared by both views: `beamsOf` (hand-offs in flight), `speechOf`, `providerNow` and `providerTag`, and `gatesFor` (approvals waiting for you). The smoke test calls them without a browser |
| `speech.ts` | `useSpeech`: bubbles for agents' channel messages that arrive while the office is on screen, at most three, each removed when its animation ends |
| `office3d/Beams.tsx` | Hand-off beams in the 3D views: a dotted arc between desks with a parcel moving along it |
| `components/*` | Other HUD panels: board, forms, history and settings, team and invites, usage, boss terminal |

3D models (characters, furniture, trees) are generated by `assets/blender/build_assets.py` and committed as
`apps/web/public/models/*.glb` (about 1 MB in total), so players never need Blender. Regenerate them with `npm run models`
(Blender 4.2+ on PATH). The character is rigged with six clips: Stand, Walk, SitIdle, SitType, SitWave and SitError, and
has optional `Outfit_Suit*` pieces (the boss wears them). Materials named Skin, Hair, Shirt, Upholstery and Accent are
recolored per instance, and the monitor's Screen material is replaced with the live screen.

The Pixel view's sprites are drawn by `assets/pixel/build_assets.py` (Python 3 with Pillow; `npm run pixel`) and
committed as `apps/web/public/pixel/{avatars,furniture,room,skyline}.png` plus `atlas.json`, which locates every sprite. The
output is deterministic. Every catalog item has sprites in four quarter turns, sized to the footprint placement checks.
Tiles are 2:1 isometric, 64×32 px and `TILE_M` metres wide. One hand-drawn character template per hair style is
painted in marker colours; the browser swaps them for a player's or agent's own skin, hair, shirt and hair style, so
the look is the same as in the mail and the board. The view mode (`pixel` by default, or `iso` and `first`) is kept in
the `hq-camera` local storage key; people who had a 3D camera saved are moved to Pixel once (`hq-pixel-default`) and may
switch back.

## Agent sessions

### Interactive (default)

Each running agent is Claude Code's own terminal UI inside a pseudo-terminal:

```
claude [initial prompt] --settings <hooks + statusline> --append-system-prompt <role, workspace, board, notes>
       --permission-mode <mode> --mcp-config <agent-hq + integrations>
       [--model m] [--resume <session>] [--add-dir <notes dir>]
```

- The raw terminal stream is buffered on the host and relayed to whoever opens the agent's computer. The agent's
  owner can type into it (keystrokes and resizes go back to the PTY); teammates watch read-only.
- Hooks (`SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `Notification`, `Stop`) are sent by
  `hq-hook.ts` to the runner and become office state: working, activity text, "needs approval" (permission prompts),
  turn finished. The statusline payload provides cumulative cost and tokens (stored as per-turn deltas) and the
  subscription's 5h / 7d rate limits.
- Permission prompts are answered in the terminal (or with the Approve / Deny buttons, which send Enter / Esc).
- New worktrees trigger Claude Code's folder-trust question; Agent HQ answers "Yes, I trust this folder" for the
  folders it creates from repositories you chose.
- Sessions without a task are free conversations, in the floor's first project or the agent's scratch folder.

### Headless (fallback)

When the PTY module can't load, sessions run as `claude -p --input-format stream-json --output-format stream-json
--permission-prompt-tool stdio …`. Permission requests become approval cards in the agent's chat panel, `result`
messages end turns, and `rate_limit_event`s feed the meters.

### Other providers

An agent's `adapter` is `claude-code` (the default), `codex` or `openai-compatible`, picked on hire and changed with
`update_agent` while the agent is free (the old session ends and the agent's model is cleared). Repo agents always run
on Claude Code. Neither of the other two providers can stop to ask a player, so `sessionMode` in
`packages/protocol/src/providers.ts` gives the session the most open mode the provider honors that is not more open than
the agent's own. Approvals, the HQ MCP tools and the terminal stay Claude Code only, so these agents' monitors show the
chat view.

- **Codex**: `codex exec --json --skip-git-repo-check -C <worktree> -s <sandbox> [-m model] [resume <thread>] -`, one
  process per turn, with the prompt on stdin. The first prompt of a thread carries the system prompt, since Codex has no
  flag for it. `plan` and `manual` run `read-only`, `acceptEdits` and `auto` run `workspace-write`, and
  `bypassPermissions` runs `danger-full-access`. The host checks `codex --version` to report whether Codex is ready; a
  teammate's machine reports a missing install when a session starts.
- **OpenAI-compatible**: chat completions against `Settings.endpoint` (base URL and model; `hasKey` only says a key is
  saved). The owner sets it with `set_endpoint`. The key is kept in the office database's key-value table
  (`endpointKey`), out of the broadcast settings, and is passed only to sessions on the host's own runner, so agents on
  a teammate's runner cannot use this provider. Sessions have no tools and run in `plan`.
- **Ready or not**: the `providers` event carries each provider's status on the host (ready, version, problem). Hiring
  on a provider that is not ready fails with its problem. Assigning and prompting fail when neither the agent's provider
  nor its floor's backup can run.

### Backup model

`Floor.backup` is a provider or `null` (off), set by the owner with `update_floor` and accepted only when it is ready on
the host. `adapters/failure.ts` sorts a failed turn's error as `limit` (plan or rate limit, HTTP 429 or 402) or
`unreachable` (connection errors, HTTP 502 to 504); Claude Code's own "limit reached" message counts as a limit only
when it is a short final message that starts that way. On either one, and when the floor has a backup different from
the agent's provider, the host sets `Agent.backupUntil` to 30 minutes ahead, posts a `backup` notice in the floor
channel and runs the same prompt again on the backup. A backup session uses that provider's default model. The
agent's provider is tried again for the first turn after `backupUntil`. Repo agents never switch.

## Whiteboards

Collaborative drawing boards, separate from the task board, built on the official `@excalidraw/excalidraw` package.
An office has any number of named boards; anyone can create one, its creator or the boss can rename or delete it.

- **Sync**: a client pushes every element whose `version` is above the one it last sent or received (throttled to
  ~60 ms). The host keeps whichever copy wins Excalidraw's rule (higher `version`, ties to the lower
  `versionNonce`), relays the winners to the board's other viewers and answers the sender with its own copy where the
  sender lost. Clients merge what they receive with Excalidraw's `reconcileElements` outside the undo history, so
  everyone converges on the host's copy. After a reconnect the editor reopens the board, merges the host's elements and
  pushes whatever it drew offline.
- **Cursors** are relayed (throttled to ~50 ms) to the board's viewers only and shown as Excalidraw collaborators with
  the player's name and color.
- **Persistence**: tables created by `whiteboards.ts` in the office database: `whiteboards` (name, creator, spot,
  thumbnail), `whiteboard_elements` (one JSON row per element, deleted ones kept as tombstones so an old copy can't come
  back) and `whiteboard_files` (pasted images, 3.5 MB each and 64 MB per board). Changes are written in one
  transaction 1.5 s after the last one (at least every 8 s while drawing), when the last viewer leaves and when the
  office closes.
- **In the world**: a board can hang at a *spot* (`floor:<id>` is the easel by each floor's task board,
  `meeting:<id>` the wall of that floor's meeting room; one board per spot). `<WhiteboardStand>` shows the board at a spot, or a fixed board id, at any position and rotation, with the
  PNG thumbnail that the player who changed the board renders (every 4 s while drawing, and on close).
- **Loading**: the editor chunk is only fetched when a board is first opened; Excalidraw's fonts are served by the
  host from `/excalidraw-assets/` (copied at build time, CJK excepted, which falls back to Excalidraw's CDN).

## Task lifecycle

```
todo --assign/dispatch--> in_progress --turn ends--> review --mark done--> done
  ^                            ^                       |
  +---------- reopen ----------+----- user message ----+
```

A worktree is created on the runner's machine at `<data>/wt/<project8>/<task8>` on branch `hq/<agent>-<task8>`.
Reopened tasks reuse their branch. Marking a task done stops the session, waits for the process to exit (Windows locks
a process's working directory) and removes the worktree if it is clean.

Auto-dispatch: idle non-coordinator agents take the oldest unassigned `todo` task whose project is on their floor, but
never interrupt a free conversation someone is watching. Tasks assigned to a busy agent wait in that agent's queue.

## Orchestration

Floors coordinate their agents through a channel, workflows and the providers above. Channels and workflows live in
the office database and survive a host restart.

### Floor channels

- **Data**: one `channel` entity per floor, named `launch`, created with the floor and deleted with it. Messages go to
  the `channel_messages` table (author, body, an optional typed `notice`, and one delivery per prompted agent with
  status `queued`, `working`, `done` or `failed`). The snapshot carries the last 100 messages per channel; events are
  `channel`, `channel_removed` and `channel_message`. A message is limited to 4,000 characters.
- **Prompting** (`post_channel_message`): `@Name` (names can contain spaces, matched ignoring case) prompts those
  agents of the floor. With no mention, the first coordinator on the sender's account takes it; otherwise the message
  is chat. Unknown `@words` get a system reply. Prompting follows the board-work account rule (`assertCanAssign`).
  Agents' replies are never parsed for mentions, so two agents cannot ping each other in a loop.
- **Lines**: a delivery still `queued` is the agent's line, kept across restarts. `drainChannels` gives each free agent
  the oldest prompt in its line after board tasks are dispatched. The agent's last message of that turn is posted as
  the reply; an error or an interrupt posts a system message and marks the delivery `failed`.
- **Agents' tools**: `post_to_channel` posts without prompting anyone. `hand_off_task` posts a message with a `handoff`
  notice that prompts a teammate of the same floor by name, under the same account rule.
- **Notices**: `handoff`, `workflow` (a run started, finished, stopped, or waits at an approval step) and `backup`.

### Workflows

- **Data**: `workflow` entities (floor, owner, name, one project of the floor for its tasks, trigger, 1 to 20 steps)
  and `workflow_run` entities (who it runs for, status, each step's state and task). Commands are `create_workflow`,
  `update_workflow`, `remove_workflow`, `run_workflow` and `resolve_workflow_approval`; events are `workflow`,
  `workflow_removed` and `workflow_run`. Only the workflow's owner or the boss can change or delete it. A manual run is
  for the player who started it, and a scheduled run for the workflow's owner.
- **Triggers**: `manual`, `daily` at `HH:MM`, or `weekly` on a weekday at `HH:MM`, on the host's local clock. A timer
  checks every 5 s. Times missed while the host was off are not made up. `Config.now()` is that clock, and
  `AGENT_HQ_CLOCK_FILE` swaps it for a number read from a file so the smoke test can move time.
- **Steps**: an agent step puts a board task on that agent through the normal assign path. The step is done when the
  task reaches `review` or `done`; a failed or deleted task stops the run. An agent step that follows another agent's
  step posts a `handoff` notice, without queueing a channel prompt. An approval step waits (`waiting`) until the player
  the run is for approves or rejects it; nobody answers for them and agents cannot. A gate is identified by run id and
  step index, so a stale click answers nothing else. Reject stops the run.
- **Limits**: one run per workflow at a time, and only the latest run of each workflow is kept. A running run can be
  stopped only by rejecting an approval step, deleting its workflow, or removing its floor or project.

### In the office views

Both views read the same pure functions in `apps/web/src/orchestrationView.ts`, recomputed from snapshot events (no
polling):

- **Beams**: `beamsOf` lists a hand-off while the receiver works on it: a channel `handoff` whose delivery is `working`,
  or a running workflow step whose task is `in_progress` (from the agent step before it). Pixel draws a dotted SVG line
  with a parcel; 3D draws a dotted arc between desks (`office3d/Beams.tsx`).
- **Speech**: `speechOf` and `useSpeech` turn agents' channel messages that arrive while the office is on screen into
  bubbles (Pixel) or labels (3D), cut to 46 characters, at most three at once.
- **Provider tag**: `providerTag` shows the provider an agent works on now beside its name, flagged BACKUP while
  `backupUntil` is ahead. The flag clears on the next render after that time, with no timer.
- **Approvals**: `gatesFor` lists the waiting approval steps of runs that are for you. The HUD shows a toast with
  Approve and Reject, and the menu's Orchestration entry shows their count.

## Multiplayer model

- **Identity**: the owner token lives in `<data>/owner-token`; the owner is the **boss**. Invites create **manager**
  users on first use (stored as `member` by older versions and migrated on load). Agents get a short-lived token per
  session for the HQ MCP tools.
- **Authority**: the boss manages the world (buildings, floors, projects, settings, invites, terminal). Anyone can use
  the board and hire agents, which are owned by whoever hired them. Only an agent's owner can edit it.
- **Execution**: an agent runs on its owner's runner. The boss's runner is in-process on the host; managers connect
  theirs with `agent-hq join`. When a manager's runner disconnects, their agents show as offline.
- **Claude accounts**: each player can connect several Claude logins on their own machine, one Claude Code config dir
  each (`<runner data>/claude-accounts/<id>`, used as `CLAUDE_CONFIG_DIR`; `null` is the machine's default login).
  Logins run as `claude auth login` in a terminal inside the game (`account_login` runner op, output sent only to that
  player). The host only stores metadata: email, plan and logged-in state from `claude auth status --json`
  (`account_status` op), re-checked when a runner connects, after a login, on demand and every 10 minutes. An agent
  runs on one of its owner's accounts; switching restarts its session there and resumes it (the session file is copied
  between config dirs on that machine). Removing an account logs it out (`account_remove` op) and deletes its dir, with
  guards: never the default login, only dirs under `claude-accounts/` (symlinks resolved), `claude` always runs with
  `CLAUDE_CONFIG_DIR` set to that dir, and `claude auth logout` only runs when `claude auth status` in that dir reports
  the same dir and the account's email. Otherwise the dir is still deleted and the player is warned that credentials
  may remain (revoke at claude.ai).
- **Input belongs to the account**: nobody may type into a Claude Code session running on someone else's account. The
  orchestrator checks it for terminal input, messages, interrupts and approvals, against the agent's owner, its account
  and the account the live session was started on. Everyone else can watch read-only.
- **Work belongs to the account too**: board tasks can only be handed to agents running on the assigner's account
  (`assign_task`, `create_task` with an assignee, a coordinator's MCP tools: the coordinator's own player's account).
  Auto-dispatch gives an open task only to agents running on the account of whoever created it (for a task created by
  a coordinator, its player), and repo agents never pick up open tasks. Channel prompts, `hand_off_task` and workflow
  agent steps follow the same rule.
- **Takeover**: `take_over_agent` moves an agent's work to the caller's machine and account. With the boss's
  `takeoverPolicy: 'approval'` (the default) it first files a `TakeoverRequest` that the player whose account runs the
  agent approves or denies (`respond_takeover`); it stays pending while they are away and the requester can cancel it.
  With `'free'` it happens at once. The host stops the
  session, asks the previous owner's runner to commit uncommitted work on the task branch as a WIP commit and push it
  (`handoff` op; aborted if the push fails), removes that worktree, then reassigns the agent (owner and account) and
  clears the task's session and worktree. The new runner fetches the branch from origin (fast-forwarding a stale local
  copy), creates its worktree and starts a fresh session whose prompt is a summary built from the transcript the host
  keeps (requests, files touched, last steps, last message) plus the agent's notes from the previous machine. If the
  previous machine is offline, whatever is already on origin carries over. Projects need a git origin for this.
  Work queued for the agent on the old account goes back to the open board. Repo agents can be taken over too: a run
  outside any task (e.g. read-only in the repo) restarts on the new machine from a summary of that run, and its report
  goes to the new owner (`repo.invokedBy`).
- **Presence**: players walking (by click in Pixel, first person in 3D) broadcast their position in metres on the floor
  plan and render as walking avatars in both views; players in the overview, on the campus or at a monitor are shown
  parked (the boss at the executive desk, others by the elevator). A player on the balcony walks on a deck laid against
  the floor's front wall, so their position is on the same plan.

## Folder picker

"Browse…" next to a folder field asks for the chosen folder's absolute path, on the machine that runs your agents:

- **Desktop app**: `apps/desktop/preload.cjs` exposes only `window.agentHQ.pickFolder(defaultPath)` (contextIsolation,
  sandboxed). It invokes one IPC channel that `main.cjs` answers with Electron's `dialog.showOpenDialog`, and only for
  pages from the office's own origin.
- **Browser**: the `pick_folder` command. For the boss the host opens the dialog on its own screen, so it is refused
  unless the connection comes from the host itself (loopback, no `X-Forwarded-For` / `Forwarded` / `X-Real-IP`). For a
  manager it goes to their `join` runner (`pick_folder` runner op, answered with `runner_reply`) and opens on their
  screen; without a runner it fails with a hint. Projects are added by the boss only, so today no manager screen uses
  it; it is there for runner-side paths.

In every case the text field stays editable, and errors (no dialog tool, no desktop session, timeout, a dialog already
open) are shown under it.

## Voice chat and the meeting room

Media goes peer to peer between players' browsers (WebRTC); the host is only the signaling channel and the keeper of
runtime state (nothing is persisted). Agents are never part of it: their connections get no voice events and can't
use the commands.

- **Joining**: each tab has a random `peerId` and sends `voice_state {peerId, mode, mic, meeting}` (broadcast as
  `voice_state`; `voice_left` when the player's last connection closes or they call `voice_leave`). The newest tab
  of a player wins; older ones show "Voice is on in another window".
- **Signaling**: `rtc_signal {toUserId, toPeerId, fromPeerId, signal}` with an offer, answer or ICE candidate. The
  host checks both ends are in voice with those peer ids, caps sizes, and delivers it only to the target player
  (their tab with `toPeerId` handles it).
- **Full mesh, negotiated once**: every pair of players in voice has one `RTCPeerConnection`; the lower `peerId`
  offers. Each connection carries an audio and a video transceiver from the start, so nothing is renegotiated: what
  you send to whom is `sender.replaceTrack(track | null)`. A failed connection is rebuilt after 3 s. The mesh costs
  one connection per pair and uploads your audio once per listener: fine up to about 8 people in voice; beyond that
  an SFU would be needed.
- **Who hears whom** (`voice/spatial.ts`, computed identically by everyone from the presence stream): a player in a
  floor's meeting room (standing inside it in walk mode, or after *Join meeting*) is in that room's channel;
  otherwise in their chosen mode. Proximity: same floor and closer than `proximityRadius` (default 8 m), full volume
  up to 1.5 m then fading quadratically to 0 at the radius; parked players count at their parked spot. Global and
  meeting channels play at full volume. Senders only send their mic to players who can hear them (with 1 m of slack
  so listeners fade out instead of being cut off), so a far-away client never receives your voice.
- **Playback**: remote audio → `AnalyserNode` (speaking indicator) and `GainNode` (distance × your per-player
  volume, 0 when muted) → HRTF `PannerNode` at the speaker's avatar (proximity in walk mode) → the output device
  (`AudioContext.setSinkId`). Chrome only feeds remote WebRTC audio into Web Audio while a (muted) media element
  plays it, so each peer also has one.
- **Mic**: off by default and never turned on by Agent HQ; modes *off*, *on* and *push-to-talk* (`V`, ignored in
  inputs and terminals). Turning it off stops the capture (the browser's indicator goes away).
- **Screen sharing**: `screen_share_start {floorId, peerId}` claims the floor's meeting-room screen (one sharer at a
  time; refused otherwise), `screen_share_stop` ends it (the sharer, or the boss for anyone's). The sharer's tab
  sends the capture only to players in that meeting, and stops sharing when it leaves the room, the capture ends or
  the share disappears. Receivers show it on the wall (a `THREE.VideoTexture` in 3D, a `<video>` skewed onto the wall in Pixel) and full size.
- **ICE**: `Settings.voice` holds the STUN URLs (default `stun:stun.l.google.com:19302`), an optional TURN URL and
  username, and whether a TURN credential is stored. The credential lives in the office database only and reaches
  players through `get_ice_servers`, which only players can call. Players behind symmetric NATs need TURN.
- **Meeting room layout** (`layout.ts → meetingRoom`): the strip below the boss room against the left wall (6 m wide,
  up to 7 m deep, with its own front partition when the floor is deeper). Its back is the boss room's glass, the
  right side a partition with a door next to the spawn point. The wall screen hangs on the outer wall facing +X; the
  long table runs from the screen towards the partition, where `whiteboardAnchor` keeps a 1.2 to 2.4 m stretch of
  wall clear, facing the screen. `MeetingRoom` takes a `whiteboard` node and mounts it at that anchor (a group named
  `whiteboard-anchor`): `OfficeScene` passes a wall `<WhiteboardStand>` sized to the anchor, at spot
  `meeting:<floorId>`, with a thin collider for its frame and tray. Like the partitions, it is hidden in the overview
  (find the board in Menu → Whiteboards there).
  The partitions and the outer wall behind the screen take the floor's wall finish (solid even with the glass finish),
  and the left wall has no windows there. Decorate mode may furnish the room's corners but keeps its door, the space
  in front of the screen and of the whiteboard, and the screen's stretch of wall clear (`decor/placement.ts`).
- **Balcony layout** (`layout.ts → balconyFront`, `balconyLayout`): the deck runs along the front wall, 0.5 m in from
  each end (in front of the meeting room too), at least 45% as deep as the floor (5 to 7 m) and deeper when the crew
  needs more rows. The front wall is glass only right of the meeting room's partition, with a 1.6 m sliding door
  near its left end (it slides open when the first-person camera comes near). Outside: a walkway along the glass, an
  aisle from the door to the railing, hot desks on both sides of it (nearest first, more rows when a row is full),
  the crew smoking along the railing on both sides of the aisle, which stays open (more lines when it's long), and
  benches on the free ends. Repo agents walk along the aisles (`balconyRoute`). In walk mode the player's bounds
  reach the railing and `balconyColliders` adds the front wall (with the door gap), the railing, the balcony's
  furniture and the idle smokers; decorate mode keeps the inside of the door clear.
- **Electron**: `setupMedia` in `apps/desktop/main.cjs` grants microphone-only `media` and `speaker-selection` to the
  office's own origin (asking macOS for microphone access when needed), and answers `getDisplayMedia` with the system
  picker where there is one (macOS 15+), otherwise a small menu of screens and windows with thumbnails.

## Known limits

- The WebSocket endpoint has no TLS of its own. Use a tunnel or reverse proxy with HTTPS for anything beyond a
  trusted LAN. Browsers only allow the microphone and screen capture on HTTPS or `localhost`: teammates opening a
  plain `http://host:4317` invite can listen to voice but need HTTPS to talk or share their screen.
- Voice is a full mesh: about 8 people in voice at once. Players behind strict NATs need a TURN server, and players in
  voice together can see each other's IP addresses.
- Remote runners need a reachable git `origin` (or a `--repo` mapping) for each project they work on.
- If the host process is killed abruptly (not closed), agent Claude Code processes can outlive it.
- Codex support is built against `scripts/fake-codex.mjs`: its JSONL event shapes, and Claude Code's limit messages,
  are not verified against the real tools. There is no Gemini provider.
- The OpenAI-compatible provider only runs agents on the host's machine, and keeps its conversation in memory only.
- Workflow runs have no stop button, and schedules missed while the host was off are skipped.
- The Pixel view walks by clicking only: no WASD, and no camera flight into the monitor (the terminal opens at once).
  The 3D views are still shipped next to it and share its floor plan (`office3d/layout.ts`), decorate rules and presence.
- An SSH port forward to the host looks local, so the browser folder dialog would open on the host's screen. Tunnels
  and proxies that add forwarding headers are refused.
