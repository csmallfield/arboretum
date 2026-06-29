/*
 * lib/nodeKinds.ts — node ARCHETYPES, the editor's workflow opinion layered
 * over the permissive BDF format. An archetype is a named authoring intent
 * ("Ask", "Skill Check") = an underlying role + the set of inspector fields it
 * exposes + sensible defaults. The format stays agnostic (any entry may carry
 * any field); the archetype decides what the editor *surfaces*, so authors pick
 * an intent instead of a raw role with every field showing.
 *
 * This is "template 1": the default opinion. A template may later ship its own
 * `node_kinds` to override it (genre-specific palettes) without touching the
 * format or the editor core.
 */
import type { Role } from '@/types/model'
import type { ComposedModel } from '@/types/model'

/** Inspector fields an archetype can expose. */
export type FieldId =
  | 'speaker' | 'text' | 'condition' | 'effect' | 'check'
  | 'whenBlocked' | 'linkPolicy' | 'ends' | 'root' | 'multiInput' | 'jumpTarget'

export interface NodeKind {
  id: string
  label: string
  role: Role
  group: 'Content' | 'Flow' | 'Organize'
  swatch: string
  hint: string
  fields: FieldId[]
  advanced?: boolean   // reachable in the inspector, but kept out of the palette
  isGroup?: boolean    // archetype maps to a group container (is_group line)
}

/* ── Template 1: inline-logic-first. Content nodes carry condition/effect/check
   in fields; the pure-flow roles (Branch/Set/Event) are demoted to advanced. ── */
export const TEMPLATE_1_KINDS: NodeKind[] = [
  { id: 'say', label: 'Say', role: 'line', group: 'Content', swatch: 'sky',
    hint: 'An NPC or narration line.',
    fields: ['speaker', 'text', 'condition', 'effect', 'whenBlocked', 'ends', 'root', 'multiInput'] },
  { id: 'ask', label: 'Ask', role: 'choice', group: 'Content', swatch: 'amber',
    hint: 'A player option.',
    fields: ['speaker', 'text', 'condition', 'effect', 'whenBlocked', 'ends', 'root'] },
  { id: 'skill_check', label: 'Skill Check', role: 'choice', group: 'Content', swatch: 'rose',
    hint: 'A player option whose outcome is rolled — branches success / failure.',
    fields: ['speaker', 'text', 'condition', 'whenBlocked', 'check', 'effect', 'root'] },
  { id: 'hub', label: 'Hub', role: 'hub', group: 'Content', swatch: 'violet',
    hint: 'A re-entry / menu point that spokes loop back to.',
    fields: ['speaker', 'text', 'linkPolicy', 'multiInput', 'root'] },
  { id: 'goto', label: 'Goto', role: 'jump', group: 'Flow', swatch: 'teal',
    hint: 'Jump to another node or conversation.',
    fields: ['jumpTarget'] },
  { id: 'switch', label: 'Switch', role: 'switch', group: 'Flow', swatch: 'gold',
    hint: 'Silently route the path to one of N targets by state — first matching case wins, with a default.',
    fields: [] },
  { id: 'group', label: 'Group', role: 'line', group: 'Organize', swatch: 'sky',
    hint: 'A label/marker node (containment not yet implemented — use a backdrop to group visually).',
    fields: ['text'], isGroup: true, advanced: true },
  // ── advanced: explicit flow nodes (off the palette in template 1) ──
  { id: 'branch', label: 'Branch', role: 'condition', group: 'Flow', swatch: 'rose',
    hint: 'A pure true/false fork, visible as graph topology.',
    fields: ['condition'], advanced: true },
  { id: 'set', label: 'Set', role: 'set', group: 'Flow', swatch: 'sage',
    hint: 'A standalone variable assignment shown as its own step.',
    fields: ['effect'], advanced: true },
  { id: 'event', label: 'Event', role: 'event', group: 'Flow', swatch: 'gold',
    hint: 'Emit an engine signal.',
    fields: ['text', 'condition'], advanced: true },
]

/** The active archetype set: a template override if present, else template 1. */
export function resolveNodeKinds(model: { template: ComposedModel['template'] }): NodeKind[] {
  const fromTpl = (model.template as { node_kinds?: NodeKind[] }).node_kinds
  return Array.isArray(fromTpl) && fromTpl.length ? fromTpl : TEMPLATE_1_KINDS
}

export function kindById(kinds: NodeKind[], id: string | undefined): NodeKind | undefined {
  return id ? kinds.find(k => k.id === id) : undefined
}

/** Payload a switch to `toKind` would discard: logic/text the new archetype
 *  won't surface. Returns human labels for a pre-switch warning. */
export function clearedOnSwitch(
  entry: { condition?: string | null; effect?: string | null; check?: unknown; fields?: { value: string }[] },
  toKind: NodeKind,
): string[] {
  const out: string[] = []
  const has = (f: FieldId) => toKind.fields.includes(f)
  if (entry.condition && !has('condition')) out.push('condition')
  if (entry.effect && !has('effect')) out.push('effect')
  if (entry.check && !has('check')) out.push('check')
  if (!has('text') && (entry.fields ?? []).some(f => f.value?.trim())) out.push('text')
  return out
}

/** Infer an archetype for an entry that has no stamped kind (loaded files,
 *  older projects). Keys off role + check presence + is_group. */
export function inferKindId(entry: { role: string; check?: unknown; is_group?: boolean }): string {
  if (entry.is_group) return 'group'
  switch (entry.role) {
    case 'line': return 'say'
    case 'choice': return entry.check ? 'skill_check' : 'ask'
    case 'hub': return 'hub'
    case 'jump': return 'goto'
    case 'condition': return 'branch'
    case 'set': return 'set'
    case 'event': return 'event'
    default: return 'say'
  }
}

/** Resolve the archetype for an entry: stamped kind wins, else inferred. */
export function archetypeOf(
  entry: { role: string; check?: unknown; is_group?: boolean },
  meta: { kind?: string } | undefined,
  kinds: NodeKind[],
): NodeKind {
  return kindById(kinds, meta?.kind)
    ?? kindById(kinds, inferKindId(entry))
    ?? kinds.find(k => k.role === entry.role)   // template lacks the exact archetype — keep the role
    ?? kinds[0]
}
