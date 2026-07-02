/*
 * lib/setEffect.ts — the Set node's structured operation.
 *
 * A Set node's mutation is still stored in the universal `effect` string (the
 * engine contract). This module gives that string a structured face —
 * (variable, operator, operand) — that the inspector edits, plus filtering of
 * operators by the target variable's type. Serialization is canonical; parsing
 * recognizes what serialize() emits and falls back to null for anything hand-
 * authored (so the inspector can offer a raw editor instead).
 */
import type { VarType } from '@/types/model'

export type SetOperator =
  | 'set' | 'add' | 'sub' | 'mul' | 'div' | 'mod' | 'toggle' | 'prepend' | 'append'

export interface SetOpMeta {
  id: SetOperator
  label: string
  symbol: string
  types: VarType[]
  hasOperand: boolean
}

/** Operator catalogue with the variable types each applies to. */
export const SET_OPERATORS: SetOpMeta[] = [
  { id: 'set',     label: 'Set',       symbol: '=',  types: ['bool', 'int', 'float', 'string', 'enum'], hasOperand: true },
  { id: 'add',     label: 'Add',       symbol: '+=', types: ['int', 'float'], hasOperand: true },
  { id: 'sub',     label: 'Subtract',  symbol: '-=', types: ['int', 'float'], hasOperand: true },
  { id: 'mul',     label: 'Multiply',  symbol: '*=', types: ['int', 'float'], hasOperand: true },
  { id: 'div',     label: 'Divide',    symbol: '/=', types: ['int', 'float'], hasOperand: true },
  { id: 'mod',     label: 'Modulate',  symbol: '%=', types: ['int', 'float'], hasOperand: true },
  { id: 'toggle',  label: 'Toggle',    symbol: '↔',  types: ['bool'], hasOperand: false },
  { id: 'prepend', label: 'Prepend',   symbol: '‹+', types: ['string'], hasOperand: true },
  { id: 'append',  label: 'Append',    symbol: '+›', types: ['string'], hasOperand: true },
]

const OP_BY_ID = Object.fromEntries(SET_OPERATORS.map(o => [o.id, o])) as Record<SetOperator, SetOpMeta>

/** Operators valid for a variable type. Unknown type → permissive (all). */
export function operatorsForType(type: VarType | undefined): SetOpMeta[] {
  if (!type) return SET_OPERATORS
  return SET_OPERATORS.filter(o => o.types.includes(type))
}

export function operatorMeta(id: SetOperator): SetOpMeta { return OP_BY_ID[id] }

export interface SetOp {
  variable: string
  operator: SetOperator
  /** operand exactly as it appears in the effect: a literal (quoted for
   *  strings/enums) or a bare variable reference. Empty for toggle. */
  operand: string
}

/** Assemble the canonical effect string for a structured op. */
export function serializeSetEffect(op: SetOp): string {
  const v = op.variable
  const r = op.operand
  switch (op.operator) {
    case 'set':     return `${v} = ${r}`
    case 'add':     return `${v} += ${r}`
    case 'sub':     return `${v} -= ${r}`
    case 'mul':     return `${v} *= ${r}`
    case 'div':     return `${v} /= ${r}`
    case 'mod':     return `${v} %= ${r}`
    case 'toggle':  return `${v} = not ${v}`
    case 'prepend': return `${v} = ${r} + ${v}`
    case 'append':  return `${v} = ${v} + ${r}`
  }
}

function esc(s: string): string { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') }

/** Recognize a canonical Set effect; null for anything else (raw fallback). */
export function parseSetEffect(effect: string | null | undefined): SetOp | null {
  if (!effect) return null
  const s = effect.trim()
  const compound = /^([A-Za-z_][\w.]*)\s*(\+=|-=|\*=|\/=|%=)\s*(.*)$/.exec(s)
  if (compound) {
    const map: Record<string, SetOperator> = { '+=': 'add', '-=': 'sub', '*=': 'mul', '/=': 'div', '%=': 'mod' }
    return { variable: compound[1], operator: map[compound[2]], operand: compound[3].trim() }
  }
  const simple = /^([A-Za-z_][\w.]*)\s*=\s*(.*)$/.exec(s)
  if (simple) {
    const v = simple[1]; const rhs = simple[2].trim()
    if (new RegExp(`^not\\s+${esc(v)}$`).test(rhs)) return { variable: v, operator: 'toggle', operand: '' }
    const pre = new RegExp(`^(.+?)\\s*\\+\\s*${esc(v)}$`).exec(rhs)
    if (pre && pre[1].trim() !== v) return { variable: v, operator: 'prepend', operand: pre[1].trim() }
    const app = new RegExp(`^${esc(v)}\\s*\\+\\s*(.+)$`).exec(rhs)
    if (app) return { variable: v, operator: 'append', operand: app[1].trim() }
    return { variable: v, operator: 'set', operand: rhs }
  }
  return null
}

/* ---- operand literal helpers (editor side) ---- */

/** Is this operand a bare reference to one of the known variable names? */
export function isVarRef(operand: string, knownNames: Set<string>): boolean {
  return knownNames.has(operand.trim())
}

/** Format a raw literal value (as typed by the user) into operand syntax. */
export function formatLiteral(type: VarType | undefined, raw: string): string {
  if (type === 'string' || type === 'enum') return `'${raw.replace(/'/g, "\\'")}'`
  if (type === 'bool') return raw === 'true' ? 'true' : 'false'
  return raw.trim()   // numbers / unknown pass through
}

/** Strip operand syntax back to a display value for the literal input. */
export function displayLiteral(operand: string): string {
  const q = /^'(.*)'$/.exec(operand.trim())
  return q ? q[1].replace(/\\'/g, "'") : operand.trim()
}
