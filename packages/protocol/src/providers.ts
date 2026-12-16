import type { AgentAdapterKind, PermissionMode } from './index.ts';

// What each provider can do. The host enforces it when a session starts and the web app shows it, so both read this table.
//
// Approvals, MCP tools and the terminal are Claude Code only. Codex runs `codex exec` and the OpenAI-compatible endpoint is a
// chat API: neither can stop to ask a player, so what they may do is fixed before the session starts, by `sessionMode`.

export interface ProviderInfo {
  label: string;
  /** How the backup notice names it. */
  short: string;
  /** Can ask a player to approve a tool call. */
  approvals: boolean;
  /** Can read and edit files and run commands in its workspace. */
  tools: boolean;
  /** Gets the HQ board and channel tools (list_tasks, hand_off_task, post_to_channel…). */
  mcp: boolean;
  /** Runs as a real terminal the player can open. */
  terminal: boolean;
  /** A later turn can continue the same conversation. */
  resume: boolean;
  /** The permission modes it can honor, from the strictest to the most open. */
  modes: PermissionMode[];
  /** What to tell a player about the mode it runs in. */
  modeNote: string;
}

export const PROVIDERS: Record<AgentAdapterKind, ProviderInfo> = {
  'claude-code': {
    label: 'Claude Code', short: 'Claude', approvals: true, tools: true, mcp: true, terminal: true, resume: true,
    modes: ['plan', 'manual', 'acceptEdits', 'auto', 'bypassPermissions'],
    modeNote: 'Asks for approval as its permissions say.',
  },
  codex: {
    label: 'Codex', short: 'Codex', approvals: false, tools: true, mcp: false, terminal: false, resume: true,
    modes: ['plan', 'acceptEdits', 'bypassPermissions'],
    modeNote: 'Cannot ask for approval: it runs read-only, or sandboxed to its workspace, or without limits, as its permissions say.',
  },
  'openai-compatible': {
    label: 'OpenAI-compatible', short: 'OpenAI-compatible', approvals: false, tools: false, mcp: false, terminal: false, resume: false,
    modes: ['plan'],
    modeNote: 'Chat only: it has no tools, so it cannot read files or run commands.',
  },
};

export const PROVIDER_KINDS = Object.keys(PROVIDERS) as AgentAdapterKind[];

export const isProvider = (value: unknown): value is AgentAdapterKind => typeof value === 'string' && value in PROVIDERS;

/** From the strictest to the most open: what "never more than asked" compares by. */
const OPENNESS: PermissionMode[] = ['plan', 'manual', 'acceptEdits', 'auto', 'bypassPermissions'];

/**
 * The mode a session of `kind` runs in when the agent asks for `wanted`: the same one when the provider honors it, otherwise
 * the most open mode it honors that is not more open than `wanted`. So a provider that cannot ask for approval never gets
 * more freedom than the agent had, and an agent that needed approvals for everything (`manual`) only reads.
 */
export function sessionMode(kind: AgentAdapterKind, wanted: PermissionMode): PermissionMode {
  const { modes } = PROVIDERS[kind];
  if (modes.includes(wanted)) return wanted;
  const limit = OPENNESS.indexOf(wanted);
  const within = modes.filter((m) => OPENNESS.indexOf(m) <= limit);
  return within.sort((a, b) => OPENNESS.indexOf(b) - OPENNESS.indexOf(a))[0] ?? modes[0];
}
