/*
 * lib/templatePresets.ts — named, switchable template presets.
 *
 * A template is the project's *workflow opinion*: which node archetypes the
 * palette offers, plus the supporting vocabulary (variable types, check
 * presets, asset types). In-app archetype authoring lets a project fork and
 * edit its own set; this layer sits on top, giving a small library of named
 * presets you can apply to a project or save your own into.
 *
 * Built-ins are defined here. Custom presets (saved from a project's current
 * template) live in localStorage — there is no server.
 *
 * Applying a preset REPLACES the archetype set but only ADDS to the vocabulary
 * (variable/check/asset types) — it never removes a type, so existing
 * variables and assets can't be orphaned by a switch.
 */

import type { NodeKind } from '@/lib/nodeKinds'
import { TEMPLATE_1_KINDS } from '@/lib/nodeKinds'
import type { VariableType, CheckPreset } from '@/types/bdf'

export interface TemplatePreset {
  id: string
  name: string
  description: string
  node_kinds: NodeKind[]
  variable_types: Record<string, VariableType>
  check_presets?: Record<string, CheckPreset>
  asset_types?: string[]
  builtin?: boolean
}

/* ── Standard: the full inline-logic-first set, dice checks, RPG-ish types. ── */
const STANDARD: TemplatePreset = {
  id: 'standard',
  name: 'Standard',
  description: 'The full set — Say, Ask, Skill Check, Hub, Goto, Switch — with dice checks and RPG-style variable types. A good default for most dialogue with mechanics.',
  builtin: true,
  node_kinds: TEMPLATE_1_KINDS,
  variable_types: {
    Flag: { base: 'bool' },                       // boolean state — flag.met_guard
    Tag: { base: 'string' },                       // string label/marker — tag.faction
    Attr: { base: 'number' },                      // numeric attribute — attr.strength
    Skill: { base: 'number', min: 0, max: 20 },    // bounded skill score
    Counter: { base: 'number' },                   // unbounded tally — counter.visits
    Text: { base: 'string' },                      // free text
  },
  check_presets: {
    white: { resolution: '2d6', persistence: 'retryable' },
    red: { resolution: '2d6', persistence: 'one_shot' },
    passive: { resolution: 'passive', persistence: 'retryable' },
  },
  asset_types: ['Character', 'Item'],
}

/* ── Narrative: pure branching dialogue, no dice. Skill Check is dropped from
 *    the palette; no check presets. For visual-novel / story-first work.    ── */
const NARRATIVE: TemplatePreset = {
  id: 'narrative',
  name: 'Narrative',
  description: 'Story-first branching with no dice. Say, Ask, Hub, Goto, Switch — Skill Check is removed and there are no check presets. Lean variable types for flags and state.',
  builtin: true,
  node_kinds: TEMPLATE_1_KINDS.filter(k => k.id !== 'skill_check').map(k => ({ ...k })),
  variable_types: {
    Flag: { base: 'bool' },
    Tag: { base: 'string' },
    Counter: { base: 'number' },
    Text: { base: 'string' },
  },
  asset_types: ['Character'],
}

export const BUILTIN_PRESETS: TemplatePreset[] = [STANDARD, NARRATIVE]

/* ── custom presets (localStorage) ── */
const LS_KEY = 'arboretum_templates'

export function loadCustomPresets(): TemplatePreset[] {
  try {
    const raw = localStorage.getItem(LS_KEY)
    const list = raw ? JSON.parse(raw) : []
    return Array.isArray(list) ? list.filter(p => p && p.id && p.name && Array.isArray(p.node_kinds)) : []
  } catch {
    return []
  }
}

export function saveCustomPresets(list: TemplatePreset[]): void {
  try { localStorage.setItem(LS_KEY, JSON.stringify(list)) } catch { /* quota / unavailable — non-fatal */ }
}

export function addCustomPreset(p: TemplatePreset): TemplatePreset[] {
  const list = loadCustomPresets().filter(x => x.id !== p.id)
  list.push(p)
  saveCustomPresets(list)
  return list
}

export function deleteCustomPreset(id: string): TemplatePreset[] {
  const list = loadCustomPresets().filter(x => x.id !== id)
  saveCustomPresets(list)
  return list
}

/** counts for the picker cards. */
export function presetSummary(p: TemplatePreset): string {
  const kinds = p.node_kinds.filter(k => !k.advanced).length
  const types = Object.keys(p.variable_types).length
  const checks = p.check_presets ? Object.keys(p.check_presets).length : 0
  const bits = [`${kinds} node type${kinds === 1 ? '' : 's'}`, `${types} var type${types === 1 ? '' : 's'}`]
  if (checks) bits.push(`${checks} check preset${checks === 1 ? '' : 's'}`)
  return bits.join(' · ')
}
