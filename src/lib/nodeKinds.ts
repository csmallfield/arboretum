/*
 * lib/nodeKinds.ts — node ARCHETYPES, the editor's workflow opinion layered
 * over the permissive BDF format. An archetype is a named authoring intent
 * ("Ask", "Check") = an underlying role + the set of inspector fields it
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
  group: 'Content' | 'Flow'
  swatch: string
  hint: string
  fields: FieldId[]
  advanced?: boolean   // reachable in the inspector, but kept out of the palette
}

/* ── Template 1: inline-logic-first. Content nodes carry condition/effect/check
   in fields; the pure-flow roles (Branch/Set/Event) are demoted to advanced. ── */
export const TEMPLATE_1_KINDS: NodeKind[] = [
  { id: 'say', label: 'Say', role: 'say', group: 'Content', swatch: 'sky',
    hint: 'An NPC or narration line.',
    fields: ['speaker', 'text', 'condition', 'effect', 'whenBlocked', 'ends', 'root', 'multiInput'] },
  { id: 'ask', label: 'Ask', role: 'choice', group: 'Content', swatch: 'amber',
    hint: 'A player option.',
    fields: ['speaker', 'text', 'condition', 'effect', 'whenBlocked', 'ends', 'root'] },
  { id: 'skill_check', label: 'Check', role: 'choice', group: 'Content', swatch: 'coral',
    hint: 'A player option whose outcome is rolled — branches success / failure.',
    fields: ['speaker', 'text', 'condition', 'whenBlocked', 'check', 'effect', 'root'] },
  { id: 'hub', label: 'Hub', role: 'hub', group: 'Content', swatch: 'violet',
    hint: 'A re-entry / menu point that spokes loop back to.',
    fields: ['speaker', 'text', 'linkPolicy', 'multiInput', 'root'] },
  { id: 'branch', label: 'Branch', role: 'branch', group: 'Flow', swatch: 'rose',
    hint: 'Silently route the path to one of N targets by state — first matching case wins, with a default.',
    fields: [] },
  { id: 'goto', label: 'Jump', role: 'silent', group: 'Flow', swatch: 'teal',
    hint: 'A silent step that jumps to another node or conversation via its link.',
    fields: ['jumpTarget'] },
  { id: 'set', label: 'Set', role: 'silent', group: 'Flow', swatch: 'sage',
    hint: 'A silent step that applies a variable assignment, then continues.',
    fields: ['effect'], advanced: true },
  { id: 'event', label: 'Event', role: 'silent', group: 'Flow', swatch: 'gold',
    hint: 'A silent step that emits an engine signal, then continues.',
    fields: ['text', 'effect', 'condition', 'ends', 'root', 'multiInput'], advanced: true },
]

/*
 * Bring a template's stored archetype set up to date with the current editor.
 * Run once at the load boundary (projectStore.loadProject) and when a preset
 * is applied, so a forked template saved by an older build reads correctly:
 *  - the retired "Group" archetype (an `isGroup` marker node — never useful,
 *    removed) is dropped, and the palette's "Organize" section with it;
 *  - values that are exactly an OLD built-in default are moved to the new
 *    default: "Skill Check" → "Check" (label only; the id stays `skill_check`
 *    so saved nodes still resolve) and Branch gold → rose. Anything the author
 *    customised is left alone;
 *  - if Check and Branch end up sharing a swatch, Check moves to coral so the
 *    two stay distinguishable on the canvas.
 * Pure: returns a new array, never mutates the input.
 */
export function migrateNodeKinds(kinds: NodeKind[]): NodeKind[] {
  const out = kinds
    .filter(k => !(k as { isGroup?: boolean }).isGroup && !(k.id === 'group' && k.label === 'Group'))
    .map(k => {
      const n = { ...k } as NodeKind & { isGroup?: boolean }
      delete n.isGroup
      if ((n.group as string) === 'Organize') n.group = 'Flow'
      if (n.id === 'skill_check' && n.label === 'Skill Check') n.label = 'Check'
      if (n.id === 'branch' && n.swatch === 'gold') n.swatch = 'rose'
      return n as NodeKind
    })
  const branch = out.find(k => k.id === 'branch')
  const check = out.find(k => k.id === 'skill_check')
  if (branch && check && branch.swatch === check.swatch) check.swatch = 'coral'
  return out
}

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

/** Map a legacy on-disk role to the consolidated set (defensive: lets an old
 *  autosave or hand-authored file load without breaking). */
export function normalizeRole(role: string): string {
  switch (role) {
    case 'line': return 'say'
    case 'condition': case 'switch': return 'branch'
    case 'set': case 'event': case 'jump': return 'silent'
    default: return role   // say/choice/hub/branch/silent pass through
  }
}

/** Infer an archetype for an entry that has no stamped kind (loaded files,
 *  older projects). Keys off role + check presence. */
export function inferKindId(entry: { role: string; check?: unknown }): string {
  switch (normalizeRole(entry.role)) {
    case 'say': return 'say'
    case 'choice': return entry.check ? 'skill_check' : 'ask'
    case 'hub': return 'hub'
    case 'branch': return 'branch'
    case 'silent': return 'set'   // generic silent step; goto/event stamp their own kind
    default: return 'say'
  }
}

/** Resolve the archetype for an entry: stamped kind wins, else inferred. */
export function archetypeOf(
  entry: { role: string; check?: unknown },
  meta: { kind?: string } | undefined,
  kinds: NodeKind[],
): NodeKind {
  return kindById(kinds, meta?.kind)
    ?? kindById(kinds, inferKindId(entry))
    ?? kinds.find(k => k.role === normalizeRole(entry.role))   // template lacks the exact archetype — keep the role
    ?? kinds[0]
}
