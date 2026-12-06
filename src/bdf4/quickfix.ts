/*
 * bdf4/quickfix.ts — the edits that fix a diagnostic, where the fix is
 * unambiguous.
 *
 * A fix is offered only when there is one obviously right edit; anything
 * that needs a decision (which node a dangling reference should point at,
 * what a misspelt name meant) is left to the author. Each fix is a set of
 * file changes over the files as parsed values — the raw files, so an object
 * the loader dropped (a case without a uid) can still be repaired — applied
 * by the editor as one undo step.
 *
 *   struct.missing_member "uid"   generate the uid (kind from where it sits)
 *   uid.duplicate                 a fresh uid for the repeated line, row, board
 *                                 item or scenario (never a node or conversation:
 *                                 routing names those)
 *   flow.missing_next             add an End and wire the open port to it
 *   flow.soft_lock                add an End as the Choice's otherwise
 *   flow.no_default_case          add a default case wired to a new End
 *   struct.unknown_member         remove the member
 *   action.wait_ignored           remove `wait`
 *   layout.unknown_uid            remove the stale layout entry
 *   format.not_canonical          rewrite the file in canonical form
 *   scenario.no_partner           name the partner, when exactly one entity has its type
 */

import type { Diagnostic } from './diagnostics'
import { FORMAT, VERSION } from './files'
import type { Project } from './model'
import { partnerType } from './model'
import { getAt, parsePath, setAt, type PathKey } from './paths'
import type { ConversationFile, LayoutFile, Node, Position } from './types'
import type { UidKind } from './uid'

/** The codes a quick fix may exist for (a cheap test before computing one). */
export const QUICK_FIX_CODES: ReadonlySet<string> = new Set([
  'struct.missing_member', 'uid.duplicate', 'struct.unknown_member', 'action.wait_ignored', 'layout.unknown_uid',
  'format.not_canonical', 'flow.missing_next', 'flow.soft_lock', 'flow.no_default_case', 'scenario.no_partner',
])

export interface QuickFix {
  label: string
  /** path → new value (null deletes) */
  changes: Record<string, unknown | null>
  /** a node the fix created, for the editor to select */
  created?: string
}

export interface QuickFixContext {
  gen: (kind: UidKind) => string
  /** where to put a node created beside `fromUid` (the editor knows node sizes); default: 340 to the right of it */
  place?: (fromUid: string, portPath: string) => Position | undefined
}

/** The uid kind of the object at a path of a file of `fileKind`. */
function uidKindAt(path: readonly PathKey[], raw: unknown, layout: boolean): UidKind | undefined {
  if (path.length === 0) return layout ? undefined : 'c'
  const last = path[path.length - 2]
  if (typeof path[path.length - 1] !== 'number') return undefined
  switch (last) {
    case 'nodes': return 'n'
    case 'variants': return 'l'
    case 'options': return (raw as object | undefined) && Object.hasOwn(raw as object, 'include') ? 'k' : 'l'
    case 'cases': return 'k'
    case 'backdrops': case 'notes': return 'b'
    case 'scenarios': return 's'
    default: return undefined
  }
}

export function quickFixes(project: Project, files: Readonly<Record<string, unknown>>, d: Diagnostic, ctx: QuickFixContext): QuickFix[] {
  if (!QUICK_FIX_CODES.has(d.code)) return []
  const raw = files[d.file]
  if (raw === undefined) return []
  const path = d.path ?? ''
  const keys = parsePath(path)
  const one = (label: string, value: unknown, created?: string): QuickFix[] => [{ label, changes: { [d.file]: value }, ...(created ? { created } : {}) }]
  const layoutFile = d.file.endsWith('.layout.json')

  switch (d.code) {
    case 'struct.missing_member': {
      if (!d.message.includes('"uid"')) return []
      const obj = getAt(raw, keys)
      const kind = uidKindAt(keys, obj, layoutFile)
      return kind ? one('Generate the missing uid', setAt(raw, [...keys, 'uid'], ctx.gen(kind))) : []
    }
    case 'uid.duplicate': {
      const at = keys.slice(0, -1)
      const kind = uidKindAt(at, getAt(raw, at), layoutFile)
      if (!kind || kind === 'n' || kind === 'c') return []
      return one('Give this one a fresh uid', setAt(raw, keys, ctx.gen(kind)))
    }
    case 'struct.unknown_member':
      return one(`Remove "${String(keys[keys.length - 1])}"`, setAt(raw, keys, undefined))
    case 'action.wait_ignored':
      return one('Remove "wait"', setAt(raw, keys, undefined))
    case 'layout.unknown_uid':
      return one('Remove the stale entry', setAt(raw, keys, undefined))
    case 'format.not_canonical':
      return one('Reformat the file', structuredClone(raw))
    case 'flow.missing_next': case 'flow.soft_lock': case 'flow.no_default_case':
      return endFix(project, files, d, keys, ctx)
    case 'scenario.no_partner': {
      const conv = files[d.file.replace(/\.layout\.json$/, '.conv.json')] as ConversationFile | undefined
      const type = conv ? partnerType(project, conv) : null
      const ids = [...project.entities.entries].filter(([, e]) => e.decl.type === type).map(([id]) => id)
      return ids.length === 1 ? one(`Play it with ${ids[0]}`, setAt(raw, [...keys, 'partner'], ids[0])) : []
    }
    default:
      return []
  }
}

/** Add an End and route the open port (or the Choice's otherwise, or a new default case) to it. */
function endFix(project: Project, files: Readonly<Record<string, unknown>>, d: Diagnostic, keys: PathKey[], ctx: QuickFixContext): QuickFix[] {
  const conv = files[d.file] as ConversationFile
  if (!Array.isArray(conv?.nodes) || keys[0] !== 'nodes' || typeof keys[1] !== 'number') return []
  const from = conv.nodes[keys[1]] as Node | undefined
  if (!from) return []
  const end: Node = { uid: ctx.gen('n'), type: 'end' }
  let next: ConversationFile
  let label: string
  let portPath: string
  if (d.code === 'flow.missing_next') {
    next = setAt(conv, keys, end.uid)
    portPath = keys.slice(2).join('.')
    label = 'End here'
  } else if (d.code === 'flow.soft_lock') {
    next = setAt(conv, [...keys.slice(0, 2), 'otherwise'], end.uid)
    portPath = 'otherwise'
    label = 'Add an otherwise that ends'
  } else {
    if (from.type !== 'select') return []
    next = setAt(conv, [...keys.slice(0, 2), 'cases'], [...from.cases, { uid: ctx.gen('k'), next: end.uid }])
    portPath = `cases.${from.cases.length}`
    label = 'Add a default case that ends'
  }
  next = { ...next, nodes: [...next.nodes, end] }
  const changes: Record<string, unknown | null> = { [d.file]: next }
  // place the End beside its source in the layout
  const lp = d.file.replace(/\.conv\.json$/, '.layout.json')
  const layout = (files[lp] as LayoutFile | undefined) ?? { format: FORMAT, version: VERSION }
  const src = project.index.conversationByUid.get(conv.uid)?.layout?.positions?.[from.uid] ?? layout.positions?.[from.uid]
  const at = ctx.place?.(from.uid, portPath) ?? (src ? { x: src.x + 340, y: src.y } : undefined)
  if (at) changes[lp] = { ...layout, positions: { ...layout.positions, [end.uid]: { x: Math.round(at.x), y: Math.round(at.y) } } }
  return [{ label, changes, created: end.uid }]
}
