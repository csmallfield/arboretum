/*
 * lib/compose.ts — ProjectFiles -> ComposedModel.
 *
 * Direct port of bdf_validate.py `step_compose` (design §2). The runtime model
 * this produces IS the editor store. Composition order is template -> libraries
 * -> content (R4), and every object gets its (module, id) identity.
 *
 * Two faithful details carried over from the Python:
 *   - expr_str(): a condition/effect is either a bare string or { serialized },
 *     normalized to a plain string (or null when absent).
 *   - defaults: visibility='show', link_policy='collect_valid',
 *     false_condition_action='Passthrough', destination_module=origin module,
 *     priority='Normal'.
 */

import type {
  ProjectFiles, TemplateFile, AssetTypeDef, ExprString,
} from '@/types/bdf'
import type {
  ComposedModel, Key,
} from '@/types/model'
import { key } from '@/types/model'
import { normalizeRole } from '@/lib/nodeKinds'
import type { EntryRec, VarType } from '@/types/model'

export function exprStr(v: ExprString | undefined | null): string | null {
  if (v === undefined || v === null) return null
  if (typeof v === 'object') return v.serialized ?? ''
  return String(v)
}

/**
 * Normalize a template to the 0.3 object-map form for asset_types.
 * 0.2 ships `["Character","Item","Location"]`; an empty def == freeform.
 */
export function normalizeTemplate(tpl: TemplateFile): TemplateFile {
  const at = tpl.asset_types as unknown
  if (Array.isArray(at)) {
    const map: Record<string, AssetTypeDef> = {}
    for (const name of at) map[String(name)] = {}
    return { ...tpl, asset_types: map }
  }
  return { ...tpl, asset_types: (tpl.asset_types ?? {}) }
}

export interface ComposeResult {
  model: ComposedModel
  /** non-fatal notes surfaced during compose (e.g. duplicate-id collisions) */
  errors: string[]
}

export function compose(files: ProjectFiles): ComposeResult {
  const errors: string[] = []
  const tpl = normalizeTemplate(files.template.doc)

  const model: ComposedModel = {
    manifest: files.manifest,
    template: tpl,
    variables: {},
    computed: {},
    resolution_models: {},
    assets: {},
    conversations: {},
    entries: {},
    links: [],
    modules: {},
    modulePaths: {},
    templateModule: tpl.module,
    libraryOrder: [],
    contentOrder: [],
  }

  model.modules[tpl.module] = 'template'
  model.modulePaths[tpl.module] = files.template.path

  // libraries
  for (const lib of files.libraries) {
    const d = lib.doc
    const mod = d.module
    model.modules[mod] = 'library'
    model.modulePaths[mod] = lib.path
    model.libraryOrder.push(mod)

    for (const a of d.assets ?? []) {
      const k = key(mod, a.id)
      if (model.assets[k]) errors.push(`duplicate asset id ${k} (partition policy)`)
      model.assets[k] = {
        module: mod, id: a.id, type: a.type,
        external_id: a.external_id, is_pc: Boolean(a.is_pc), fields: a.fields ?? [],
      }
    }
    for (const v of d.variables ?? []) {
      if (model.variables[v.name]) errors.push(`duplicate variable '${v.name}'`)
      // legacy heal: an old file has no `type`; derive it from its named of_type.
      const legacy = v.of_type ? (tpl?.variable_types?.[v.of_type]) : undefined
      const type: VarType = v.type
        ?? (legacy ? (legacy.base === 'number' ? 'int' : legacy.base) as VarType : 'string')
      const members = v.members ?? (legacy?.base === 'enum' ? legacy.members : undefined)
      model.variables[v.name] = {
        name: v.name, type, scope: v.scope ?? 'global',
        hint: v.hint, members, default: v.default ?? null, module: mod,
      }
    }
    for (const cv of d.computed_variables ?? []) {
      model.computed[cv.name] = { name: cv.name, type: cv.type, expression: cv.expression, module: mod }
    }
    for (const rm of d.resolution_models ?? []) {
      model.resolution_models[rm.name] = {
        name: rm.name, roll_fn: rm.roll_fn, auto_success: rm.auto_success,
        auto_fail: rm.auto_fail, label: rm.label, description: rm.description, module: mod,
      }
    }
  }

  // content
  for (const c of files.contents) {
    const d = c.doc
    const mod = d.module
    if (mod !== c.module_id) {
      errors.push(`module field '${mod}' disagrees with manifest module_id '${c.module_id}' (${c.path})`)
    }
    model.modules[mod] = 'content'
    model.modulePaths[mod] = c.path
    model.contentOrder.push(mod)

    for (const conv of d.conversations ?? []) {
      const ck: Key = key(mod, conv.id)
      model.conversations[ck] = { module: mod, id: conv.id, title: conv.title, root_entry_id: conv.root_entry_id }
      for (const e of conv.entries ?? []) {
        const ek: Key = key(mod, e.id)
        if (model.entries[ek]) errors.push(`duplicate entry id ${ek} (partition policy)`)
        model.entries[ek] = {
          module: mod, id: e.id,
          conversation_id: e.conversation_id,
          speaker_module: e.speaker_module,
          speaker_ref: e.speaker_ref,
          role: normalizeRole(e.role) as EntryRec['role'],
          visibility: e.visibility ?? 'show',
          condition: exprStr(e.condition),
          effect: exprStr(e.effect),
          link_policy: e.link_policy ?? 'collect_valid',
          false_condition_action: e.false_condition_action ?? 'Passthrough',
          is_root: Boolean(e.is_root),
          ends_conversation: Boolean(e.ends_conversation),
          fields: e.fields ?? [],
          check: e.check ?? null,
          ...(e.menu_variants ? { menu_variants: e.menu_variants } : {}),
          ...(e.menu_mode ? { menu_mode: e.menu_mode } : {}),
          canvas: e.canvas,
        }
        for (const ln of e.outgoing_links ?? []) {
          model.links.push({
            id: ln.id,
            origin_module: mod,
            origin_conversation_id: ln.origin_conversation_id,
            origin_entry_id: ln.origin_entry_id,
            destination_module: ln.destination_module ?? mod,
            destination_conversation_id: ln.destination_conversation_id,
            destination_entry_id: ln.destination_entry_id,
            priority: ln.priority ?? 'Normal',
            condition: exprStr(ln.condition),
            ...(ln.branch ? { branch: ln.branch } : {}),
            ...(ln.detached ? { detached: true } : {}),
          })
        }
      }
    }
  }

  // Heal duplicate link ids. Earlier builds allocated link ids per-module, so
  // a file may contain two links sharing an id across modules/conversations —
  // which makes the editor treat them as one wire. Reassign the collisions to
  // fresh global ids, fixing any check that pointed at the moved link (matched
  // by origin entry, since a check's target link always originates at it).
  {
    const seen = new Set<number>()
    let maxId = model.links.reduce((mx, l) => Math.max(mx, l.id), 0)
    for (const l of model.links) {
      if (seen.has(l.id)) {
        const newId = ++maxId
        const oe = model.entries[key(l.origin_module, l.origin_entry_id)]
        if (oe?.check) {
          if (oe.check.on_success === l.id) oe.check.on_success = newId
          else if (oe.check.on_failure === l.id) oe.check.on_failure = newId
        }
        l.id = newId
      }
      seen.add(l.id)
    }
  }

  return { model, errors }
}

/* ---- convenience selectors over the composed model ---- */

export function entriesOfConversation(model: ComposedModel, convKey: Key) {
  const { module, id } = parse(convKey)
  return Object.values(model.entries).filter(e => e.module === module && e.conversation_id === id)
}

export function linksOfConversation(model: ComposedModel, convKey: Key) {
  const { module, id } = parse(convKey)
  // intra-conversation links: origin in this conversation (cross-module dest
  // becomes a portal, handled in the graph layer)
  return model.links.filter(l => l.origin_module === module && l.origin_conversation_id === id)
}

function parse(k: Key) {
  const i = k.lastIndexOf(':')
  return { module: k.slice(0, i), id: Number(k.slice(i + 1)) }
}
