/*
 * lib/validate.ts — live validation. TS port of bdf_validate.py `step_refcheck`
 * (design §13) plus the §10a asset-field lint.
 *
 * The Python uses light pattern extraction (dotted identifiers, has_item),
 * deliberately conservative so it never false-positives on operators. We match
 * that exactly — the editor is not yet a full expression parser (Phase 4
 * structured builder is deferred).
 */

import type { ComposedModel, Key } from '@/types/model'
import { key } from '@/types/model'
import type { AssetTypeDef } from '@/types/bdf'

export type Severity = 'error' | 'warning'

export interface Problem {
  severity: Severity
  message: string
  /** what the problem attaches to, for inline badges */
  target:
    | { kind: 'entry'; key: Key }
    | { kind: 'link'; id: number }
    | { kind: 'variable'; name: string }
    | { kind: 'asset'; key: Key }
    | { kind: 'conversation'; key: Key }
}

const DOTTED = /\b([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z0-9_]+)+)\b/g
const HASITEM = /has_item\(\s*['"]([^'"]+)['"]\s*\)/g
const ORDERED_CMP = /([A-Za-z_][A-Za-z0-9_.]*)\s*(>=|<=|>|<)\s*'([^']+)'/g
export const BUILTINS = new Set(['has_item', 'item_count', 'visit_count', 'visited', 'random', 'faction_rank'])

function nameRefs(expr: string | null): string[] {
  if (!expr) return []
  const out = new Set<string>()
  let m: RegExpExecArray | null
  DOTTED.lastIndex = 0
  while ((m = DOTTED.exec(expr)) !== null) {
    const id = m[1]
    if (!BUILTINS.has(id.split('.')[0])) out.add(id)
  }
  return [...out]
}

export interface VarUsage { reads: number; writes: number }

const ASSIGN = /^(?:set\s+)?([A-Za-z_][\w.]*)\s*(=|\+=|-=|\*=|\/=)\s*(.*)$/

/**
 * Per-variable read/write tally. Effects are assignment statements: the
 * left-hand side is a WRITE (and also a read for compound ops like +=), the
 * right-hand side and all conditions are READS. This is what powers the
 * "what must the engine wire up" manifest and the unused/never-set hints.
 */
export function analyzeVariableUsage(model: ComposedModel): Map<string, VarUsage> {
  const usage = new Map<string, VarUsage>()
  for (const name of Object.keys(model.variables)) usage.set(name, { reads: 0, writes: 0 })
  const ensure = (n: string) => { let u = usage.get(n); if (!u) { u = { reads: 0, writes: 0 }; usage.set(n, u) } return u }
  const addReads = (expr: string | null) => { for (const id of nameRefs(expr)) ensure(id).reads++ }
  const addEffect = (expr: string | null) => {
    if (!expr) return
    for (const stmt of expr.split(/[;\n]+/)) {
      const s = stmt.trim(); if (!s) continue
      const m = s.match(ASSIGN)
      if (m && !BUILTINS.has(m[1].split('.')[0])) {
        ensure(m[1]).writes++
        if (m[2] !== '=') ensure(m[1]).reads++   // compound assignment reads too
        addReads(m[3])
      } else {
        addReads(s)
      }
    }
  }
  for (const e of Object.values(model.entries)) {
    addReads(e.condition); addEffect(e.effect)
    for (const f of e.fields) addReads(f.value)   // inline {flag.x: ...} / {pc.Title} refs
  }
  for (const l of model.links) addReads(l.condition)
  for (const c of Object.values(model.computed)) addReads(c.expression)
  return usage
}

export function validate(model: ComposedModel): Problem[] {
  const problems: Problem[] = []
  const tplTypes = model.template.variable_types ?? {}
  const assetTypes: Record<string, AssetTypeDef> = (model.template.asset_types as Record<string, AssetTypeDef>) ?? {}
  const presetRes = new Set(Object.values(model.template.check_presets ?? {}).map(p => p.resolution))
  const knownNames = new Set([...Object.keys(model.variables), ...Object.keys(model.computed)])
  const extIds = new Set(
    Object.values(model.assets).map(a => a.external_id).filter((x): x is string => Boolean(x)),
  )

  // of_type conformance + default sanity
  for (const v of Object.values(model.variables)) {
    const t = tplTypes[v.of_type]
    if (!t) {
      problems.push({ severity: 'error', message: `variable '${v.name}' has of_type '${v.of_type}' not defined in template`, target: { kind: 'variable', name: v.name } })
      continue
    }
    const d = v.default
    if (t.base === 'enum' && d !== null && d !== undefined && !(t.members ?? []).includes(String(d))) {
      problems.push({ severity: 'error', message: `variable '${v.name}' default '${String(d)}' is not a member of enum type '${v.of_type}'`, target: { kind: 'variable', name: v.name } })
    }
    if (t.base === 'number' && typeof d === 'number') {
      if (t.min !== undefined && d < t.min) problems.push({ severity: 'warning', message: `variable '${v.name}' default ${d} below type min ${t.min}`, target: { kind: 'variable', name: v.name } })
      if (t.max !== undefined && d > t.max) problems.push({ severity: 'warning', message: `variable '${v.name}' default ${d} above type max ${t.max}`, target: { kind: 'variable', name: v.name } })
    }
  }

  // entry-level checks
  for (const e of Object.values(model.entries)) {
    const ek = key(e.module, e.id)
    // speaker resolves
    if (e.speaker_ref !== undefined && e.speaker_ref !== null) {
      const sk = key(e.speaker_module ?? e.module, e.speaker_ref)
      if (!model.assets[sk]) {
        problems.push({ severity: 'error', message: `entry ${ek} speaker ${sk} does not resolve to a known asset`, target: { kind: 'entry', key: ek } })
      }
    }
    for (const expr of [e.condition, e.effect]) {
      for (const ref of nameRefs(expr)) {
        if (ref.startsWith('pc.')) continue
        if (!knownNames.has(ref)) {
          problems.push({ severity: 'error', message: `entry ${ek} references unknown variable '${ref}'`, target: { kind: 'entry', key: ek } })
        }
      }
      if (expr) {
        ORDERED_CMP.lastIndex = 0
        let m: RegExpExecArray | null
        while ((m = ORDERED_CMP.exec(expr)) !== null) {
          const vv = model.variables[m[1]]
          if (vv) {
            const t = tplTypes[vv.of_type]
            if (t && t.base === 'enum' && !t.ordered) {
              problems.push({ severity: 'error', message: `entry ${ek} uses '${m[2]}' on unordered enum '${m[1]}'`, target: { kind: 'entry', key: ek } })
            }
          }
        }
        HASITEM.lastIndex = 0
        while ((m = HASITEM.exec(expr)) !== null) {
          if (!extIds.has(m[1])) {
            problems.push({ severity: 'error', message: `entry ${ek} has_item('${m[1]}') has no matching asset external_id`, target: { kind: 'entry', key: ek } })
          }
        }
      }
    }
    if (e.check) {
      const res = e.check.resolution
      if (!model.resolution_models[res] && !presetRes.has(res)) {
        problems.push({ severity: 'error', message: `entry ${ek} check uses unknown resolution '${res}'`, target: { kind: 'entry', key: ek } })
      }
    }

    // §10a asset-field lint (required-but-empty advisory)
    if (e.role) { /* entries have role fields, not asset schemas — skip */ }
  }

  // external_id uniqueness — duplicates break has_item()/engine references
  const extIdOwners = new Map<string, Key[]>()
  for (const a of Object.values(model.assets)) {
    if (!a.external_id) continue
    const arr = extIdOwners.get(a.external_id) ?? []
    arr.push(key(a.module, a.id))
    extIdOwners.set(a.external_id, arr)
  }
  for (const [extId, owners] of extIdOwners) {
    if (owners.length > 1) {
      for (const k of owners) {
        problems.push({ severity: 'error', message: `external_id '${extId}' is used by ${owners.length} assets — external IDs must be unique`, target: { kind: 'asset', key: k } })
      }
    }
  }

  // §10a asset field lint
  for (const a of Object.values(model.assets)) {
    const def = assetTypes[a.type]
    if (!def || !def.fields) continue
    const byTitle = new Map(a.fields.map(f => [f.title, f]))
    for (const fd of def.fields) {
      const got = byTitle.get(fd.title)
      if (fd.required && (!got || got.value.trim() === '')) {
        problems.push({ severity: 'warning', message: `asset ${a.external_id ?? key(a.module, a.id)} missing required field '${fd.title}'`, target: { kind: 'asset', key: key(a.module, a.id) } })
      }
      if (got && fd.options && fd.options.length > 0 && got.value && !fd.options.includes(got.value)) {
        problems.push({ severity: 'warning', message: `asset ${a.external_id ?? key(a.module, a.id)} field '${fd.title}' value '${got.value}' outside declared options`, target: { kind: 'asset', key: key(a.module, a.id) } })
      }
    }
  }

  // end-of-conversation discipline: every non-group entry must either continue
  // somewhere or be explicitly marked as ending the conversation. Catches
  // accidental orphans and forces an intentional decision about where a
  // conversation stops.
  const outCount = new Map<Key, number>()
  for (const l of model.links) {
    const ok = key(l.origin_module, l.origin_entry_id)
    outCount.set(ok, (outCount.get(ok) ?? 0) + 1)
  }
  for (const e of Object.values(model.entries)) {
    if (e.is_group) continue
    const ek = key(e.module, e.id)
    const outs = outCount.get(ek) ?? 0
    if (outs === 0 && !e.ends_conversation) {
      problems.push({ severity: 'warning', message: `entry ${ek} is a dead end — connect it, or mark it "Ends conversation"`, target: { kind: 'entry', key: ek } })
    }
    if (e.ends_conversation && outs > 0) {
      problems.push({ severity: 'warning', message: `entry ${ek} is marked "Ends conversation" but still has outgoing links`, target: { kind: 'entry', key: ek } })
    }
  }

  // link destinations resolve (cross-module aware)
  for (const l of model.links) {
    const dk = key(l.destination_module, l.destination_entry_id)
    if (!model.entries[dk]) {
      problems.push({ severity: 'error', message: `link ${l.id} (origin ${l.origin_module}) → ${dk} does not resolve to a known entry`, target: { kind: 'link', id: l.id } })
    }
  }

  // roots exist + reachability (unreachable = warning)
  const adj = new Map<Key, Key[]>()
  for (const l of model.links) {
    const ok = key(l.origin_module, l.origin_entry_id)
    const dk = key(l.destination_module, l.destination_entry_id)
    if (!adj.has(ok)) adj.set(ok, [])
    adj.get(ok)!.push(dk)
  }
  for (const conv of Object.values(model.conversations)) {
    const ck = key(conv.module, conv.id)
    const root = key(conv.module, conv.root_entry_id)
    if (!model.entries[root]) {
      problems.push({ severity: 'error', message: `conversation (${conv.module},${conv.id}) root_entry_id ${conv.root_entry_id} missing`, target: { kind: 'conversation', key: ck } })
      continue
    }
    const seen = new Set<Key>()
    const stack = [root]
    while (stack.length) {
      const n = stack.pop()!
      if (seen.has(n)) continue
      seen.add(n)
      for (const nx of adj.get(n) ?? []) stack.push(nx)
    }
    for (const e of Object.values(model.entries)) {
      if (e.module === conv.module && e.conversation_id === conv.id && !seen.has(key(e.module, e.id))) {
        problems.push({ severity: 'warning', message: `entry ${key(e.module, e.id)} is unreachable from conversation root ${root}`, target: { kind: 'entry', key: key(e.module, e.id) } })
      }
    }
  }

  // switch sanity — the silent N-way router. Spec is an always-on default, so
  // warn when it's unwired (flow would stop if no case matched), and flag any
  // case lacking a condition (it can't be a meaningful guarded exit).
  for (const e of Object.values(model.entries)) {
    if (e.role !== 'switch') continue
    const outs = model.links.filter(l => l.origin_module === e.module && l.origin_entry_id === e.id)
    if (!outs.some(l => l.branch === 'default')) {
      problems.push({ severity: 'warning', message: `switch #${e.id} has no default exit — flow stops if no case matches`, target: { kind: 'entry', key: key(e.module, e.id) } })
    }
    if (outs.some(l => l.branch !== 'default' && !l.condition)) {
      problems.push({ severity: 'warning', message: `switch #${e.id} has a case with no condition`, target: { kind: 'entry', key: key(e.module, e.id) } })
    }
    for (const l of outs) {
      if (l.detached) {
        problems.push({ severity: 'warning', message: `switch #${e.id} case ${l.condition ? `'${l.condition}'` : ''} has no target wire — connect it or delete the case`, target: { kind: 'entry', key: key(e.module, e.id) } })
      }
    }
  }

  return problems
}

export function problemsForEntry(problems: Problem[], k: Key): Problem[] {
  return problems.filter(p => p.target.kind === 'entry' && p.target.key === k)
}
export function problemsForLink(problems: Problem[], id: number): Problem[] {
  return problems.filter(p => p.target.kind === 'link' && p.target.id === id)
}
