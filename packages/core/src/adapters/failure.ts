import type { ProviderFailure } from '@agent-hq/protocol';

// What a provider's error text says about whether another provider could do the turn: a plan or rate limit, or no way
// to reach it. Anything else (a bad key, a wrong model, the agent's own mistake) is not fixed by switching.

const LIMIT = /usage limit|limit reached|hit your .{0,30}limit|rate.?limit|too many requests|insufficient_quota|exceeded your .{0,20}quota|quota|credit balance is too low|\b429\b/i;
const UNREACHABLE = /ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNRESET|EHOSTUNREACH|fetch failed|could not reach|connection (refused|reset|closed)|service unavailable|overloaded|stream disconnected|socket hang up|\b50[234]\b|timed out/i;

/** For error text from a provider's API or CLI. */
export function classifyFailure(error: string): ProviderFailure | undefined {
  if (LIMIT.test(error)) return 'limit';
  if (UNREACHABLE.test(error)) return 'unreachable';
  return undefined;
}

/** For an HTTP status the provider answered with. */
export function failureOfStatus(status: number, body: string): ProviderFailure | undefined {
  if (status === 429 || status === 402) return 'limit';
  if (status === 502 || status === 503 || status === 504) return 'unreachable';
  return status >= 400 && status < 500 ? undefined : classifyFailure(body);
}

/**
 * Claude Code says a plan limit as the turn's last message ("5-hour limit reached ∙ resets 3pm"). It is prose, so only a
 * short message that starts like that counts: an agent talking about limits must not trigger a switch.
 */
export function claudeLimitMessage(text: string): boolean {
  const t = text.trim();
  return t.length <= 200 && /^(claude ai usage limit reached|(5-hour|session|weekly|7-day|usage|opus|sonnet)( [a-z]+)? limit reached|you['’]ve hit your (5-hour|session|weekly|7-day|usage)( [a-z]+)? limit)/i.test(t);
}
