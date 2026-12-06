/*
 * components/ProblemsPanel/navigate.ts — go to where a diagnostic is.
 *
 * A diagnostic names a file and a JSON path. In a conversation's content
 * file the path's nodes[i] picks the node; in its layout file scenarios[i]
 * picks the scenario; a schema, entities or rules path's first two segments
 * name the declaration (variables["stats.wits"], entities.marta, rules.x),
 * which opens in the inspector.
 */

import type { Diagnostic, Project } from '@/bdf4'
import { useViewStore, type SchemaSection } from '@/store/viewStore'

const SECTIONS: Record<string, SchemaSection> = { variables: 'variables', enums: 'enums', functions: 'functions', commands: 'commands', check_models: 'checkModels', types: 'types', tags: 'tags' }

/** The first two segments of a diagnostic path: section and key (quoted keys unquoted). */
function head(path: string): [string, string | undefined] {
  const m = /^([A-Za-z_]+)(?:\.([A-Za-z_][A-Za-z0-9_]*)|\[("(?:[^"\\]|\\.)*")\])?/.exec(path)
  if (!m) return [path, undefined]
  return [m[1], m[2] ?? (m[3] ? JSON.parse(m[3]) as string : undefined)]
}

export function navigateTo(d: Diagnostic, project: Project): void {
  const view = useViewStore.getState()
  for (const c of project.conversations) {
    if (d.file === c.path) {
      const i = /^nodes\[(\d+)\]/.exec(d.path ?? '')
      view.open(c.address, i ? c.file.nodes[Number(i[1])]?.uid : undefined)
      return
    }
    if (d.file === c.layoutPath) {
      const i = /^scenarios\[(\d+)\]/.exec(d.path ?? '')
      const s = i ? c.layout?.scenarios?.[Number(i[1])] : undefined
      view.open(c.address, s?.uid)
      if (s) view.inspect({ kind: 'scenario', address: c.address, uid: s.uid })
      return
    }
  }
  const [section, key] = head(d.path ?? '')
  if (key === undefined) return
  if (d.file.startsWith('schema/') && SECTIONS[section]) view.inspect({ kind: 'schema', section: SECTIONS[section], name: key })
  else if (d.file.startsWith('entities/') && section === 'entities') view.inspect({ kind: 'entity', id: key })
  else if (d.file.startsWith('rules/') && section === 'rules') view.inspect({ kind: 'rule', name: key })
}
