/*
 * site/gen/diagnostics.ts — the diagnostics catalog page's data, from the
 * library itself so the page cannot drift: every code of CATALOG with its
 * severity and description, and the quick fixes the editor offers for it,
 * found by opening each negative fixture (examples/negative/, one broken
 * project per code) in a ProjectDoc and asking the editor's own fixesFor().
 * Loaded by scripts/site-build.mjs through Vite (it is TypeScript).
 */

import { CATALOG, QUICK_FIX_CODES } from '@/bdf4'
import { ProjectDoc } from '@/editor/doc/ProjectDoc'
import { fixesFor } from '@/editor/doc/edits'

export interface DiagnosticRow { code: string; severity: string; description: string; fixes: string[] }

/** `fixtures`: folder → (path → text) for every negative case. */
export function diagnosticRows(fixtures: Record<string, Record<string, string>>): DiagnosticRow[] {
  const fixes = new Map<string, Set<string>>()
  for (const texts of Object.values(fixtures)) {
    let doc: ProjectDoc
    try { doc = ProjectDoc.fromTexts(texts) } catch { continue }
    for (const d of doc.diagnostics) {
      if (!QUICK_FIX_CODES.has(d.code)) continue
      for (const f of fixesFor(doc, d)) {
        const label = f.label.replace(/"[^"]*"/g, '"…"').replace(/with \S+$/, 'with <entity>')
        if (!fixes.has(d.code)) fixes.set(d.code, new Set())
        fixes.get(d.code)!.add(label)
      }
    }
  }
  return Object.entries(CATALOG).map(([code, e]) => ({ code, severity: e.severity, description: e.description, fixes: [...(fixes.get(code) ?? [])] }))
}
