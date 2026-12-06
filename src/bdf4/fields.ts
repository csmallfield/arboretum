/*
 * bdf4/fields.ts — what an editor field holding an expression or a text
 * must know: the scope it is checked in, the type it must have, and its
 * diagnostics while the author types.
 *
 * The validator checks every site of a saved file (validate-conversation.ts);
 * an editor checks ONE field as it is typed, before anything is written. Both
 * must agree, so the expected type of a site is derived here from the same
 * declarations: a `when` is bool, a Check's input and difficulty are numbers,
 * a `set`'s value has the target's type, a command argument its declared
 * type, a Call's argument the target's param or role type, a handed partner
 * the target's partner type.
 *
 * fieldScope() is the scope of the member at a path of a conversation file
 * (the dispatch block has no roles or params; the node a Call continues to
 * may read `result`).
 */

import type { LocalDiag } from './diagnostics'
import { conversationScopes, partnerType, type Project } from './model'
import { getAt } from './paths'
import { assignable, isNumeric, resolveName, tyName, tyOf, type Scope, type Ty } from './scope'
import { checkText } from './text'
import { argType } from './ty'
import { checkExpr } from './typecheck'
import type { Action, ConversationFile, Node } from './types'

export type Expected =
  | { k: 'bool' }
  | { k: 'number' }
  | { k: 'type'; ty: Ty }
  | { k: 'any' }

const NODE_RE = /^nodes\[(\d+)\]/

/** The scope the member at `path` of a conversation file is checked in. */
export function fieldScope(project: Pick<Project, 'schema' | 'entities' | 'index'>, conv: ConversationFile, path: string): Scope {
  const scopes = conversationScopes(project, conv)
  if (path.startsWith('dispatch')) return scopes.dispatch
  const m = NODE_RE.exec(path)
  const node = m ? conv.nodes[Number(m[1])] : undefined
  return node ? scopes.node(node) : scopes.base
}

/** The type the expression at `path` must have. */
export function expectedAt(project: Pick<Project, 'schema' | 'entities' | 'index'>, conv: ConversationFile, path: string): Expected {
  if (/(^|\.)when$/.test(path)) return { k: 'bool' }
  if (/^nodes\[\d+\]\.(input|difficulty)$/.test(path)) return { k: 'number' }
  const scope = fieldScope(project, conv, path)
  const to = /^(.*\.do\[\d+\])\.to$/.exec(path)
  if (to) {
    const action = getAt(conv, to[1]) as Action | undefined
    const r = action?.set ? resolveName(action.set, scope) : undefined
    return r && r.k !== 'error' ? { k: 'type', ty: r.type } : { k: 'any' }
  }
  const cmdArg = /^(.*\.do\[\d+\])\.args\.(\w+)$/.exec(path)
  if (cmdArg) {
    const action = getAt(conv, cmdArg[1]) as Action | undefined
    const t = argType(project.schema.commands.get(action?.cmd ?? '')?.decl.args, cmdArg[2])
    return t ? { k: 'type', ty: tyOf(t, project.schema) } : { k: 'any' }
  }
  const callArg = /^(nodes\[\d+\])\.args\.(\w+)$/.exec(path)
  const partner = /^(nodes\[\d+\])\.partner$/.exec(path)
  if (callArg || partner) {
    const node = getAt(conv, (callArg ?? partner)![1]) as Node | undefined
    const target = node && (node.type === 'call' || node.type === 'jump') ? project.index.conversationByAddress.get(node.target)?.file : undefined
    if (!target) return { k: 'any' }
    if (partner) {
      const p = partnerType(project, target)
      return p ? { k: 'type', ty: { k: 'ref', entityType: p } } : { k: 'any' }
    }
    const name = callArg![2]
    const decl = target.params?.[name]?.type ?? target.roles?.[name]
    return decl ? { k: 'type', ty: tyOf(decl, project.schema) } : { k: 'any' }
  }
  return { k: 'any' }
}

/** A human name for an expected type ("bool", "a number", "int", "a Character"). */
export function describeExpected(e: Expected): string {
  switch (e.k) {
    case 'bool': return 'bool'
    case 'number': return 'a number'
    case 'any': return 'any value'
    case 'type': return e.ty.k === 'ref' ? `a ${e.ty.entityType}` : tyName(e.ty)
  }
}

export interface FieldCheck {
  /** problems with spans inside the source */
  diagnostics: LocalDiag[]
  /** the source parses (syntax only): the field may be written to the file */
  parses: boolean
  /** the expression's type, when it is known */
  type?: Ty
}

/** Check an expression field: syntax, names, types, and the type the site expects. */
export function checkExprField(src: string, scope: Scope, expected: Expected): FieldCheck {
  const r = checkExpr(src, scope)
  const parses = r.expr !== undefined
  const diagnostics = [...r.diagnostics]
  const t = r.type
  if (parses && t.k !== 'unknown') {
    const whole = { start: 0, end: src.length }
    if (expected.k === 'bool' && t.k !== 'bool') diagnostics.push({ code: 'type.not_bool', message: `must be bool, found ${tyName(t)}`, span: whole })
    if (expected.k === 'number' && !isNumeric(t)) diagnostics.push({ code: 'type.mismatch', message: `must be a number, found ${tyName(t)}`, span: whole })
    if (expected.k === 'type' && !assignable(expected.ty, t)) diagnostics.push({ code: 'type.mismatch', message: `must be ${describeExpected(expected)}, found ${tyName(t)}`, span: whole })
  }
  return { diagnostics, parses, ...(parses ? { type: t } : {}) }
}

/** Check a line text: braces, placeholder syntax, names and types. */
export function checkTextField(src: string, scope: Scope): FieldCheck {
  const r = checkText(src, scope)
  const syntax = r.diagnostics.some(d => d.code === 'text.unbalanced' || d.code === 'text.syntax' || d.code === 'text.missing_other' || d.code === 'expr.syntax' || d.code === 'expr.assignment')
  return { diagnostics: r.diagnostics, parses: !syntax }
}
