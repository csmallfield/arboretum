/*
 * bdf4/compile.ts — compile checked expressions and texts into the pack's
 * compiled form (compiled.ts, spec §10.3.1). Authoring side: it runs inside
 * buildPack, after validation, so every input parses and type-checks.
 *
 * What compiling decides, so a runtime never has to:
 *
 *   - every name's kind (scope.ts resolveName, the type checker's rule):
 *     enum member (with its index), dialogue or game variable, per-entity
 *     variable (dialogue or game) or entity field of an entity, the entity
 *     itself, param, result, check-model local;
 *   - every entity head's kind: role, entity-id literal, pc, partner, a
 *     ref-typed param — in the
 *     order scope.ts entityHeadType tries them;
 *   - seen()/count(): the memory mode of the conversation that owns the uid;
 *   - operators from the static types the type checker recorded: int or
 *     float arithmetic, string concatenation, number or enum ordering;
 *   - a compound assignment `x op= e` becomes `x = x op e`, so a pack only
 *     has plain assignments.
 *
 * With `debug`, root expressions and texts keep their source as `src`.
 */

import type { CEntity, CExpr, CRoot, CTarget, CText, CTextPart, Memory, NumType } from './compiled'
import type { Expr } from './expr'
import { resolveName, type Resolution, type Scope, type Ty } from './scope'
import { checkText, type TextPart } from './text'
import { checkExpr, type CheckResult } from './typecheck'
import type { SetOp } from './types'

export interface CompileEnv {
  scope: Scope
  /** the memory mode of the conversation owning a node or line uid */
  memoryOf(uid: string): Memory
  debug: boolean
}

/** A build bug: compile only ever sees validated input. */
class CompileError extends Error {}

function fail(message: string): never {
  throw new CompileError(message)
}

export function compileExpression(src: string, env: CompileEnv): CRoot {
  const r = checkExpr(src, env.scope)
  if (!r.expr || r.diagnostics.length > 0) fail(`cannot compile "${src}": ${r.diagnostics.map(d => d.message).join('; ')}`)
  const root: CRoot = new Compiler(r, env).node(r.expr)
  return env.debug ? { ...root, src } : root
}

/** A set action: its target, and its value with a compound operator spelled out. */
export function compileAssignment(target: string, op: SetOp, to: string, env: CompileEnv): { set: CTarget; to: CRoot } {
  const r = resolveName(target, env.scope)
  const set = targetOf(r, env.scope) ?? fail(`"${target}" is not a writable variable`)
  const value = compileExpression(to, env)
  if (op === '=') return { set, to: value }
  const { src, ...v } = value
  const targetType = r.k === 'error' ? undefined : r.type
  const valueType = checkExpr(to, env.scope).type
  let combined: CExpr
  if (op === '+=' && targetType?.k === 'string') combined = { k: 'concat', a: set, b: v }
  else {
    const k = ({ '+=': 'add', '-=': 'sub', '*=': 'mul', '/=': 'div' } as const)[op]
    combined = { k, type: targetType?.k === 'float' || valueType.k === 'float' ? 'float' : 'int', a: set, b: v }
  }
  return { set, to: src !== undefined ? { ...combined, src: `${target} ${op} ${src}` } : combined }
}

/** A Line speaker, or any entity head. */
export function compileActor(head: string, scope: Scope): CEntity {
  if (scope.roles.has(head)) return { k: 'role', name: head }
  if (scope.entities.entries.has(head)) return { k: 'entity', id: head }
  if (head === 'pc') return { k: 'pc' }
  if (head === 'partner') return { k: 'partner' }
  if (scope.params.get(head)?.k === 'ref') return { k: 'param', name: head }
  return fail(`"${head}" is not an entity`)
}

export function compileText(src: string, env: CompileEnv): CText {
  const r = checkText(src, env.scope)
  if (r.diagnostics.length > 0) fail(`cannot compile text "${src}": ${r.diagnostics.map(d => d.message).join('; ')}`)
  const parts = (ps: readonly TextPart[]): CTextPart[] => ps.map((p): CTextPart => {
    switch (p.k) {
      case 'literal': return { k: 'lit', v: p.text }
      case 'number': return { k: 'hash' }
      case 'value': return { k: 'value', e: placeholder(p) }
      // exact plural keys are normalised (=01 → =1), so a runtime looks them up as `=` + the printed number
      default: {
        // a map, so written in ascending key order like every pack map (§10.3); looked up, never iterated
        const cases = p.cases.map(c => [c.key.startsWith('=') ? `=${Number(c.key.slice(1))}` : c.key, parts(c.parts)] as const)
        return { k: p.k, e: placeholder(p), cases: Object.fromEntries(cases.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) }
      }
    }
  })
  const placeholder = (p: TextPart): CExpr => {
    const check = r.checks.get(p) ?? fail('unchecked placeholder')
    return new Compiler(check, env).node(check.expr!)
  }
  const text: CText = { parts: parts(r.parts) }
  return env.debug ? { ...text, src } : text
}

function targetOf(r: Resolution, scope: Scope): CTarget | undefined {
  if (r.k === 'variable' && r.writable) return { k: r.decl.owner === 'game' ? 'game' : 'var', name: r.name }
  if (r.k === 'entity_variable' && r.writable) return { k: r.decl.owner === 'game' ? 'entity_game' : 'entity_var', of: compileActor(r.entity, scope), name: r.variable }
  return undefined
}

class Compiler {
  private readonly r: CheckResult
  private readonly env: CompileEnv
  constructor(r: CheckResult, env: CompileEnv) {
    this.r = r
    this.env = env
  }

  private type(e: Expr): Ty {
    return this.r.types.get(e) ?? fail('untyped sub-expression')
  }

  private num(e: Expr): NumType {
    const t = this.type(e)
    return t.k === 'int' ? 'int' : t.k === 'float' ? 'float' : fail(`not a number: ${t.k}`)
  }

  node(e: Expr): CExpr {
    switch (e.k) {
      case 'number': return e.int ? { k: 'int', v: e.value } : { k: 'float', v: e.value }
      case 'string': return { k: 'str', v: e.value }
      case 'bool': return { k: 'bool', v: e.value }
      case 'name': return this.name(this.r.names.get(e) ?? fail(`unresolved "${e.name}"`))
      case 'call': {
        if (e.callee === 'seen' || e.callee === 'count') {
          const a = e.args[0]
          if (a?.k !== 'name') return fail(`${e.callee}() needs a uid`)
          return { k: e.callee, uid: a.name, memory: this.env.memoryOf(a.name) }
        }
        if (e.callee === 'random') return e.args.length === 0 ? { k: 'random' } : { k: 'random_int', min: this.node(e.args[0]), max: this.node(e.args[1]) }
        const args = e.args.map(a => this.node(a))
        if (this.env.scope.schema.functions.has(e.callee)) return { k: 'call', fn: e.callee, args }
        if (this.env.scope.schema.rules.has(e.callee)) return { k: 'rule', name: e.callee, args }
        return fail(`unknown function or rule "${e.callee}"`)
      }
      case 'unary':
        return e.op === 'not' ? { k: 'not', a: this.node(e.operand) } : { k: 'neg', type: this.num(e), a: this.node(e.operand) }
      case 'cond': return { k: 'cond', test: this.node(e.test), then: this.node(e.then), else: this.node(e.else) }
      case 'binary': {
        const a = this.node(e.left)
        const b = this.node(e.right)
        switch (e.op) {
          case 'and': case 'or': return { k: e.op, a, b }
          case '==': return { k: 'eq', a, b }
          case '!=': return { k: 'ne', a, b }
          case '<': case '<=': case '>': case '>=': {
            const k = ({ '<': 'lt', '<=': 'le', '>': 'gt', '>=': 'ge' } as const)[e.op]
            return { k, type: this.type(e.left).k === 'enum' ? 'enum' : 'number', a, b }
          }
          case '+':
            if (this.type(e).k === 'string') return { k: 'concat', a, b }
            return { k: 'add', type: this.num(e), a, b }
          default: {
            const k = ({ '-': 'sub', '*': 'mul', '/': 'div', '%': 'mod' } as const)[e.op]
            return { k, type: this.num(e), a, b }
          }
        }
      }
    }
  }

  private name(r: Resolution): CExpr {
    const scope = this.env.scope
    switch (r.k) {
      case 'enum_member': {
        const index = scope.schema.enums.get(r.enumName)?.decl.members.indexOf(r.member) ?? -1
        return { k: 'enum', enum: r.enumName, member: r.member, index }
      }
      case 'variable': return { k: r.decl.owner === 'game' ? 'game' : 'var', name: r.name }
      case 'entity': return compileActor(r.entity, scope)
      case 'entity_variable': return { k: r.decl.owner === 'game' ? 'entity_game' : 'entity_var', of: compileActor(r.entity, scope), name: r.variable }
      case 'entity_field': return { k: 'field', of: compileActor(r.entity, scope), name: r.field }
      case 'param': return { k: 'param', name: r.name }
      case 'result': return { k: 'result' }
      case 'local':
        if (r.name === 'roll' || r.name === 'input' || r.name === 'difficulty') return { k: 'local', name: r.name }
        return fail(`unknown local "${r.name}"`)
      case 'error': return fail(r.diag.message)
    }
  }
}
