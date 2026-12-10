// The company's brain: brand-brain.md, and anything in a folder named
// "brain". When an agent reads one, its avatar walks to the Mother Tree and
// kneels there (apps/web/src/office3d/mothertree).

/** How long an agent counts as praying after a brain read; each new read extends it. */
export const PRAYER_MS = 6000;

/**
 * The file name, if this tool call reads the brain: Claude Code's Read tool
 * on brand-brain.md (anywhere) or on a file inside a "brain" folder. Reads
 * through the shell (`cat brand-brain.md`) aren't recognized.
 */
export function brainRead(tool: unknown, input: unknown): string | null {
  if (tool !== 'Read' || !input || typeof input !== 'object') return null;
  const file = (input as { file_path?: unknown }).file_path;
  if (typeof file !== 'string' || !file) return null;
  const parts = file.split(/[\\/]+/).filter(Boolean);
  const name = parts[parts.length - 1] ?? '';
  if (name.toLowerCase() === 'brand-brain.md') return name;
  if (parts.slice(0, -1).some((p) => p.toLowerCase() === 'brain')) return name;
  return null;
}
