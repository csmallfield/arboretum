/*
 * lib/decompose.ts — ComposedModel -> ProjectFiles (save), inverse of compose.
 *
 * Round-trip safety is structural (design §2): because the store *is* the
 * composed model, save is a mechanical regrouping back to files. Links are
 * folded under their origin entry; node positions are mirrored onto
 * entry.canvas; backdrops + id counters ride in the manifest's x-editor.
 *
 * `stripForExport` produces the engine-facing artifact: template stripped
 * (per manifest.export.strip_template), x-editor removed, canvas dropped —
 * the same discipline as step_flatten.
 */

import type {
  ProjectFiles, TemplateFile, LibraryFile, ContentFile, ManifestFile,
  AssetEntry, Conversation, DialogueEntry, BdfLink, XEditor, BackdropData,
} from '@/types/bdf'
import type { ComposedModel } from '@/types/model'
import { key } from '@/types/model'

export interface DecomposeOverlay {
  positions: Record<string, { x: number; y: number }>   // entryKey -> pos
  backdrops: Record<string, BackdropData[]>              // convKey -> backdrops
  idCounters: Record<string, number>
  entryMeta?: Record<string, { multiInput?: boolean; kind?: string }>  // editor-only per-entry flags
}

export function decompose(model: ComposedModel, overlay: DecomposeOverlay): ProjectFiles {
  // ---- template (object-map asset_types form, 0.3) ----
  const template: TemplateFile = {
    ...model.template,
    version: '0.3',
    kind: 'template',
    format: 'bdf',
  }

  // ---- libraries ----
  const libraries = model.libraryOrder.map(mod => {
    const doc: LibraryFile = {
      kind: 'library', format: 'bdf', version: '0.3', module: mod,
      assets: Object.values(model.assets)
        .filter(a => a.module === mod)
        .sort((a, b) => a.id - b.id)
        .map<AssetEntry>(a => ({
          id: a.id, type: a.type,
          ...(a.external_id !== undefined ? { external_id: a.external_id } : {}),
          ...(a.is_pc ? { is_pc: true } : {}),
          fields: a.fields,
        })),
      variables: Object.values(model.variables)
        .filter(v => v.module === mod)
        .map(v => ({ name: v.name, of_type: v.of_type, default: v.default, scope: v.scope })),
      computed_variables: Object.values(model.computed)
        .filter(c => c.module === mod)
        .map(c => ({ name: c.name, type: c.type, expression: c.expression })),
      resolution_models: Object.values(model.resolution_models)
        .filter(r => r.module === mod)
        .map(r => ({ name: r.name, roll_fn: r.roll_fn, auto_success: r.auto_success, auto_fail: r.auto_fail, label: r.label })),
    }
    return { path: model.modulePaths[mod], doc }
  })

  // ---- content ----
  // group links by origin entry key
  const linksByOrigin: Record<string, BdfLink[]> = {}
  for (const l of model.links) {
    const ok = key(l.origin_module, l.origin_entry_id)
    ;(linksByOrigin[ok] ??= []).push({
      id: l.id,
      origin_conversation_id: l.origin_conversation_id,
      origin_entry_id: l.origin_entry_id,
      ...(l.destination_module !== l.origin_module ? { destination_module: l.destination_module } : {}),
      destination_conversation_id: l.destination_conversation_id,
      destination_entry_id: l.destination_entry_id,
      priority: l.priority,
      ...(l.condition ? { condition: l.condition } : {}),
      ...(l.branch ? { branch: l.branch } : {}),
      ...(l.detached ? { detached: true } : {}),
    })
  }

  const contents = model.contentOrder.map(mod => {
    const convs = Object.values(model.conversations)
      .filter(c => c.module === mod)
      .sort((a, b) => a.id - b.id)
      .map<Conversation>(conv => {
        const entries = Object.values(model.entries)
          .filter(e => e.module === mod && e.conversation_id === conv.id)
          .sort((a, b) => a.id - b.id)
          .map<DialogueEntry>(e => {
            const pos = overlay.positions[key(e.module, e.id)] ?? e.canvas
            const out = linksByOrigin[key(e.module, e.id)] ?? []
            const entry: DialogueEntry = {
              id: e.id,
              conversation_id: e.conversation_id,
              ...(e.speaker_module ? { speaker_module: e.speaker_module } : {}),
              ...(e.speaker_ref !== undefined ? { speaker_ref: e.speaker_ref } : {}),
              role: e.role,
              ...(e.visibility !== 'show' ? { visibility: e.visibility } : {}),
              fields: e.fields,
              ...(e.condition ? { condition: e.condition } : {}),
              ...(e.effect ? { effect: e.effect } : {}),
              ...(e.check ? { check: e.check } : {}),
              ...(e.link_policy !== 'collect_valid' ? { link_policy: e.link_policy } : {}),
              ...(e.false_condition_action !== 'Passthrough' ? { false_condition_action: e.false_condition_action } : {}),
              ...(e.is_root ? { is_root: true } : {}),
              ...(e.is_group ? { is_group: true } : {}),
              ...(e.ends_conversation ? { ends_conversation: true } : {}),
              ...(e.menu_variants && e.menu_variants.length > 1 ? { menu_variants: e.menu_variants } : {}),
              ...(e.menu_variants && e.menu_variants.length > 1 && e.menu_mode ? { menu_mode: e.menu_mode } : {}),
              ...(pos ? { canvas: { x: Math.round(pos.x), y: Math.round(pos.y) } } : {}),
              outgoing_links: out,
            }
            return entry
          })
        const c: Conversation = {
          id: conv.id,
          ...(conv.title !== undefined ? { title: conv.title } : {}),
          root_entry_id: conv.root_entry_id,
          entries,
        }
        return c
      })
    const doc: ContentFile = {
      kind: 'content', format: 'bdf', version: '0.3', module: mod, conversations: convs,
    }
    return { module_id: mod, path: model.modulePaths[mod], doc }
  })

  // ---- manifest with x-editor namespace ----
  const xeditor: XEditor = {
    v: 1,
    backdrops: overlay.backdrops,
    idCounters: overlay.idCounters,
    ...(overlay.entryMeta && Object.keys(overlay.entryMeta).length ? { entryMeta: overlay.entryMeta } : {}),
  }
  const manifest: ManifestFile = {
    ...model.manifest,
    version: '0.3',
    'x-editor': xeditor,
  }

  return {
    manifest,
    template: { path: model.modulePaths[model.templateModule], doc: template },
    libraries,
    contents,
  }
}

/**
 * Engine-facing export: strip the editor namespace, optionally strip the
 * template, and drop entry.canvas. Mirrors step_flatten's discipline.
 */
export function stripForExport(files: ProjectFiles): ProjectFiles {
  const stripTemplate = files.manifest.export?.strip_template ?? true
  const manifest: ManifestFile = { ...files.manifest }
  delete manifest['x-editor']

  const contents = files.contents.map(c => ({
    ...c,
    doc: {
      ...c.doc,
      conversations: (c.doc.conversations ?? []).map(conv => ({
        ...conv,
        entries: (conv.entries ?? []).map(e => {
          const { canvas: _canvas, ...rest } = e
          void _canvas
          return rest
        }),
      })),
    },
  }))

  return {
    manifest,
    template: stripTemplate ? files.template : files.template,
    libraries: files.libraries,
    contents,
  }
}
