/*
 * bdf4/nodekit.ts — new nodes, rows and actions with sensible defaults, and
 * row reordering: what an editor creates when the author asks for "a Line"
 * or "another option".
 *
 * Every default is a structurally sound value (the loader accepts it
 * without dropping anything); what is still to be filled in shows as an
 * ordinary diagnostic — an empty text, an open port, a Call with no target
 * yet — never as a broken file.
 *
 *   line     one empty variant with a fresh line uid; spoken by the partner
 *            when the conversation declares one that can speak, else its
 *            first speaking role, else the player
 *   choice   two empty options
 *   select   pick first: one conditional case (when true) and a default case
 *   check    the first declared check model; its outcomes are open ports
 *   do       no actions (flow.empty_do until one is added)
 *   call     no target yet (the editor opens its target picker at once)
 *   jump     likewise
 *   end      no result
 */

import type { Project } from './model'
import { partnerType, roleTypes } from './model'
import { parseTypeName } from './scope'
import type { Action, Case, ConversationFile, ConversationKind, Node, NodeType, Option, TypeName, Variant } from './types'
import type { UidKind } from './uid'

export type Gen = (kind: UidKind) => string

/** Who a new Line is spoken by in this conversation (see the header). */
export function defaultSpeaker(project: Pick<Project, 'schema' | 'entities'>, conv: ConversationFile): string {
  const speaks = (type: string | null | undefined) => !!type && project.schema.types.get(type)?.decl.speaks === true
  if (speaks(partnerType(project, conv))) return 'partner'
  for (const [role, type] of roleTypes(project, conv)) if (speaks(type)) return role
  return 'pc'
}

export function newVariant(gen: Gen, text = ''): Variant {
  return { uid: gen('l'), text }
}

export function newOption(gen: Gen, text = ''): Option {
  return { uid: gen('l'), text }
}

export function newCase(gen: Gen, when?: string): Case {
  return { uid: gen('k'), ...(when !== undefined ? { when } : {}) }
}

/** A new node of `type` (see the header for each type's defaults). */
export function newNode(type: NodeType, project: Pick<Project, 'schema' | 'entities'>, conv: ConversationFile, gen: Gen): Node {
  const uid = gen('n')
  switch (type) {
    case 'line': return { uid, type, speaker: defaultSpeaker(project, conv), variants: [newVariant(gen)] }
    case 'choice': return { uid, type, options: [newOption(gen), newOption(gen)] }
    case 'select': return { uid, type, cases: [newCase(gen, 'true'), newCase(gen)] }
    case 'check': {
      const model = [...project.schema.checkModels.keys()].sort()[0] ?? 'model'
      return { uid, type, model, input: '0', difficulty: '0' }
    }
    case 'do': return { uid, type, do: [] }
    case 'call': return { uid, type, target: '' }
    case 'jump': return { uid, type, target: '' }
    case 'end': return { uid, type }
  }
}

/** A literal of a type, as expression source: what a new argument or assignment starts with. */
export function literalFor(type: TypeName, project: Pick<Project, 'schema' | 'entities'>): string {
  const t = parseTypeName(type, project.schema)
  switch (t?.k) {
    case 'bool': return 'true'
    case 'int': return '0'
    case 'float': return '0.0'
    case 'string': return "''"
    case 'enum': return `${t.name}.${project.schema.enums.get(t.name)?.decl.members[0] ?? ''}`
    case 'ref': {
      if (project.entities.player && project.entities.entries.get(project.entities.player)?.decl.type === t.entityType) return 'pc'
      return [...project.entities.entries].filter(([, e]) => e.decl.type === t.entityType).map(([id]) => id).sort()[0] ?? 'pc'
    }
    default: return '0'
  }
}

/** A `set` action on the first writable variable, or a `cmd` action on the first command (whichever is asked). */
export function newAction(kind: 'set' | 'cmd', project: Pick<Project, 'schema' | 'entities'>, name?: string): Action {
  if (kind === 'cmd') {
    const cmd = name ?? [...project.schema.commands.keys()].sort()[0] ?? 'command'
    return { cmd, ...commandArgs(cmd, project) }
  }
  const variable = name ?? [...project.schema.variables].filter(([, v]) => (v.decl.owner ?? 'dialogue') === 'dialogue' || v.decl.access === 'read_write').map(([n]) => n).sort()[0] ?? 'variable'
  const type = project.schema.variables.get(variable)?.decl.type
  return { set: variable, to: type ? literalFor(type, project) : 'true' }
}

/** One argument per declared parameter of a command, each a literal of its type. */
export function commandArgs(cmd: string, project: Pick<Project, 'schema' | 'entities'>): { args?: Record<string, string> } {
  const args = Object.fromEntries((project.schema.commands.get(cmd)?.decl.args ?? []).map(a => [a.name, literalFor(a.type, project)]))
  return Object.keys(args).length ? { args } : {}
}

/** A copy of `list` with the element at `from` moved to `to` (indexes clamped). */
export function moveRow<T>(list: readonly T[], from: number, to: number): T[] {
  const out = [...list]
  if (from < 0 || from >= out.length) return out
  const [item] = out.splice(from, 1)
  out.splice(Math.max(0, Math.min(out.length, to)), 0, item)
  return out
}

/** What in the graph a kind does not allow (an empty list: the change is fine). */
export function kindBlockers(f: ConversationFile, kind: ConversationKind): string[] {
  const out: string[] = []
  if ((kind === 'topic' || kind === 'logic') && f.dispatch) out.push(`a ${kind} is never dispatched: remove the dispatch block`)
  if (kind === 'logic') {
    const content = f.nodes.filter(n => n.type === 'line' || n.type === 'choice').length
    if (content) out.push(`a logic graph has no content: ${content} Line/Choice node${content === 1 ? '' : 's'}`)
  }
  if (kind === 'bark') {
    const choices = f.nodes.filter(n => n.type === 'choice').length
    if (choices) out.push(`a bark cannot present a Choice (${choices})`)
  }
  return out
}

