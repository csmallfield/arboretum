/*
 * editor/graph/diagnosticIndex.ts — the project's diagnostics, filed under
 * what the editor shows: per conversation (its content and layout files),
 * per node (badges on the canvas, inline in the inspector), per scenario,
 * and conversation-level ones (the header strip).
 *
 * A diagnostic names its file and a JSON path (nodes[3].variants[0].when,
 * scenarios[1].seen[0]); the node or scenario is read from the path's first
 * segment. Cached per diagnostics array (the Workspace returns the same
 * array until something changes).
 */

import type { Diagnostic, Project } from '@/bdf4'

export interface DiagnosticIndex {
  /** conversation address → every diagnostic in its content or layout file */
  byConversation: Map<string, Diagnostic[]>
  /** node uid → its diagnostics */
  byNode: Map<string, Diagnostic[]>
  /** scenario uid → its diagnostics */
  byScenario: Map<string, Diagnostic[]>
  /** conversation address → diagnostics about the conversation as a whole (no node) */
  conversationLevel: Map<string, Diagnostic[]>
  /** file path → its diagnostics */
  byFile: Map<string, Diagnostic[]>
}

const cache = new WeakMap<Diagnostic[], DiagnosticIndex>()

const push = <V,>(m: Map<string, V[]>, k: string, v: V) => { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]) }

export function indexDiagnostics(project: Project, diagnostics: Diagnostic[]): DiagnosticIndex {
  const hit = cache.get(diagnostics)
  if (hit) return hit
  const files = new Map<string, { address: string; layout: boolean; nodes: string[]; scenarios: string[] }>()
  for (const c of project.conversations) {
    files.set(c.path, { address: c.address, layout: false, nodes: c.file.nodes.map(n => n.uid), scenarios: [] })
    if (c.layoutPath) files.set(c.layoutPath, { address: c.address, layout: true, nodes: [], scenarios: (c.layout?.scenarios ?? []).map(s => s.uid) })
  }
  const idx: DiagnosticIndex = { byConversation: new Map(), byNode: new Map(), byScenario: new Map(), conversationLevel: new Map(), byFile: new Map() }
  for (const d of diagnostics) {
    push(idx.byFile, d.file, d)
    const f = files.get(d.file)
    if (!f) continue
    push(idx.byConversation, f.address, d)
    const node = /^nodes\[(\d+)\]/.exec(d.path ?? '')
    const scenario = /^scenarios\[(\d+)\]/.exec(d.path ?? '')
    const position = /^positions\.(\S+)$/.exec(d.path ?? '')
    if (node && f.nodes[Number(node[1])]) push(idx.byNode, f.nodes[Number(node[1])], d)
    else if (scenario && f.scenarios[Number(scenario[1])]) push(idx.byScenario, f.scenarios[Number(scenario[1])], d)
    else if (position) push(idx.conversationLevel, f.address, d)
    else push(idx.conversationLevel, f.address, d)
  }
  cache.set(diagnostics, idx)
  return idx
}

/** The worst severity in a list, for a badge colour. */
export function worst(list: readonly Diagnostic[] | undefined): 'error' | 'warning' | 'info' | null {
  if (!list?.length) return null
  if (list.some(d => d.severity === 'error')) return 'error'
  if (list.some(d => d.severity === 'warning')) return 'warning'
  return 'info'
}
