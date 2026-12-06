/*
 * editor/persistence/example.ts — the built-in example project, Wayside.
 *
 * examples/wayside.bdf/ is embedded at build time (Vite's import.meta.glob
 * with ?raw), so the editor always has a project to open — on first launch,
 * when the browser cannot open folders, and from File ▸ Open example.
 */

const raw = import.meta.glob('../../../examples/wayside.bdf/**/*.json', { query: '?raw', import: 'default', eager: true }) as Record<string, string>

const PREFIX = '../../../examples/wayside.bdf/'

/** Wayside's files: project-relative path → text. */
export function exampleFiles(): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, text] of Object.entries(raw)) out[k.slice(PREFIX.length)] = text
  return out
}

export const EXAMPLE_NAME = 'wayside.bdf'
