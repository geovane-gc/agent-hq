// Shared types for the Agent HQ wire protocol.
// The host server is the single source of truth: clients receive a snapshot on
// connect and then a stream of events. The local UI, remote players and
// remote runners (a member's machine executing that member's agents) all
// speak this protocol over one WebSocket endpoint.

export type ID = string;

// ---------------------------------------------------------------- people

/**
 * owner: the boss (owns the building, shown as "Boss"). manager: every other
 * player (stored as 'member' by older versions, migrated on load).
 */
export type UserRole = 'owner' | 'manager';

/**
 * A Claude login on a player's machine. Each player may connect several;
 * agents run on one of their owner's accounts. Only metadata travels over
 * the wire: credentials stay inside Claude Code on that machine.
 */
export interface ClaudeAccount {
  id: ID;
  userId: ID;
  label: string;
  /**
   * Claude Code config dir (CLAUDE_CONFIG_DIR) for this login, on the owner's
   * machine; relative paths are resolved against that runner's data dir.
   * null = the machine's default login.
   */
  configDir: string | null;
  email: string | null;
  /** e.g. "pro", "max" (from `claude auth status`). */
  plan: string | null;
  loggedIn: boolean;
  checkedAt: number;
}

/**
 * A report an agent delivered to a player's inbox (shown as e-mail on the
 * boss computer). Replying continues the conversation with that agent.
 */
export interface Mail {
  id: ID;
  /** Recipient: the player who invoked the agent. */
  toUserId: ID;
  fromAgentId: ID;
  subject: string;
  /** Markdown: the agent's final message for that run. */
  body: string;
  read: boolean;
  /** Earlier mail in the same conversation, if this is a follow-up. */
  inReplyTo: ID | null;
  createdAt: number;
}

export interface User {
  id: ID;
  name: string;
  role: UserRole;
  color: string;
  /** How this player's avatar looks to everyone else. */
  appearance: Appearance;
  online: boolean;
  /** A runner from this user is connected, so their agents can work. */
  runnerOnline: boolean;
}

export interface Invite {
  id: ID;
  name: string;
  token: string;
  createdAt: number;
  usedBy: ID | null;
}

export interface Presence {
  userId: ID;
  floorId: ID | null;
  /** walk: at `position`; overview: parked (the boss at their desk, others by the elevator). */
  mode: 'walk' | 'overview';
  position: [number, number, number];
  rotation: number;
  ts: number;
}

// ---------------------------------------------------------------- world

export type BuildingKind = 'web' | 'desktop' | 'game' | 'custom';

export interface Building {
  id: ID;
  name: string;
  kind: BuildingKind;
  color: string;
  /** Exterior material (customization); missing on older saves = paint. */
  facade?: FacadeMaterial;
  /** Rooftop sign text; missing or empty = the company (office) name. */
  sign?: string | null;
  createdAt: number;
}

/** Options for each of these are listed in catalog.ts. */
export type FloorMaterial = 'wood' | 'wood_light' | 'wood_dark' | 'herringbone' | 'carpet' | 'carpet_gray' | 'concrete' | 'tiles' | 'checker' | 'terrazzo';

export interface FloorTheme {
  floor: FloorMaterial;
  /** Wall finish; `wallColor` tints it (glass ignores it). */
  wall: WallFinish;
  wallColor: string;
  accentColor: string;
  /** Light color and intensity in the room, and the time of day outside. */
  lighting: LightingPreset;
  /** What the windows look out on. */
  view: WindowView;
  plants: boolean;
  lounge: boolean;
}

export interface Floor {
  id: ID;
  buildingId: ID;
  name: string;
  level: number;
  /** Number of workstations; "expanding the office" raises it. */
  desks: number;
  theme: FloorTheme;
  /**
   * The backup model: when an agent's provider hits its limit or cannot be reached, its turn is retried on this one.
   * null = off (the default). Applies to every hired agent of the floor.
   */
  backup: AgentAdapterKind | null;
  createdAt: number;
}

export interface Project {
  id: ID;
  name: string;
  repoPath: string;
  /** `origin` URL, used by remote runners to clone the project. */
  remoteUrl: string | null;
  floorId: ID;
  /** True when repoPath is a git repo with at least one commit; enables worktrees. */
  git: boolean;
  /** https://github.com/<owner>/<repo>; required for new projects (null on legacy ones). */
  githubUrl: string | null;
  createdAt: number;
}

// ---------------------------------------------------------------- agents

/**
 * Where an agent's brain comes from. What each provider can do (approvals, tools, a terminal) is in providers.ts.
 * `openai-compatible` is any server speaking the chat completions API (Ollama, LM Studio, vLLM, a hosted one), set up in settings.
 */
export type AgentAdapterKind = 'claude-code' | 'codex' | 'openai-compatible';

/** Mirrors Claude Code's --permission-mode choices that make sense for agents. */
export type PermissionMode = 'manual' | 'acceptEdits' | 'auto' | 'bypassPermissions' | 'plan';

/** `offline`: the agent's owner has no runner connected. */
export type AgentStatus = 'idle' | 'working' | 'awaiting_approval' | 'error' | 'offline';

export interface Appearance {
  skin: string;
  hair: string;
  shirt: string;
  hairStyle: 'short' | 'long' | 'bun' | 'bald';
}

/** staff: hired by a player, has a desk. repo: defined in the project's .claude/agents, lives on the balcony. */
export type AgentKind = 'staff' | 'repo';

/** Where a repo agent is right now (drives its behaviour in the office). */
export type RepoAgentLocation = 'balcony' | 'to_desk' | 'desk' | 'to_balcony';

export interface RepoAgentInfo {
  projectId: ID;
  /** Name passed to `claude --agent`: the `name` in the agent file's frontmatter (usually its file name without .md). */
  agentName: string;
  description: string;
  /** No edit/write tools in its definition: runs directly in the repo instead of a worktree. */
  readOnly: boolean;
  location: RepoAgentLocation;
  /** Hot desk index while working (null on the balcony). */
  deskIndex: number | null;
  /** Player who invoked the current run; reports go to their inbox. */
  invokedBy: ID | null;
}

export interface Agent {
  id: ID;
  /** Defaults to 'staff'. Repo agents can't be fired and only work when invoked. */
  kind: AgentKind;
  /** Set when kind === 'repo'. */
  repo: RepoAgentInfo | null;
  /** Claude account this agent runs on (one of ownerId's accounts); null = owner's default login. */
  accountId: ID | null;
  name: string;
  role: string;
  /** The agent's own provider. While `backupUntil` is in the future it works on its floor's backup instead. */
  adapter: AgentAdapterKind;
  /** When the agent's provider failed and its floor's backup took over, until when (ms): after that the provider is tried again. */
  backupUntil: number | null;
  /** A model of `adapter` (a Claude model for Claude Code); null = the provider's default. */
  model: string | null;
  /** Extra instructions appended to the adapter's default system prompt. */
  instructions: string;
  permissionMode: PermissionMode;
  /** Coordinators can create and assign board tasks through the HQ MCP tools. */
  isManager: boolean;
  /** Ids of integrations (MCP servers) from settings this agent may use. */
  integrations: ID[];
  floorId: ID;
  /** Whose machine and Claude subscription run this agent. */
  ownerId: ID;
  appearance: Appearance;
  status: AgentStatus;
  /** What the agent is doing right now, e.g. "Editing src/app.ts". */
  activity: string | null;
  currentTaskId: ID | null;
  /** A Claude Code session is running for this agent (its terminal can be opened). */
  live: boolean;
  xp: number;
  createdAt: number;
}

export type TaskStatus = 'todo' | 'in_progress' | 'review' | 'done' | 'failed';

export interface Task {
  id: ID;
  projectId: ID;
  title: string;
  description: string;
  status: TaskStatus;
  assigneeId: ID | null;
  /** Adapter session id so follow-ups can resume the same conversation. */
  sessionId: string | null;
  /** The provider that session belongs to: another provider cannot resume it. null = Claude Code, before providers existed. */
  sessionAdapter: AgentAdapterKind | null;
  branch: string | null;
  worktreePath: string | null;
  /** User or agent id. */
  createdBy: ID;
  createdAt: number;
  updatedAt: number;
}

export interface Approval {
  id: ID;
  agentId: ID;
  taskId: ID | null;
  toolName: string;
  input: unknown;
  description: string | null;
  /** Whether the adapter offered an "always allow" variant. */
  canAlwaysAllow: boolean;
  createdAt: number;
}

export type TranscriptKind =
  | 'user'
  | 'text'
  | 'thinking'
  | 'tool_use'
  | 'tool_result'
  | 'system'
  | 'error'
  | 'result';

export interface TranscriptEntry {
  id: number;
  agentId: ID;
  taskId: ID | null;
  kind: TranscriptKind;
  text: string;
  meta: Record<string, unknown> | null;
  ts: number;
}

// ---------------------------------------------------------------- integrations

/** An MCP server agents can be given. `config` is a Claude Code mcpServers entry. */
export interface Integration {
  id: ID;
  name: string;
  description: string;
  /** What the user must install or run first. */
  setup: string;
  config: Record<string, unknown>;
}

// ---------------------------------------------------------------- usage

export interface UsageTotals {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  /** Equivalent API cost as reported by the adapter. Not a charge on subscriptions. */
  costUsd: number;
  turns: number;
}

export interface UsageReport {
  total: UsageTotals;
  byAgent: Array<{ agentId: ID; name: string; totals: UsageTotals }>;
  byProject: Array<{ projectId: ID; name: string; totals: UsageTotals }>;
  byDay: Array<{ day: string; totals: UsageTotals }>;
}

export interface RateLimitWindow {
  utilization: number;
  resetsAt: number;
}

/** Subscription utilization as reported by Claude Code (per user's own plan). */
export interface RateLimits {
  fiveHour: RateLimitWindow | null;
  sevenDay: RateLimitWindow | null;
  updatedAt: number;
}

export interface Settings {
  maxAgents: number;
  /** auto: idle agents pull unassigned tasks from their floor's projects. */
  dispatchMode: 'auto' | 'manual';
  gamification: boolean;
  integrations: Integration[];
  /**
   * approval: taking over another player's agent needs that player's OK
   * (a TakeoverRequest). free: anyone may take over right away.
   */
  takeoverPolicy: 'approval' | 'free';
  /** Voice chat and screen sharing (WebRTC). Change it with set_voice_settings, not update_settings. */
  voice: VoiceSettings;
  /** The OpenAI-compatible endpoint agents of that provider talk to. Change it with set_endpoint, not update_settings. */
  endpoint: EndpointSettings | null;
}

/** The key never leaves the host: clients only learn that there is one. */
export interface EndpointSettings {
  /** Without the `/chat/completions` part, e.g. `http://localhost:11434/v1`. */
  baseUrl: string;
  model: string;
  hasKey: boolean;
}

/** Whether a provider can run on the host's machine right now. */
export interface ProviderStatus {
  kind: AgentAdapterKind;
  ready: boolean;
  version: string | null;
  /** Why it is not ready (not installed, no endpoint set up yet…). */
  problem: string | null;
}

/** Why a turn failed in a way another provider may fix. */
export type ProviderFailure = 'limit' | 'unreachable';

/** What drafting an agent from a one-line description produced, for the player to review before hiring. */
export interface AgentDraft {
  /** null: the draft has no suggestion (the form picks a random name). */
  name: string | null;
  role: string;
  instructions: string;
  adapter: AgentAdapterKind;
  /** claude: the host's Claude wrote it. basic: a plain template, because no model answered. */
  by: 'claude' | 'basic';
}

/**
 * A player asked to take over an agent running on someone else's account
 * (takeoverPolicy 'approval'). The player whose account runs the agent
 * approves or denies it; the requester may cancel it while it is pending.
 */
export interface TakeoverRequest {
  id: ID;
  agentId: ID;
  /** Who wants the work. */
  requesterId: ID;
  /** Whose account runs the agent now: the one who decides. */
  ownerId: ID;
  /** Requester's account to continue on (null = their default login). */
  accountId: ID | null;
  status: 'pending' | 'approved' | 'denied' | 'cancelled';
  createdAt: number;
}

export interface Snapshot extends TycoonSnapshot, PlayerMailSnapshot, MediaSnapshot, DecorSnapshot, ChannelSnapshot, WorkflowSnapshot {
  you: User;
  users: User[];
  /** Everyone's connected Claude accounts (metadata only). */
  accounts: ClaudeAccount[];
  /** Your inbox only. */
  mail: Mail[];
  buildings: Building[];
  floors: Floor[];
  projects: Project[];
  agents: Agent[];
  tasks: Task[];
  approvals: Approval[];
  settings: Settings;
  /** Your own subscription meters (each player has their own). */
  rateLimits: RateLimits | null;
  presence: Presence[];
  /** Pending takeover requests (everyone sees them; only the agent's owner decides). */
  takeovers: TakeoverRequest[];
  terminalAvailable: boolean;
  /** Which providers can run on the host's machine. */
  providers: ProviderStatus[];
}

// ---------------------------------------------------------------- events (server -> client)

export type ServerEvent =
  | { type: 'building'; building: Building }
  | { type: 'building_removed'; id: ID }
  | { type: 'floor'; floor: Floor }
  | { type: 'floor_removed'; id: ID }
  | { type: 'project'; project: Project }
  | { type: 'project_removed'; id: ID }
  | { type: 'agent'; agent: Agent }
  | { type: 'agent_removed'; id: ID }
  | { type: 'task'; task: Task }
  | { type: 'task_removed'; id: ID }
  | { type: 'approval'; approval: Approval }
  | { type: 'approval_resolved'; id: ID }
  | { type: 'transcript'; entry: TranscriptEntry }
  | { type: 'settings'; settings: Settings }
  | { type: 'providers'; providers: ProviderStatus[] }
  | { type: 'rate_limits'; userId: ID; rateLimits: RateLimits }
  | { type: 'user'; user: User }
  | { type: 'account'; account: ClaudeAccount }
  | { type: 'account_removed'; id: ID }
  /** A takeover request was created or decided (decided ones are followed by takeover_removed). */
  | { type: 'takeover'; takeover: TakeoverRequest }
  | { type: 'takeover_removed'; id: ID }
  /** Sent only to the recipient. */
  | { type: 'mail'; mail: Mail }
  /** Output of an account login terminal (`claude auth login`), sent to the account's owner. */
  | { type: 'account_login_output'; accountId: ID; data: string }
  | { type: 'presence'; presence: Presence }
  | { type: 'presence_left'; userId: ID }
  | { type: 'terminal_output'; data: string }
  | { type: 'terminal_exit'; code: number | null }
  /** Raw output of an agent's Claude Code terminal; sent to clients that opened it. */
  | { type: 'agent_terminal_output'; agentId: ID; data: string }
  | TycoonEvent
  | WhiteboardEvent
  | PlayerMailEvent
  | MediaEvent
  | DecorEvent
  | ChannelEvent
  | WorkflowEvent;

// ---------------------------------------------------------------- commands (client -> server)

type AgentEditable = 'name' | 'role' | 'adapter' | 'model' | 'instructions' | 'permissionMode' | 'floorId' | 'isManager' | 'integrations' | 'appearance';

export interface Commands extends HostCommands, WhiteboardCommands, PlayerMailCommands, MediaCommands, DecorCommands, ChannelCommands, WorkflowCommands {
  create_building: { args: { name: string; kind: BuildingKind; color?: string }; result: Building };
  update_building: { args: { id: ID; patch: Partial<Pick<Building, 'name' | 'kind' | 'color' | 'facade' | 'sign'>> }; result: Building };
  remove_building: { args: { id: ID }; result: null };
  create_floor: { args: { buildingId: ID; name: string }; result: Floor };
  update_floor: { args: { id: ID; patch: Partial<Pick<Floor, 'name' | 'desks' | 'theme' | 'backup'>> }; result: Floor };
  remove_floor: { args: { id: ID }; result: null };
  /**
   * The folder must be a git repo whose origin is on GitHub, unless
   * `createGithubRepo` is set: then the host creates that GitHub repo
   * (needs a GitHub token, see set_github_token), adds it as origin and pushes.
   */
  create_project: {
    args: {
      name: string;
      repoPath: string;
      floorId: ID;
      initGit?: boolean;
      createGithubRepo?: { name: string; private: boolean } | null;
    };
    result: Project;
  };
  /** Link a legacy project to GitHub (same rules as create_project). */
  link_project_github: { args: { id: ID; createGithubRepo?: { name: string; private: boolean } | null }; result: Project };
  /** Re-reads .claude/agents in the project and syncs its repo agents (balcony crew). */
  scan_repo_agents: { args: { projectId: ID }; result: Agent[] };
  /** Owner only. Stored on the host, never sent to clients; `gh auth token` or GITHUB_TOKEN are used when unset. */
  set_github_token: { args: { token: string | null }; result: { configured: boolean } };
  get_github_status: { args: Record<string, never>; result: { configured: boolean; source: 'gh' | 'env' | 'settings' | null; login: string | null } };
  remove_project: { args: { id: ID }; result: null };
  /**
   * Opens the system's folder chooser on the machine that runs your agents
   * (the host for the boss, only from a browser on the host itself; your
   * `join` runner for a teammate) and returns the chosen absolute path, or
   * null when cancelled. The desktop app uses its own dialog instead.
   */
  pick_folder: { args: { defaultPath?: string | null }; result: { path: string | null } };
  hire_agent: {
    args: {
      name: string;
      role: string;
      floorId: ID;
      /** Defaults to Claude Code. */
      adapter?: AgentAdapterKind;
      model?: string | null;
      instructions?: string;
      permissionMode?: PermissionMode;
      isManager?: boolean;
      integrations?: ID[];
      appearance?: Appearance;
    };
    result: Agent;
  };
  update_agent: { args: { id: ID; patch: Partial<Pick<Agent, AgentEditable>> }; result: Agent };
  fire_agent: { args: { id: ID }; result: null };
  create_task: {
    args: { projectId: ID; title: string; description: string; assigneeId?: ID | null };
    result: Task;
  };
  update_task: {
    args: { id: ID; patch: Partial<Pick<Task, 'title' | 'description' | 'status'>> };
    result: Task;
  };
  remove_task: { args: { id: ID }; result: null };
  assign_task: { args: { taskId: ID; agentId: ID }; result: Task };
  send_message: { args: { agentId: ID; text: string }; result: null };
  interrupt_agent: { args: { agentId: ID }; result: null };
  resolve_approval: {
    args: { id: ID; decision: 'allow' | 'deny'; always?: boolean; message?: string };
    result: null;
  };
  get_transcript: { args: { agentId: ID; limit?: number }; result: TranscriptEntry[] };
  // repo agents (balcony crew)
  /** Calls a repo agent to work on your account: it walks to a hot desk, runs, and mails you a report. */
  invoke_repo_agent: { args: { agentId: ID; prompt: string; accountId?: ID | null }; result: Agent };
  // inbox
  mark_mail_read: { args: { id: ID }; result: null };
  /** Continues the conversation with the mail's agent (it comes back to a desk if needed). */
  reply_mail: { args: { id: ID; text: string }; result: null };
  delete_mail: { args: { id: ID }; result: null };
  // Claude accounts
  /** Adds a new login slot on your machine and starts `claude auth login` for it (output via account_login_output). */
  add_account: { args: { label: string }; result: ClaudeAccount };
  account_login_input: { args: { accountId: ID; data: string }; result: null };
  /** Re-checks login status (email, plan) of your accounts. */
  refresh_accounts: { args: Record<string, never>; result: ClaudeAccount[] };
  /** Logs the account out on your machine and deletes its config dir; `warning` when that could not be done safely. */
  remove_account: { args: { id: ID }; result: { loggedOut: boolean; warning: string | null } };
  /** Which of your accounts an agent of yours runs on (applies from its next session). */
  set_agent_account: { args: { agentId: ID; accountId: ID | null }; result: Agent };
  /**
   * Moves an agent's work onto your machine and account: its current
   * task/branch (or its current run, for repo agents) continues in a new
   * session of yours, with a handoff summary. With takeoverPolicy 'approval'
   * it only files a request (`request`) for the agent's owner to decide.
   */
  take_over_agent: { args: { agentId: ID; accountId?: ID | null }; result: { agent: Agent; request: TakeoverRequest | null } };
  /** The agent's owner approves (the takeover runs) or denies a request. */
  respond_takeover: { args: { id: ID; approve: boolean }; result: null };
  /** The requester withdraws a pending request. */
  cancel_takeover: { args: { id: ID }; result: null };
  get_usage_report: { args: Record<string, never>; result: UsageReport };
  update_settings: { args: { patch: Partial<Settings> }; result: Settings };
  /**
   * Owner only. Sets up (or, with an empty `baseUrl`, removes) the OpenAI-compatible endpoint. `apiKey` is kept on the host:
   * undefined keeps the stored key, null or empty removes it.
   */
  set_endpoint: { args: { baseUrl: string; model: string; apiKey?: string | null }; result: EndpointSettings | null };
  /** Drafts an agent from a one-line description; nothing is hired until the player sends the reviewed draft to hire_agent. */
  draft_agent: { args: { prompt: string }; result: AgentDraft };
  // multiplayer
  update_profile: { args: { name?: string; color?: string; appearance?: Appearance }; result: User };
  create_invite: { args: { name: string }; result: Invite };
  list_invites: { args: Record<string, never>; result: Invite[] };
  revoke_invite: { args: { id: ID }; result: null };
  remove_member: { args: { id: ID }; result: null };
  presence: { args: { floorId: ID | null; mode: 'walk' | 'overview'; position: [number, number, number]; rotation: number }; result: null };
  // agent terminals: the real Claude Code TUI of each agent
  agent_terminal_open: {
    args: { agentId: ID; cols: number; rows: number };
    /** `interactive`: false when this agent runs in chat-only mode (no terminal support on its machine). */
    result: { history: string; interactive: boolean; canType: boolean };
  };
  agent_terminal_input: { args: { agentId: ID; data: string }; result: null };
  agent_terminal_resize: { args: { agentId: ID; cols: number; rows: number }; result: null };
  agent_terminal_close: { args: { agentId: ID }; result: null };
  // boss terminal (owner only)
  terminal_open: { args: { cols: number; rows: number }; result: { history: string } };
  terminal_input: { args: { data: string }; result: null };
  terminal_resize: { args: { cols: number; rows: number }; result: null };
}

export type CommandName = keyof Commands;

export interface ClientRequest<K extends CommandName = CommandName> {
  type: 'request';
  id: number;
  command: K;
  args: Commands[K]['args'];
}

export type ServerMessage =
  | { type: 'snapshot'; snapshot: Snapshot }
  | { type: 'event'; event: ServerEvent }
  | { type: 'reply'; id: number; ok: true; result: unknown }
  | { type: 'reply'; id: number; ok: false; error: string }
  | LobbyMessage;

// ---------------------------------------------------------------- runner protocol
// A runner executes agent sessions on its user's machine. The host sends it
// operations; it streams session events back. The host's own agents use an
// in-process runner with the same interface.

export interface RunnerStart {
  sessionKey: string;
  agent: Agent;
  /** null: a free conversation with the agent, outside any task. */
  task: Task | null;
  /** null with a null task: the agent's own scratch workspace. */
  project: Project | null;
  /** First message, or null to just open the session and wait for the user. */
  prompt: string | null;
  /** mcpServers entries from enabled integrations. */
  mcpServers: Record<string, unknown>;
  /** Credentials for the HQ MCP tools (board access) for this agent. */
  hq: { url: string; token: string; manager: boolean };
  /** Claude Code config dir of the account to run on (null = default login). */
  configDir: string | null;
  /** Run as this repo agent (`claude --agent <name>`). */
  repoAgentName: string | null;
  /**
   * What the session runs on right now: the agent's provider, or its floor's backup. `model` and `permissionMode` are the
   * ones that apply to that provider (a provider that cannot ask for approvals gets the mode that never needs one).
   */
  adapter: AgentAdapterKind;
  model: string | null;
  permissionMode: PermissionMode;
  /** For `openai-compatible`, and only on the host's own machine: the key never goes to a teammate's runner. */
  endpoint: { baseUrl: string; model: string; apiKey: string | null } | null;
}

export type RunnerOp =
  | { op: 'start'; start: RunnerStart }
  | { op: 'send'; sessionKey: string; text: string }
  | { op: 'interrupt'; sessionKey: string }
  | { op: 'permission'; sessionKey: string; requestId: string; allow: boolean; always?: boolean; message?: string }
  | { op: 'close'; sessionKey: string }
  | { op: 'pty_input'; sessionKey: string; data: string }
  | { op: 'pty_resize'; sessionKey: string; cols: number; rows: number }
  /** Answered with an `exit` runner_event on `requestKey` (error null = removed). */
  | { op: 'cleanup'; requestKey: string; project: Project; task: Task }
  /** Lists .claude/agents in the runner's checkout; answered with runner_reply. */
  | { op: 'scan_agents'; requestKey: string; project: Project }
  /** `claude auth status --json` for each config dir; answered with runner_reply. */
  | { op: 'account_status'; requestKey: string; configDirs: Array<string | null> }
  /**
   * Starts `claude auth login` in a PTY for that config dir; output via runner_event 'pty' on requestKey,
   * then 'exit'. Keystrokes and close use pty_input / close with sessionKey = requestKey.
   */
  | { op: 'account_login'; requestKey: string; configDir: string }
  /**
   * Logs an account out (`claude auth logout`, only when `claude auth status` in that dir
   * shows `email`) and deletes its config dir. Never the default login. Answered with runner_reply.
   */
  | { op: 'account_remove'; requestKey: string; configDir: string; email: string | null }
  /** Before a takeover: commit WIP on the task branch and push it if there is an origin; answered with runner_reply. */
  | { op: 'handoff'; requestKey: string; project: Project; task: Task }
  /** Shows the system's folder chooser on the runner's machine; answered with runner_reply (the path, or null when cancelled). */
  | { op: 'pick_folder'; requestKey: string; defaultPath: string | null };

export type RunnerSessionEvent =
  | { type: 'session'; sessionId: string; interactive: boolean }
  /** Terminal output (interactive sessions only). */
  | { type: 'pty'; data: string }
  /** The agent started working on a prompt (typed in the terminal or sent by Agent HQ). */
  | { type: 'turn_start'; prompt: string }
  /** The agent is blocked waiting for the user, e.g. a permission prompt in its terminal. */
  | { type: 'waiting'; reason: string }
  /** Work resumed after waiting. */
  | { type: 'resumed' }
  | { type: 'workspace'; branch: string | null; worktreePath: string | null }
  | { type: 'transcript'; kind: TranscriptKind; text: string; meta?: Record<string, unknown> }
  | { type: 'activity'; activity: string | null }
  | {
      type: 'permission_request';
      requestId: string;
      toolName: string;
      input: unknown;
      description: string | null;
      canAlwaysAllow: boolean;
    }
  | {
      type: 'turn_end';
      ok: boolean;
      interrupted: boolean;
      error: string | null;
      /** Set when `error` is a plan or rate limit, or the provider could not be reached. */
      failure?: ProviderFailure;
      usage: { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheCreationTokens: number; costUsd: number };
    }
  | { type: 'rate_limits'; rateLimits: RateLimits }
  | { type: 'exit'; code: number | null; error: string | null };

export type RunnerMessage =
  | { type: 'runner_event'; sessionKey: string; event: RunnerSessionEvent }
  | { type: 'runner_reply'; requestKey: string; ok: boolean; result: unknown; error: string | null }
  | { type: 'runner_hello'; claudeVersion: string | null };

export type HostToRunner = { type: 'runner_op'; op: RunnerOp };

// ================================================================ tycoon (phase 1): offices & economy
// Offices are separate saves on the host. The economy is a ledger of
// transactions per office: revenue for verified merged work, expenses for
// API-equivalent token costs and hiring fees. Amounts are USD.
// Hooked into the types above through `Snapshot extends TycoonSnapshot`,
// `ServerEvent | TycoonEvent`, `Commands extends HostCommands` and
// `ServerMessage | LobbyMessage`.

/** sandbox: a work tool, nothing gated, money is a scoreboard. career: tycoon progression. */
export type OfficeMode = 'sandbox' | 'career';

export interface OfficeInfo {
  id: ID;
  name: string;
  mode: OfficeMode;
  createdAt: number;
  lastOpenedAt: number;
}

export type LedgerKind =
  | 'starting_cash'
  /** Verified delivered work: a task branch merged into the project's default branch. */
  | 'revenue'
  /** Coordinator's cut for work it delegated (paid on top of the revenue). */
  | 'commission'
  /** Reserved for later bonuses (CI green, no revert within 7 days…). */
  | 'bonus'
  /** API-equivalent token cost, rolled up per day, agent and task. */
  | 'token_cost'
  | 'hiring_fee'
  /** Decorations and desk upgrades bought (negative) or sold back (positive): an investment, like hiring. */
  | 'furnishing'
  | 'adjustment';

/** Filter for get_ledger: one kind, or every income / every expense. */
export type LedgerFilter = LedgerKind | 'income' | 'expense';

export interface LedgerEntry {
  id: number;
  ts: number;
  kind: LedgerKind;
  /** Signed: positive is income, negative is an expense. */
  amount: number;
  description: string;
  agentId: ID | null;
  taskId: ID | null;
  projectId: ID | null;
  /** Cash right after this entry (null on live events). */
  balance: number | null;
}

export interface EconomySummary {
  mode: OfficeMode;
  cash: number;
  /** Revenue + commissions + bonuses. */
  revenue: number;
  /** API-equivalent token costs, as a positive number. */
  expenses: number;
  /** revenue − expenses. */
  profit: number;
  /** Hiring fees and furnishings paid so far (net of items sold): an investment, so it lowers cash but not profit. */
  invested: number;
  /** Income booked today (local time), counted against the daily cap. */
  earnedToday: number;
  dailyRevenueCap: number;
  /** One-time fee to hire an agent here (0 in sandbox). */
  hiringFee: number;
  /** Career: hiring needs enough cash. Sandbox: nothing is gated. */
  gated: boolean;
}

export interface TycoonSnapshot {
  /** The open office (save). */
  office: OfficeInfo | null;
  economy: EconomySummary | null;
}

/** A ledger entry was booked (or a rolled-up one updated); carries the new totals. */
export type TycoonEvent = { type: 'ledger'; entry: LedgerEntry; economy: EconomySummary };

/** Handled by the host itself (they also work when no office is open), not by an office's orchestrator. */
export interface HostCommands {
  /** Owner only. */
  list_offices: { args: Record<string, never>; result: { offices: OfficeInfo[]; currentId: ID | null } };
  /** Owner only. Creates a new save and switches the host to it; every client reconnects. */
  create_office: { args: { name: string; mode: OfficeMode }; result: OfficeInfo };
  /** Owner only. Switches the host to that save (just marks it as last opened if it already is the open one). */
  open_office: { args: { id: ID }; result: OfficeInfo };
  get_ledger: { args: { filter?: LedgerFilter | null; limit?: number }; result: { entries: LedgerEntry[]; economy: EconomySummary } };
  /** Fetches the projects' origins and pays any newly merged task branches. */
  check_deliveries: { args: Record<string, never>; result: { paid: number; economy: EconomySummary } };
}

export type HostCommandName = keyof HostCommands;

/** Sent to the owner instead of a snapshot while no office is open (fresh install). */
export interface LobbyMessage {
  type: 'lobby';
  offices: OfficeInfo[];
}

// ================================================================ whiteboards
// Collaborative drawing boards (Excalidraw) per office, separate from the
// task board. Boards are stored on the host; players who open one subscribe
// to its element changes and cursors. Elements are Excalidraw elements: the
// host only relies on `id`, `version`, `versionNonce` and `isDeleted`, and
// keeps whichever copy wins Excalidraw's reconciliation (higher version; on a
// tie, the lower versionNonce). Hooked into the types above through
// `Commands extends WhiteboardCommands` and `ServerEvent | WhiteboardEvent`.

export interface WhiteboardInfo {
  id: ID;
  name: string;
  createdBy: ID;
  createdAt: number;
  /** Last element change. */
  updatedAt: number;
  /**
   * Where the board hangs in the office, e.g. `floor:<floorId>` (the easel
   * by the task board) or a meeting room's wall. One board per spot; null =
   * only listed in the Whiteboards menu.
   */
  spot: string | null;
  /** Bumped whenever the thumbnail changes; 0 = none yet (fetch it with whiteboard_thumbnail). */
  thumbnailVersion: number;
  /** Players who have the board open right now. */
  viewers: ID[];
}

/** An Excalidraw element, opaque to the host apart from these fields. */
export interface WhiteboardElement {
  id: string;
  version: number;
  versionNonce: number;
  isDeleted?: boolean;
  [key: string]: unknown;
}

/** An Excalidraw binary file (a pasted image), stored on the host apart from the elements. */
export interface WhiteboardFile {
  id: string;
  mimeType: string;
  dataURL: string;
  created: number;
}

export interface WhiteboardPointer {
  x: number;
  y: number;
  tool: 'pointer' | 'laser';
}

export type WhiteboardEvent =
  | { type: 'whiteboard'; whiteboard: WhiteboardInfo }
  | { type: 'whiteboard_removed'; id: ID }
  /** Element changes another player made (only sent to players who have the board open). */
  | { type: 'whiteboard_elements'; boardId: ID; elements: WhiteboardElement[] }
  /** New files were stored for the board; fetch the ones you need with whiteboard_files. */
  | { type: 'whiteboard_files_added'; boardId: ID; fileIds: string[] }
  /** A player's cursor on the board; `peerId` tells apart several tabs of one player. null pointer = left. */
  | {
      type: 'whiteboard_cursor';
      boardId: ID;
      peerId: string;
      userId: ID;
      pointer: WhiteboardPointer | null;
      button: 'up' | 'down';
      selectedElementIds: string[];
    };

export interface WhiteboardCommands {
  whiteboard_list: { args: Record<string, never>; result: WhiteboardInfo[] };
  /** `spot`: hang it there right away (taking the spot from any other board). */
  whiteboard_create: { args: { name: string; spot?: string | null }; result: WhiteboardInfo };
  /** Renaming: its creator or the owner. Hanging (spot): anyone. */
  whiteboard_update: { args: { id: ID; patch: { name?: string; spot?: string | null } }; result: WhiteboardInfo };
  /** Its creator or the owner. */
  whiteboard_delete: { args: { id: ID }; result: null };
  /**
   * Subscribes this connection to the board's changes and cursors (until
   * whiteboard_close or disconnect). Returns every element (deleted ones too)
   * and the files the live elements use.
   */
  whiteboard_open: {
    args: { id: ID };
    result: { board: WhiteboardInfo; elements: WhiteboardElement[]; files: WhiteboardFile[]; peerId: string };
  };
  whiteboard_close: { args: { id: ID }; result: null };
  /**
   * Your element changes. The host keeps the winners, relays them to the
   * other viewers and answers with its own copy of the elements where it kept
   * another version than yours (`stale`), so you converge too.
   */
  whiteboard_push: { args: { id: ID; elements: WhiteboardElement[] }; result: { stale: WhiteboardElement[] } };
  whiteboard_cursor: {
    args: { id: ID; pointer: WhiteboardPointer | null; button: 'up' | 'down'; selectedElementIds?: string[] };
    result: null;
  };
  /** Stores pasted images (size limits apply); ids already stored are kept as they are. */
  whiteboard_add_files: { args: { id: ID; files: WhiteboardFile[] }; result: { stored: string[] } };
  whiteboard_files: { args: { id: ID; fileIds: string[] }; result: WhiteboardFile[] };
  /** A small PNG of the board (data URL) for its place in the office and the list; null clears it. */
  whiteboard_set_thumbnail: { args: { id: ID; dataUrl: string | null }; result: null };
  whiteboard_thumbnail: { args: { id: ID }; result: { version: number; dataUrl: string | null } };
}

export type WhiteboardCommandName = keyof WhiteboardCommands;

// ================================================================ player mail
// Players write each other e-mail from the office computers. Messages live in
// the office database on the host. Every participant has their own copy (read,
// archived, deleted), and the host only ever sends a message to its sender and
// recipients. Agent reports (`Mail` above) are shown in the same mail client.
// Hooked in through `Snapshot extends PlayerMailSnapshot`, `ServerEvent |
// PlayerMailEvent` and `Commands extends PlayerMailCommands`.

export type PlayerMailFolder = 'inbox' | 'sent' | 'archive';

/** One message, as one participant sees it. */
export interface PlayerMail {
  id: ID;
  /** Id of the conversation's first message. */
  threadId: ID;
  fromUserId: ID;
  toUserIds: ID[];
  subject: string;
  /** Plain text or light Markdown. */
  body: string;
  inReplyTo: ID | null;
  createdAt: number;
  /** Your copy: you sent it, or it was sent to you. */
  sent: boolean;
  received: boolean;
  read: boolean;
  archived: boolean;
}

/** A conversation in a folder listing: its latest message, without bodies. */
export interface PlayerMailThread {
  threadId: ID;
  /** The subject of its first message you can see. */
  subject: string;
  /** Latest message you can see in it; `body` is empty (see `snippet`). */
  latest: PlayerMail;
  snippet: string;
  /** Everyone who wrote or received a message in it (that you can see). */
  participantIds: ID[];
  count: number;
  unread: number;
}

export interface PlayerMailSnapshot {
  /** Only the count: folders and conversations are fetched on demand (list_player_mail, get_player_thread). */
  playerMail: { unread: number };
}

export type PlayerMailEvent =
  /** A message you sent or received. Only its participants get it. */
  | { type: 'player_mail'; mail: PlayerMail; unread: number }
  /** Your copies changed (read, archived or deleted), maybe from another tab. */
  | { type: 'player_mail_changed'; unread: number };

export interface PlayerMailCommands {
  /** Conversations in one of your folders, newest first. Page with `before` = the last thread's `latest.createdAt`. */
  list_player_mail: {
    args: { folder: PlayerMailFolder; query?: string; before?: number | null; limit?: number };
    result: { threads: PlayerMailThread[]; more: boolean };
  };
  /** Every message of a conversation you can see, oldest first. */
  get_player_thread: { args: { threadId: ID }; result: PlayerMail[] };
  /** To players of this office. A reply (`inReplyTo`) joins that conversation. */
  send_player_mail: { args: { to: ID[]; subject: string; body: string; inReplyTo?: ID | null }; result: PlayerMail };
  /** Marks a conversation read or unread, archives or unarchives it (your copy only). */
  update_player_mail: { args: { threadId: ID; read?: boolean; archived?: boolean }; result: null };
  /** Deletes one message (`id`) or the whole conversation from your mailbox; the others keep theirs. */
  delete_player_mail: { args: { threadId: ID; id?: ID | null }; result: null };
}

export type PlayerMailCommandName = keyof PlayerMailCommands;

// ================================================================ media: voice chat & meeting-room screen sharing
// Audio and video flow peer to peer between players' browsers (WebRTC, a full
// mesh); the host only relays signaling, addressed to one tab, and keeps the
// runtime state: who is in voice, in which mode, and who is sharing a screen in
// which floor's meeting room. Agents never take part. Hooked in through
// `Snapshot extends MediaSnapshot`, `ServerEvent | MediaEvent`,
// `Commands extends MediaCommands` and `Settings.voice`.

/** proximity: you hear players near your avatar on your floor. global: the company-wide channel. */
export type VoiceMode = 'proximity' | 'global';

export interface VoiceState {
  userId: ID;
  /** Random id of the player's browser tab; WebRTC signals are addressed to it. */
  peerId: string;
  mode: VoiceMode;
  /** The player's mic is live (transmitting) right now. */
  mic: boolean;
  /** Floor whose meeting the player joined from outside the room ("Join meeting"); null otherwise. */
  meeting: ID | null;
}

/** One active screen share per floor's meeting room. */
export interface ScreenShare {
  floorId: ID;
  userId: ID;
  peerId: string;
  startedAt: number;
}

export interface VoiceSettings {
  /** STUN servers (a public one by default). */
  stunUrls: string[];
  /** Optional TURN relay, needed by players behind strict NATs, e.g. "turn:turn.example.com:3478". */
  turnUrl: string | null;
  turnUsername: string | null;
  /** A TURN credential is stored on the host. It is never broadcast: players fetch it with get_ice_servers. */
  turnCredentialSet: boolean;
  /** Proximity chat: beyond this distance (meters) you can't hear someone. */
  proximityRadius: number;
}

export interface IceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export interface IceCandidate {
  candidate: string;
  sdpMid: string | null;
  sdpMLineIndex: number | null;
  usernameFragment?: string | null;
}

export type RtcSignal =
  | { kind: 'offer'; sdp: string }
  | { kind: 'answer'; sdp: string }
  | { kind: 'ice'; candidate: IceCandidate };

export interface MediaSnapshot {
  voice: VoiceState[];
  screenShares: ScreenShare[];
}

export type MediaEvent =
  | { type: 'voice_state'; voice: VoiceState }
  | { type: 'voice_left'; userId: ID }
  | { type: 'screen_share'; share: ScreenShare }
  | { type: 'screen_share_ended'; floorId: ID; userId: ID }
  /** Sent only to the addressed player; their tab with `toPeerId` handles it. */
  | { type: 'rtc_signal'; fromUserId: ID; fromPeerId: string; toPeerId: string; signal: RtcSignal };

export interface MediaCommands {
  /** Joins voice or updates your state. The mic is only live when the player turned it on. */
  voice_state: { args: { peerId: string; mode: VoiceMode; mic: boolean; meeting: ID | null }; result: VoiceState };
  /** Leaves voice (ignored if another tab of yours took over meanwhile) and stops your screen shares. */
  voice_leave: { args: { peerId: string }; result: null };
  /** Relays an offer, answer or ICE candidate to one tab of another player in voice. */
  rtc_signal: { args: { toUserId: ID; toPeerId: string; fromPeerId: string; signal: RtcSignal }; result: null };
  /** Claims the floor's meeting-room screen (one sharer at a time). */
  screen_share_start: { args: { floorId: ID; peerId: string }; result: ScreenShare };
  /** The sharer stops sharing; the boss may also stop anyone's share. */
  screen_share_stop: { args: { floorId: ID }; result: null };
  /** STUN/TURN servers for RTCPeerConnection, including the TURN credential (players only). */
  get_ice_servers: { args: Record<string, never>; result: { iceServers: IceServer[] } };
  /** Owner only. `turnCredential`: undefined keeps the stored one, null or '' clears it. */
  set_voice_settings: {
    args: { stunUrls?: string[]; turnUrl?: string | null; turnUsername?: string | null; turnCredential?: string | null; proximityRadius?: number };
    result: VoiceSettings;
  };
}

// ================================================================ office customization (decorate mode)
// Decorations placed per floor and desk setups per agent, persisted on the
// host in the office database. The catalog of items, desk options and room
// styles is data in ./catalog.ts. Hooked into the types above through
// `Snapshot extends DecorSnapshot`, `ServerEvent | DecorEvent`,
// `Commands extends DecorCommands` and the new FloorTheme / Building fields.

export type WallFinish = 'paint' | 'brick' | 'wood' | 'concrete' | 'glass';
export type LightingPreset = 'daylight' | 'warm' | 'cool' | 'evening' | 'night';
export type WindowView = 'city' | 'park' | 'sea';
export type FacadeMaterial = 'paint' | 'glass' | 'brick' | 'concrete' | 'wood';

/** A catalog item placed on a floor. */
export interface DecorItem {
  id: ID;
  floorId: ID;
  /** Catalog id (catalog.ts). */
  itemId: string;
  /** Center of its footprint on the floor plan (wall items: on the wall's surface). */
  x: number;
  z: number;
  /** Quarter turns around Y (0–3). Wall items always face into the room. */
  rotation: number;
  /** For tintable items; null = the catalog default. */
  color: string | null;
  /** What it cost (0 in sandbox), refunded when it is sold. */
  paid: number;
  createdAt: number;
}

export type DeskModel = 'classic' | 'walnut' | 'white' | 'black';
export type ChairModel = 'office' | 'gaming' | 'executive';
export type DeskItem = 'mug' | 'stationery' | 'plant' | 'lamp' | 'figure' | 'photo' | 'books';

export interface DeskStyle {
  desk: DeskModel;
  chair: ChairModel;
  monitors: 1 | 2 | 3;
  items: DeskItem[];
}

/** An upgraded desk; it belongs to the agent sitting at it. Other desks are BASIC_DESK. */
export interface DeskSetup {
  agentId: ID;
  style: DeskStyle;
  /** What the upgrades cost (0 in sandbox), refunded when downgraded or the agent leaves. */
  paid: number;
}

export interface DecorSnapshot {
  decor: DecorItem[];
  desks: DeskSetup[];
}

export type DecorEvent =
  | { type: 'decor'; item: DecorItem }
  | { type: 'decor_removed'; id: ID }
  | { type: 'desk_setup'; setup: DeskSetup }
  | { type: 'desk_setup_removed'; agentId: ID };

export interface DecorCommands {
  /**
   * Owner only. Buys (career: the catalog price, through the ledger) and
   * places an item. The client picks the id, so undo/redo can restore it.
   */
  place_decor: { args: { id: ID; floorId: ID; itemId: string; x: number; z: number; rotation: number; color?: string | null }; result: DecorItem };
  /** Owner only. Moves, turns or recolors an item (free). */
  update_decor: { args: { id: ID; patch: Partial<Pick<DecorItem, 'x' | 'z' | 'rotation' | 'color'>> }; result: DecorItem };
  /** Owner only. Sells an item back (refunds what it cost) and removes it. */
  remove_decor: { args: { id: ID }; result: null };
  /**
   * The boss or the agent's owner. Career: pays the difference in upgrade
   * value (or gets it back). null resets to the basic desk.
   */
  set_desk_style: { args: { agentId: ID; style: DeskStyle | null }; result: DeskSetup | null };
}

export type DecorCommandName = keyof DecorCommands;

// ================================================================ orchestration: channels
// Every floor has a channel where its players and agents talk. A player's
// `@Name` prompts that agent (a message with no mention goes to the floor's
// coordinator, if it has one); an agent that is busy keeps the prompt in its
// line and answers when it is free. Agents post to the channel and hand tasks
// to each other by name through the HQ MCP tools. Messages live in the office
// database; the snapshot carries each channel's latest ones. Hooked in through
// `Snapshot extends ChannelSnapshot`, `ServerEvent | ChannelEvent` and
// `Commands extends ChannelCommands`.

export interface Channel {
  id: ID;
  floorId: ID;
  /** Without the "#"; floors start with "launch". */
  name: string;
  createdAt: number;
}

export type ChannelAuthor = { kind: 'user' | 'agent'; id: ID } | { kind: 'system' };

/**
 * What a message announces beyond its text, so the channel can show it as an
 * event. Later orchestration features add their kinds here.
 */
export type ChannelNotice =
  | { kind: 'handoff'; fromAgentId: ID; toAgentId: ID }
  /** A workflow run's progress. `approval` carries the step (with `runId`, the gate's id) a player has to answer. */
  | { kind: 'workflow'; runId: ID; event: 'started' | 'finished' | 'stopped' }
  | { kind: 'workflow'; runId: ID; event: 'approval'; step: number }
  /** An agent's provider hit its limit (or was unreachable) and its floor's backup took the turn over. */
  | { kind: 'backup'; agentId: ID; from: AgentAdapterKind; to: AgentAdapterKind; reason: ProviderFailure };

/** queued: in the agent's line. working: the agent is answering. done/failed: its reply (or the failure) is posted. */
export type ChannelDeliveryStatus = 'queued' | 'working' | 'done' | 'failed';

/** One agent the message prompts, and where that prompt stands. */
export interface ChannelDelivery {
  agentId: ID;
  status: ChannelDeliveryStatus;
}

export interface ChannelMessage {
  id: ID;
  channelId: ID;
  author: ChannelAuthor;
  body: string;
  notice: ChannelNotice | null;
  /** Agents this message prompts, each with its own place in line; empty for plain chat. */
  deliveries: ChannelDelivery[];
  /** The message an agent's reply answers. */
  inReplyTo: ID | null;
  createdAt: number;
}

export interface ChannelSnapshot {
  channels: Channel[];
  /** The latest messages of every channel, oldest first. */
  channelMessages: ChannelMessage[];
}

export type ChannelEvent =
  | { type: 'channel'; channel: Channel }
  | { type: 'channel_removed'; id: ID }
  /** A new message, or an existing one whose deliveries changed. */
  | { type: 'channel_message'; message: ChannelMessage };

export interface ChannelCommands {
  /**
   * Players: posts to the channel (`channelId`). Agents: posts to their own
   * floor's channel; their text prompts nobody (use hand_off_task).
   */
  post_channel_message: { args: { channelId?: ID; text: string }; result: ChannelMessage };
  /** Agents only: gives a task to a teammate on the floor by name; it waits in their line when they are busy. */
  hand_off_task: { args: { to: string; task: string }; result: ChannelMessage };
}

// ================================================================ orchestration: workflows
// A floor's workflow is a name, a trigger and ordered steps. An agent step is
// a real board task for that agent (worktree, branch, review); an approval step
// waits for a player. A run starts the steps one after the other: a step starts
// when the one before is done (its task reached review or done), and the run
// reports in the floor's channel. Runs keep going across a host restart: they
// live in the office database and follow their tasks. Scheduled triggers fire
// while the host runs; a time that passes while it is off is not made up.
// Hooked in through `Snapshot extends WorkflowSnapshot`, `ServerEvent |
// WorkflowEvent` and `Commands extends WorkflowCommands`.

/** Times are `HH:MM` on the host's clock; `weekday` 0 is Sunday. Run now works for every trigger. */
export type WorkflowTrigger =
  | { kind: 'manual' }
  | { kind: 'daily'; time: string }
  | { kind: 'weekly'; weekday: number; time: string };

export type WorkflowStep =
  /** `title` and `prompt` become the board task's title and description. */
  | { kind: 'agent'; agentId: ID; title: string; prompt: string }
  /** The run waits here until the player it runs for approves; rejecting stops it. */
  | { kind: 'approval'; title: string };

/** What a player edits. */
export interface WorkflowInput {
  name: string;
  /** The floor's project every agent step's task belongs to. */
  projectId: ID;
  trigger: WorkflowTrigger;
  steps: WorkflowStep[];
}

export interface Workflow extends WorkflowInput {
  id: ID;
  floorId: ID;
  /** The player it runs for: its agents' Claude accounts do the work, and its scheduled runs and approvals are theirs. */
  ownerId: ID;
  createdAt: number;
}

/** queued: not reached yet (or its task waits in the agent's line). working: its task is out. waiting: needs a player's OK. */
export type WorkflowStepState = 'queued' | 'working' | 'waiting' | 'done';

export interface WorkflowRunStep {
  /** The step as it was when the run started; editing the workflow leaves runs alone. */
  step: WorkflowStep;
  state: WorkflowStepState;
  /** The board task of an agent step, once started. */
  taskId: ID | null;
}

export interface WorkflowRun {
  id: ID;
  workflowId: ID;
  floorId: ID;
  /** Where its tasks go, as the workflow had it when the run started. */
  projectId: ID;
  /** The workflow's name when the run started. */
  name: string;
  by: 'manual' | 'schedule';
  /** Who the run is for: the only player who may approve its approval steps. */
  userId: ID;
  status: 'running' | 'finished' | 'stopped';
  steps: WorkflowRunStep[];
  /** Why a stopped run stopped. */
  stopReason: string | null;
  startedAt: number;
  endedAt: number | null;
}

export interface WorkflowSnapshot {
  workflows: Workflow[];
  /** Each workflow's latest run, running or ended. */
  workflowRuns: WorkflowRun[];
}

export type WorkflowEvent =
  | { type: 'workflow'; workflow: Workflow }
  | { type: 'workflow_removed'; id: ID }
  /** A run started or moved along; it replaces the workflow's previous one. */
  | { type: 'workflow_run'; run: WorkflowRun };

export interface WorkflowCommands {
  create_workflow: { args: { floorId: ID; workflow: WorkflowInput }; result: Workflow };
  update_workflow: { args: { id: ID; workflow: WorkflowInput }; result: Workflow };
  remove_workflow: { args: { id: ID }; result: null };
  /** Runs it for you: every agent step must be an agent on your Claude account. */
  run_workflow: { args: { id: ID }; result: WorkflowRun };
  /** Only the player the run is for. `step` is the approval being answered, so a stale click answers nothing else. */
  resolve_workflow_approval: { args: { runId: ID; step: number; decision: 'approve' | 'reject' }; result: WorkflowRun };
}
