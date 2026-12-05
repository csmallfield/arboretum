import { create } from 'zustand'
import type {
  ProjectFiles, BackdropData, BdfField, BdfCheck, AssetTypeDef, AssetFieldDef,
} from '@/types/bdf'
import type { ComposedModel, Key, Role, VarType, EntryRec, LinkRec, ConversationRec } from '@/types/model'
import { key, parseKey, ROLE_META, TEXT_FIELD_TITLE, findTextField } from '@/types/model'
import type { ProjectSnapshot } from '@/store/snapshot'
import { compose } from '@/lib/compose'
import { seedCounters, nextId } from '@/lib/idAllocator'
import { autoLayoutConversation } from '@/lib/layout'
import { portLayout } from '@/lib/ports'
import { resolveNodeKinds, kindById, TEMPLATE_1_KINDS, migrateNodeKinds } from '@/lib/nodeKinds'
import type { NodeKind } from '@/lib/nodeKinds'
import { WORLD_CENTER } from '@/lib/world'
import { useHistoryStore } from '@/store/historyStore'
import { useValidationStore } from '@/store/validationStore'
import { useSelectionStore } from '@/store/selectionStore'
import { useGraphStore } from '@/store/graphStore'
import { toast } from '@/store/toastStore'
import type { TemplatePreset } from '@/lib/templatePresets'
import { normalizeAssetTypes } from '@/lib/templatePresets'

/*
 * projectStore — the editor spine. Its state IS the composed model (design §2)
 * plus the editor overlay. There is intentionally NO card/entity/instance
 * model here (kickoff README, §5b): a node is a single dialogue entry.
 *
 * Undo discipline (ported from Scriptyard): discrete actions snapshot
 * immediately; text fields call snapshotProject() on focus so a typing session
 * is one undo step. recompute() runs validation after every model change.
 */

export const NODE_W = 240
export const NODE_H = 130
export const BACKDROP_MIN_W = 200
export const BACKDROP_MIN_H = 120

/* ─── copy / paste / duplicate engine ─────────────────────────────────────
 * Clipboard holds deep-cloned source entries + the links internal to that set
 * (links to outside nodes are intentionally dropped — they'd dangle). Both
 * duplicate and paste run the same clone, remapping ids into the target
 * conversation and offsetting positions.
 *
 * The one exception is a Branch's CASES: a case is authored logic (its
 * condition), not just a wire, so a copied Branch keeps every case even when
 * the case's target isn't part of the copy — it arrives DETACHED (condition
 * kept, no target), ready to be rewired. That's what makes a Branch reusable
 * ("route by faction" built once, pasted wherever it's needed). The default
 * exit is a fixed port, so a default wire to an outside node is simply dropped. */
type CloneSource = {
  entries: EntryRec[]
  links: LinkRec[]
  positions: Record<Key, { x: number; y: number }>
  entryMeta: Record<Key, { multiInput?: boolean; kind?: string }>
}
let clipboard: CloneSource | null = null
export function hasClipboard() { return clipboard !== null }

/** A link that is one of a Branch node's cases (not its default exit). */
function isBranchCase(m: ComposedModel, l: LinkRec): boolean {
  return m.entries[key(l.origin_module, l.origin_entry_id)]?.role === 'branch' && l.branch !== 'default'
}

/*
 * Remove links by id — EXCEPT a Branch's case links, which are detached
 * instead. A case port and its condition only ever disappear through explicit
 * deletion (the inspector's × / deleteLink); replacing a wire, re-pointing an
 * input, or deleting the case's target node just leaves the case wireless and
 * flagged in Problems. Check outcome refs (on_success/on_failure) pointing at
 * a link that is actually removed are cleared. Mutates `m`.
 */
function dropOrDetachLinks(m: ComposedModel, ids: Iterable<number>) {
  const rm = new Set(ids)
  if (rm.size === 0) return
  const removed = new Set<number>()
  m.links = m.links.filter(l => {
    if (!rm.has(l.id)) return true
    if (isBranchCase(m, l)) { l.detached = true; return true }
    removed.add(l.id)
    return false
  })
  if (removed.size === 0) return
  for (const e of Object.values(m.entries)) {
    if (!e.check) continue
    if (e.check.on_success != null && removed.has(e.check.on_success)) e.check.on_success = undefined
    if (e.check.on_failure != null && removed.has(e.check.on_failure)) e.check.on_failure = undefined
  }
}

function gatherSource(
  s: { model: ComposedModel; positions: Record<Key, { x: number; y: number }>; entryMeta: Record<Key, { multiInput?: boolean; kind?: string }> },
  keys: Key[],
): CloneSource {
  const entries = keys.map(k => s.model.entries[k]).filter(Boolean) as EntryRec[]
  const srcSet = new Set(entries.map(e => key(e.module, e.id)))
  // internal links, plus every case of a copied Branch (its target may be outside)
  const links = s.model.links.filter(l =>
    srcSet.has(key(l.origin_module, l.origin_entry_id)) &&
    (srcSet.has(key(l.destination_module, l.destination_entry_id)) || isBranchCase(s.model, l)))
  const positions: Record<Key, { x: number; y: number }> = {}
  const entryMeta: Record<Key, { multiInput?: boolean; kind?: string }> = {}
  for (const e of entries) {
    const k = key(e.module, e.id)
    positions[k] = s.positions[k] ?? e.canvas ?? { x: 0, y: 0 }
    if (s.entryMeta[k]) entryMeta[k] = { ...s.entryMeta[k] }
  }
  return { entries: structuredClone(entries), links: structuredClone(links), positions, entryMeta }
}

function clonePartial(
  base: { model: ComposedModel; idCounters: Record<string, number>; positions: Record<Key, { x: number; y: number }>; entryMeta: Record<Key, { multiInput?: boolean; kind?: string }> },
  src: CloneSource,
  target: { module: string; convId: number },
  offset: { x: number; y: number },
) {
  if (!src.entries.length) return null
  const model = structuredClone(base.model)
  const counters = { ...base.idCounters }
  const positions = { ...base.positions }
  const entryMeta = { ...base.entryMeta }
  const idMap = new Map<Key, Key>()
  for (const e of src.entries) {
    const nid = nextId(counters, target.module)
    idMap.set(key(e.module, e.id), key(target.module, nid))
  }
  const newKeys: Key[] = []
  for (const e of src.entries) {
    const ok = key(e.module, e.id)
    const nk = idMap.get(ok)!
    const { module, id } = parseKey(nk)
    const clone = structuredClone(e)
    clone.id = id; clone.module = module; clone.conversation_id = target.convId; clone.is_root = false
    model.entries[nk] = clone
    newKeys.push(nk)
    const sp = src.positions[ok] ?? { x: 0, y: 0 }
    positions[nk] = { x: sp.x + offset.x, y: sp.y + offset.y }
    if (src.entryMeta[ok]) entryMeta[nk] = { ...src.entryMeta[ok] }
  }
  const srcSet = new Set(src.entries.map(e => key(e.module, e.id)))
  // Link ids are global (see createLink): allocate past the project-wide max
  // so a clone never shares an identity with an existing wire.
  let nextLinkId = model.links.reduce((mx, l) => Math.max(mx, l.id), 0)
  const linkIdMap = new Map<number, number>()
  for (const l of src.links) {
    const ok = key(l.origin_module, l.origin_entry_id)
    const dk = key(l.destination_module, l.destination_entry_id)
    if (!srcSet.has(ok)) continue
    const internal = srcSet.has(dk)
    // only a Branch case may leave the copied set — it arrives detached
    if (!internal && (model.entries[idMap.get(ok)!]?.role !== 'branch' || l.branch === 'default')) continue
    const no = parseKey(idMap.get(ok)!)
    const lc = structuredClone(l)
    lc.id = ++nextLinkId
    linkIdMap.set(l.id, lc.id)
    lc.origin_module = no.module; lc.origin_entry_id = no.id; lc.origin_conversation_id = target.convId
    if (internal) {
      const nd = parseKey(idMap.get(dk)!)
      lc.destination_module = nd.module; lc.destination_entry_id = nd.id; lc.destination_conversation_id = target.convId
    } else {
      lc.detached = true   // destination left as the last-known target; ignored while detached
    }
    model.links.push(lc)
  }
  // a cloned check must point at the cloned outcome wires, not the originals
  for (const nk of newKeys) {
    const c = model.entries[nk].check
    if (!c) continue
    c.on_success = c.on_success != null ? linkIdMap.get(c.on_success) : undefined
    c.on_failure = c.on_failure != null ? linkIdMap.get(c.on_failure) : undefined
  }
  return { model, idCounters: counters, positions, entryMeta, newKeys }
}

interface ProjectState {
  model: ComposedModel | null
  positions: Record<Key, { x: number; y: number }>
  backdrops: Record<Key, BackdropData[]>     // keyed by conversation key
  idCounters: Record<string, number>
  entryMeta: Record<Key, { multiInput?: boolean; kind?: string }>   // editor-only per-entry flags
  loaded: boolean
  /** non-fatal notes from the last compose() (duplicate ids, module mismatches) */
  loadNotes: string[]

  loadProject: (files: ProjectFiles) => void

  // assets
  createAsset: (module: string, type: string) => Key | null
  updateAssetField: (assetKey: Key, title: string, value: string) => void
  setAssetExternalId: (assetKey: Key, value: string) => void
  setAssetType: (assetKey: Key, type: string) => void
  createAssetType: (name: string) => boolean
  renameAssetType: (oldName: string, newName: string) => boolean
  deleteAssetType: (name: string) => boolean
  updateAssetType: (name: string, patch: Partial<{ label: string; icon: string }>) => void
  setAssetTypeFields: (name: string, fields: AssetFieldDef[]) => void
  addAssetField: (assetKey: Key, field: BdfField) => void
  removeAssetField: (assetKey: Key, title: string) => void
  setAssetIsPc: (assetKey: Key, value: boolean) => void
  deleteAsset: (assetKey: Key) => void

  // entries
  /** `connectFrom`: also wire that node's continuation port into the new node
   *  (same undo step) — see autoConnectOrigin. */
  createEntry: (convKey: Key, role: Role, pos: { x: number; y: number }, kindId?: string, connectFrom?: Key | null) => Key | null
  setEntryKind: (entryKey: Key, kindId: string) => void
  updateEntryField: (entryKey: Key, title: string, value: string) => void
  setHubMenu: (entryKey: Key, patch: { variants?: string[]; mode?: 'clamp' | 'cycle' | 'random' }) => void
  setEntryFields: (entryKey: Key, fields: BdfField[]) => void
  updateEntryMeta: (entryKey: Key, patch: Partial<{
    role: Role; visibility: 'show' | 'hide' | 'locked';
    speaker_module?: string; speaker_ref?: number;
    condition: string | null; effect: string | null;
    link_policy: 'first_true' | 'collect_valid';
    false_condition_action: 'Block' | 'Passthrough';
    ends_conversation: boolean;
  }>) => void
  setEntryMultiInput: (entryKey: Key, value: boolean) => void
  updateCheck: (entryKey: Key, check: BdfCheck | null) => void
  setRootEntry: (entryKey: Key) => void
  deleteEntries: (entryKeys: Key[]) => void
  moveEntries: (updates: { key: Key; pos: { x: number; y: number } }[]) => void
  autoLayout: (convKey: Key, heights?: Record<Key, number>) => void
  copyEntries: (keys: Key[]) => number
  pasteEntries: (targetConvKey: Key, anchor?: { x: number; y: number }) => Key[]
  duplicateEntries: (keys: Key[]) => Key[]

  // links
  createLink: (originKey: Key, destKey: Key, fromPort: string) => number | null
  reconnectLink: (linkId: number, newDestKey: Key | null) => void
  deleteLink: (id: number) => void
  updateLink: (id: number, patch: Partial<{ priority: 'High' | 'Normal' | 'Low'; condition: string | null; branch: 'true' | 'false' }>) => void
  moveSwitchCase: (entryKey: Key, linkId: number, dir: -1 | 1) => void

  // conversations
  createConversation: (module: string, title: string) => Key | null
  setConversationTitle: (convKey: Key, title: string) => void

  // modules (content)
  createModule: (moduleId: string) => string | null
  renameModule: (oldId: string, newId: string) => boolean
  deleteModule: (moduleId: string) => boolean

  // variables (expression vocabulary)
  createVariable: (name: string, type?: VarType, scope?: 'global' | 'conversation' | 'temp') => boolean
  updateVariable: (name: string, patch: Partial<{ type: VarType; scope: 'global' | 'conversation' | 'temp'; hint: string; members: string[]; default: unknown }>) => void
  deleteVariable: (name: string) => void
  renameVariable: (oldName: string, newName: string) => boolean
  applyTemplatePreset: (preset: TemplatePreset) => void

  // resolution models (check systems)
  createResolutionModel: (name: string, roll_fn?: string, label?: string) => boolean
  deleteResolutionModel: (name: string) => void
  updateResolutionModel: (name: string, patch: Partial<{ description: string }>) => void

  // node archetypes (the template's authoring opinion)
  createNodeKind: () => string | null
  updateNodeKind: (id: string, patch: Partial<NodeKind>) => void
  deleteNodeKind: (id: string) => void

  // backdrops (editor-only, design §5a)
  createBackdrop: (convKey: Key, pos: { x: number; y: number }, size: { width: number; height: number }) => void
  updateBackdrop: (convKey: Key, id: string, patch: Partial<BackdropData>) => void
  deleteBackdrop: (convKey: Key, id: string) => void

  undo: () => void
  redo: () => void
}

function snapshotOf(s: ProjectState): ProjectSnapshot {
  return structuredClone({
    model: s.model!, positions: s.positions, backdrops: s.backdrops, idCounters: s.idCounters,
    entryMeta: s.entryMeta,
  })
}

function defaultForType(t: VarType): unknown {
  switch (t) {
    case 'bool': return false
    case 'int': case 'float': return 0
    case 'string': return ''
    case 'enum': return null
  }
}

function defaultFieldsForRole(role: Role): BdfField[] {
  switch (role) {
    case 'say': return [{ title: TEXT_FIELD_TITLE, value: '', type: 'Text' }]
    case 'choice': return [{ title: TEXT_FIELD_TITLE, value: '', type: 'Text' }]
    case 'hub': return [{ title: TEXT_FIELD_TITLE, value: '', type: 'Text' }]
    default: return []
  }
}

/** When a check is added to a node that already has an exit, bind that exit to
 *  the success port (least-surprising default). Returns bound link id or null. */
function autoBindCheckSuccess(m: ComposedModel, entryKey: Key): number | null {
  const e = m.entries[entryKey]
  if (!e?.check || e.check.on_success != null) return null
  const out = m.links
    .filter(l => l.origin_module === e.module && l.origin_entry_id === e.id)
    .sort((a, b) => a.id - b.id)
  if (!out.length) return null
  e.check.on_success = out[0].id
  return out[0].id
}

/** Ensure the model's template owns a concrete node_kinds set (forking the
 *  built-in template-1 defaults on first edit), and return it for mutation. */
function forkTemplateKinds(m: ComposedModel): NodeKind[] {
  const t = m.template as { node_kinds?: NodeKind[] }
  if (!Array.isArray(t.node_kinds) || t.node_kinds.length === 0) {
    t.node_kinds = structuredClone(TEMPLATE_1_KINDS)
  }
  return t.node_kinds
}

/** Build a fresh link record origin → dest leaving `fromPort`. Link ids are
 *  GLOBAL (see createLink), so the caller passes the allocated id. */
function newLinkRec(id: number, origin: EntryRec, dest: EntryRec, fromPort: string): LinkRec {
  return {
    id,
    origin_module: origin.module,
    origin_conversation_id: origin.conversation_id,
    origin_entry_id: origin.id,
    destination_module: dest.module,
    destination_conversation_id: dest.conversation_id,
    destination_entry_id: dest.id,
    priority: 'Normal',
    condition: null,
    ...(fromPort === 'true' || fromPort === 'false' ? { branch: fromPort } : {}),
    ...(fromPort === 'default' ? { branch: 'default' as const } : {}),
  }
}

function defaultFieldsForAssetType(def: AssetTypeDef | undefined): BdfField[] {
  if (!def || !def.fields) return [{ title: 'DisplayName', value: '', type: 'Text' }]
  return def.fields.map((fd: AssetFieldDef) => ({
    title: fd.title, value: fd.default ?? '', type: fd.type,
  }))
}

export const useProjectStore = create<ProjectState>((set, get) => {
  const snapshot = () => {
    const s = get()
    if (s.model) useHistoryStore.getState().push(snapshotOf(s))
  }
  const afterMutate = () => useValidationStore.getState().recompute(get().model, get().loadNotes)

  const withModel = (fn: (m: ComposedModel) => ComposedModel) =>
    set(s => (s.model ? { model: fn(structuredClone(s.model)) } : s))

  return {
    model: null,
    positions: {},
    backdrops: {},
    idCounters: {},
    entryMeta: {},
    loaded: false,
    loadNotes: [],

    loadProject: (files) => {
      const { model, errors: loadNotes } = compose(files)
      // bring a forked archetype set saved by an older build up to date
      const tpl = model.template as { node_kinds?: NodeKind[] }
      if (Array.isArray(tpl.node_kinds)) tpl.node_kinds = migrateNodeKinds(tpl.node_kinds)
      const counters = seedCounters(model)
      const positions: Record<Key, { x: number; y: number }> = {}
      for (const e of Object.values(model.entries)) {
        if (e.canvas) positions[key(e.module, e.id)] = { x: e.canvas.x, y: e.canvas.y }
      }
      // fill gaps per conversation with layered auto-layout
      for (const conv of Object.values(model.conversations)) {
        const ck = key(conv.module, conv.id)
        const auto = autoLayoutConversation(model, ck)
        for (const [k, p] of Object.entries(auto)) {
          if (!positions[k]) positions[k] = p
        }
      }
      const backdrops = structuredClone(model.manifest['x-editor']?.backdrops ?? {})
      const entryMeta = structuredClone(model.manifest['x-editor']?.entryMeta ?? {})
      useHistoryStore.getState().reset()
      set({ model, positions, backdrops, idCounters: counters, entryMeta, loaded: true, loadNotes })
      afterMutate()
    },

    // ---------------- assets ----------------
    createAsset: (module, type) => {
      const s = get(); if (!s.model) return null
      snapshot()
      const counters = { ...s.idCounters }
      const id = nextId(counters, module)
      const def = (s.model.template.asset_types as Record<string, AssetTypeDef>)?.[type]
      const k = key(module, id)
      withModel(m => {
        m.assets[k] = { module, id, type, external_id: `${type.toLowerCase()}_${id}`, is_pc: false, fields: defaultFieldsForAssetType(def) }
        return m
      })
      set({ idCounters: counters })
      afterMutate()
      return k
    },

    updateAssetField: (assetKey, title, value) => {
      withModel(m => {
        const a = m.assets[assetKey]; if (!a) return m
        const f = a.fields.find(f => f.title === title)
        if (f) f.value = value
        else a.fields.push({ title, value, type: 'Text' })
        return m
      })
      afterMutate()
    },

    setAssetExternalId: (assetKey, value) => {
      withModel(m => { const a = m.assets[assetKey]; if (a) a.external_id = value; return m })
      afterMutate()
    },

    setAssetType: (assetKey, type) => {
      snapshot()
      withModel(m => { const a = m.assets[assetKey]; if (a) a.type = type; return m })
      afterMutate()
    },

    // ---------------- library categories (asset types) ----------------
    createAssetType: (raw) => {
      const s = get(); if (!s.model) return false
      const name = raw.trim()
      if (!/^[A-Za-z][A-Za-z0-9_ ]*$/.test(name)) { toast.error('Category name: start with a letter, then letters/digits/spaces'); return false }
      const types = (s.model.template.asset_types ?? {}) as Record<string, AssetTypeDef>
      if (Object.keys(types).some(t => t.toLowerCase() === name.toLowerCase())) { toast.error(`Category "${name}" already exists`); return false }
      snapshot()
      withModel(m => { (m.template.asset_types as Record<string, AssetTypeDef>)[name] = {}; return m })
      afterMutate()
      toast.success(`Created category "${name}"`)
      return true
    },

    renameAssetType: (oldName, raw) => {
      const s = get(); if (!s.model) return false
      const name = raw.trim()
      const types = (s.model.template.asset_types ?? {}) as Record<string, AssetTypeDef>
      if (!types[oldName]) return false
      if (name === oldName) return true
      if (!/^[A-Za-z][A-Za-z0-9_ ]*$/.test(name)) { toast.error('Invalid category name'); return false }
      if (Object.keys(types).some(t => t.toLowerCase() === name.toLowerCase())) { toast.error(`Category "${name}" already exists`); return false }
      snapshot()
      withModel(m => {
        const at = m.template.asset_types as Record<string, AssetTypeDef>
        at[name] = at[oldName]; delete at[oldName]
        for (const a of Object.values(m.assets)) if (a.type === oldName) a.type = name   // re-point assets
        return m
      })
      afterMutate()
      toast.success(`Renamed category to "${name}"`)
      return true
    },

    deleteAssetType: (name) => {
      const s = get(); if (!s.model) return false
      const inUse = Object.values(s.model.assets).filter(a => a.type === name).length
      if (inUse) { toast.error(`Can't delete "${name}" — ${inUse} asset${inUse === 1 ? '' : 's'} still use it`); return false }
      snapshot()
      withModel(m => { delete (m.template.asset_types as Record<string, AssetTypeDef>)[name]; return m })
      afterMutate()
      toast.success(`Deleted category "${name}"`)
      return true
    },

    updateAssetType: (name, patch) => {
      snapshot()
      withModel(m => {
        const at = m.template.asset_types as Record<string, AssetTypeDef>
        const def = at[name]; if (!def) return m
        if (patch.label !== undefined) def.label = patch.label.trim() || undefined
        if (patch.icon !== undefined) def.icon = patch.icon.trim() || undefined
        return m
      })
      afterMutate()
    },

    // Author a category's field schema. New assets of this category are seeded
    // from it (defaultFieldsForAssetType), and the asset inspector renders the
    // declared schema, so changes here surface on existing assets too — their
    // stored values are preserved, declared-but-empty fields just show blank.
    setAssetTypeFields: (name, fields) => {
      snapshot()
      withModel(m => {
        const at = m.template.asset_types as Record<string, AssetTypeDef>
        const def = at[name]; if (!def) return m
        def.fields = fields.length ? fields : undefined
        return m
      })
      afterMutate()
    },

    addAssetField: (assetKey, field) => {
      snapshot()
      withModel(m => { const a = m.assets[assetKey]; if (a && !a.fields.some(f => f.title === field.title)) a.fields.push(field); return m })
      afterMutate()
    },

    removeAssetField: (assetKey, title) => {
      snapshot()
      withModel(m => { const a = m.assets[assetKey]; if (a) a.fields = a.fields.filter(f => f.title !== title); return m })
      afterMutate()
    },

    // ---------------- entries ----------------
    setAssetIsPc: (assetKey, value) => {
      snapshot()
      withModel(m => {
        if (value) for (const a of Object.values(m.assets)) a.is_pc = false  // exclusive
        const a = m.assets[assetKey]; if (a) a.is_pc = value
        return m
      })
      afterMutate()
    },

    deleteAsset: (assetKey) => {
      snapshot()
      // leave any speaker references dangling on purpose — the validator then
      // flags entries whose speaker no longer resolves, rather than silently
      // mutating those entries.
      withModel(m => { delete m.assets[assetKey]; return m })
      afterMutate()
    },

    copyEntries: (keys) => {
      const s = get(); if (!s.model) return 0
      const src = gatherSource({ model: s.model, positions: s.positions, entryMeta: s.entryMeta }, keys)
      if (!src.entries.length) return 0
      clipboard = src
      toast.success(`Copied ${src.entries.length} node${src.entries.length > 1 ? 's' : ''}`)
      return src.entries.length
    },

    duplicateEntries: (keys) => {
      const s = get(); if (!s.model) return []
      const src = gatherSource({ model: s.model, positions: s.positions, entryMeta: s.entryMeta }, keys)
      if (!src.entries.length) return []
      const conv = s.model.conversations[key(src.entries[0].module, src.entries[0].conversation_id)]
      if (!conv) return []
      snapshot()
      const part = clonePartial(
        { model: s.model, idCounters: s.idCounters, positions: s.positions, entryMeta: s.entryMeta },
        src, { module: conv.module, convId: conv.id }, { x: 40, y: 40 })
      if (!part) return []
      set({ model: part.model, idCounters: part.idCounters, positions: part.positions, entryMeta: part.entryMeta })
      afterMutate()
      useSelectionStore.getState().selectMany(part.newKeys)
      return part.newKeys
    },

    pasteEntries: (targetConvKey, anchor) => {
      const s = get(); if (!s.model || !clipboard) return []
      const tc = s.model.conversations[targetConvKey]; if (!tc) return []
      // anchor mode places the group's top-left at the cursor; otherwise nudge.
      let offset = { x: 24, y: 24 }
      if (anchor) {
        const xs = Object.values(clipboard.positions).map(p => p.x)
        const ys = Object.values(clipboard.positions).map(p => p.y)
        offset = { x: anchor.x - Math.min(...xs), y: anchor.y - Math.min(...ys) }
      }
      snapshot()
      const part = clonePartial(
        { model: s.model, idCounters: s.idCounters, positions: s.positions, entryMeta: s.entryMeta },
        clipboard, { module: tc.module, convId: tc.id }, offset)
      if (!part) return []
      set({ model: part.model, idCounters: part.idCounters, positions: part.positions, entryMeta: part.entryMeta })
      afterMutate()
      useSelectionStore.getState().selectMany(part.newKeys)
      return part.newKeys
    },

    createEntry: (convKey, role, pos, kindId, connectFrom) => {
      const s = get(); if (!s.model) return null
      const conv = s.model.conversations[convKey]; if (!conv) return null
      const origin = connectFrom ? s.model.entries[connectFrom] : undefined
      const fromPort = origin ? autoConnectPort(origin, s.model.links) : null
      snapshot()
      const counters = { ...s.idCounters }
      const id = nextId(counters, conv.module)
      const k = key(conv.module, id)
      const kind = kindId ? kindById(resolveNodeKinds(s.model), kindId) : undefined
      // Player-spoken nodes (choice/hub) default their speaker to the PC asset
      // if one is marked is_pc — the common case in single-protagonist dialogue.
      const pc = (role === 'choice' || role === 'hub')
        ? Object.values(s.model.assets).find(a => a.is_pc)
        : undefined
      const needsCheck = !!kind?.fields.includes('check')
      withModel(m => {
        m.entries[k] = {
          module: conv.module, id, conversation_id: conv.id,
          ...(pc ? { speaker_module: pc.module, speaker_ref: pc.id } : {}),
          role, visibility: 'show',
          condition: null, effect: null,
          link_policy: role === 'branch' ? 'first_true' : 'collect_valid', false_condition_action: 'Passthrough',
          is_root: false, ends_conversation: false,
          fields: defaultFieldsForRole(role),
          check: needsCheck
            ? { input: '', resolution: Object.keys(m.resolution_models)[0] ?? '', difficulty: '', persistence: 'retryable' }
            : null,
          canvas: { x: Math.round(pos.x), y: Math.round(pos.y) },
        }
        // auto-connect: inside the same mutation, so create + wire = one undo
        if (origin && fromPort) {
          const linkId = m.links.reduce((mx, l) => Math.max(mx, l.id), 0) + 1
          m.links.push(newLinkRec(linkId, origin, m.entries[k], fromPort))
        }
        return m
      })
      set(st => ({
        idCounters: counters,
        positions: { ...st.positions, [k]: pos },
        ...(kindId ? { entryMeta: { ...st.entryMeta, [k]: { ...st.entryMeta[k], kind: kindId } } } : {}),
      }))
      afterMutate()
      return k
    },

    setEntryKind: (entryKey, kindId) => {
      const s = get(); if (!s.model) return
      const kind = kindById(resolveNodeKinds(s.model), kindId); if (!kind) return
      snapshot()
      let bound: number | null = null
      withModel(m => {
        const e = m.entries[entryKey]; if (!e) return m
        const has = (f: string) => kind.fields.includes(f as never)
        e.role = kind.role
        if (kind.role === 'branch') e.link_policy = 'first_true'
        // clear payload the new archetype won't surface — no hidden data lurking
        if (!has('condition')) e.condition = null
        if (!has('effect')) e.effect = null
        if (!has('check')) e.check = null
        if (!has('text')) e.fields = []
        else if (e.fields.length === 0) e.fields = defaultFieldsForRole(kind.role)
        // give check-bearing archetypes an empty check, then bind any existing
        // exit to its success port (least-surprising default)
        if (has('check') && !e.check) {
          e.check = { input: '', resolution: Object.keys(m.resolution_models)[0] ?? '', difficulty: '', persistence: 'retryable' }
          bound = autoBindCheckSuccess(m, entryKey)
        }
        return m
      })
      set(st => ({ entryMeta: { ...st.entryMeta, [entryKey]: { ...st.entryMeta[entryKey], kind: kindId } } }))
      afterMutate()
      if (bound != null) toast.info('Existing exit assigned to the check\u2019s success port')
    },

    updateEntryField: (entryKey, title, value) => {
      withModel(m => {
        const e = m.entries[entryKey]; if (!e) return m
        const f = e.fields.find(f => f.title === title)
        if (f) f.value = value
        else e.fields.push({ title, value, type: 'Text' })
        return m
      })
      afterMutate()
    },

    setEntryFields: (entryKey, fields) => {
      snapshot()
      withModel(m => { const e = m.entries[entryKey]; if (e) e.fields = fields; return m })
      afterMutate()
    },

    // Hub iteration prompts. variants[0] is the first-visit line and is mirrored
    // into the entry's MenuText/DialogueText field so everything that reads the
    // prompt (node body, validation) stays correct. A single variant collapses
    // back to the plain text field (menu_variants cleared) to keep data minimal.
    setHubMenu: (entryKey, patch) => {
      snapshot()
      withModel(m => {
        const e = m.entries[entryKey]; if (!e) return m
        let variants = patch.variants ?? e.menu_variants ?? []
        variants = variants.map(v => v ?? '')
        if (variants.length > 1) {
          e.menu_variants = variants
          e.menu_mode = patch.mode ?? e.menu_mode ?? 'clamp'
        } else {
          delete e.menu_variants
          delete e.menu_mode
        }
        if (patch.mode && e.menu_variants) e.menu_mode = patch.mode
        // mirror the first-visit line into the prompt field
        const first = variants[0] ?? ''
        const tf = findTextField(e.fields)
        if (tf) tf.value = first
        else e.fields.push({ title: TEXT_FIELD_TITLE, value: first, type: 'Text' })
        return m
      })
      afterMutate()
    },

    updateEntryMeta: (entryKey, patch) => {
      snapshot()
      withModel(m => { const e = m.entries[entryKey]; if (e) Object.assign(e, patch); return m })
      afterMutate()
    },

    setEntryMultiInput: (entryKey, value) => {
      snapshot()
      set(st => ({ entryMeta: { ...st.entryMeta, [entryKey]: { ...st.entryMeta[entryKey], multiInput: value } } }))
      afterMutate()
    },

    updateCheck: (entryKey, check) => {
      snapshot()
      let bound: number | null = null
      withModel(m => {
        const e = m.entries[entryKey]; if (!e) return m
        const wasNull = !e.check
        e.check = check
        if (wasNull && check) bound = autoBindCheckSuccess(m, entryKey)
        return m
      })
      afterMutate()
      if (bound != null) toast.info('Existing exit assigned to the check\u2019s success port')
    },

    setRootEntry: (entryKey) => {
      snapshot()
      withModel(m => {
        const e = m.entries[entryKey]; if (!e) return m
        const ck = key(e.module, e.conversation_id)
        const conv = m.conversations[ck]; if (!conv) return m
        // clear old root flag
        for (const other of Object.values(m.entries)) {
          if (other.module === e.module && other.conversation_id === e.conversation_id) other.is_root = false
        }
        e.is_root = true
        conv.root_entry_id = e.id
        return m
      })
      afterMutate()
    },

    deleteEntries: (entryKeys) => {
      if (entryKeys.length === 0) return
      snapshot()
      const kill = new Set(entryKeys)
      withModel(m => {
        for (const k of entryKeys) delete m.entries[k]
        // drop links touching deleted entries (either end) — except a surviving
        // Branch's cases into a deleted node, which stay as detached cases
        dropOrDetachLinks(m, m.links
          .filter(l => kill.has(key(l.origin_module, l.origin_entry_id)) || kill.has(key(l.destination_module, l.destination_entry_id)))
          .map(l => l.id))
        return m
      })
      set(st => {
        const positions = { ...st.positions }
        for (const k of entryKeys) delete positions[k]
        return { positions }
      })
      afterMutate()
    },

    moveEntries: (updates) => {
      if (updates.length === 0) return
      snapshot()
      set(st => {
        const positions = { ...st.positions }
        for (const u of updates) positions[u.key] = u.pos
        return { positions }
      })
      // mirror to model.canvas immediately (kept in sync for save)
      withModel(m => {
        for (const u of updates) {
          const e = m.entries[u.key]; if (e) e.canvas = { x: Math.round(u.pos.x), y: Math.round(u.pos.y) }
        }
        return m
      })
    },

    // Re-lay-out a whole conversation (toolbar button). The layout is anchored
    // so the root keeps its current spot — the graph tidies in place instead of
    // jumping to the world centre, away from its backdrops. One moveEntries
    // call = one undo step.
    autoLayout: (convKey, heights) => {
      const s = get(); if (!s.model) return
      const conv = s.model.conversations[convKey]; if (!conv) return
      const laid = autoLayoutConversation(s.model, convKey, heights)
      const rootKey = key(conv.module, conv.root_entry_id)
      const anchor = s.positions[rootKey] && laid[rootKey]
        ? { x: s.positions[rootKey].x - laid[rootKey].x, y: s.positions[rootKey].y - laid[rootKey].y }
        : { x: 0, y: 0 }
      get().moveEntries(Object.entries(laid).map(([k, p]) => ({ key: k, pos: { x: p.x + anchor.x, y: p.y + anchor.y } })))
    },

    // ---------------- links ----------------
    createLink: (originKey, destKey, fromPort) => {
      const s = get(); if (!s.model) return null
      const origin = s.model.entries[originKey]
      const dest = s.model.entries[destKey]
      if (!origin || !dest) return null
      // Dragging from an existing switch case port (L{id}) re-points that case's
      // wire rather than spawning a second wire from one case — and preserves
      // its condition. The spare 'out' port creates a fresh case.
      const caseMatch = origin.role === 'branch' && /^L(\d+)$/.exec(fromPort)
      if (caseMatch) { get().reconnectLink(Number(caseMatch[1]), destKey); return Number(caseMatch[1]) }
      // self-loop allowed (hub re-entry); duplicate exact link guarded
      snapshot()

      // Connection cardinality:
      //  - OUTPUTS fan out freely. The only single-occupancy outputs are a
      //    check's success/failure, because the format stores those as scalar
      //    link ids (on_success/on_failure) — so a new wire there replaces.
      //  - INPUTS are single by default: drawing into an already-connected
      //    node replaces its incoming link. The exception is `hub`, the
      //    convergence role (design §8: the wheel centre other nodes jump back
      //    to), which gathers many inputs.
      const replaceIds: number[] = []
      if (fromPort === 'success' && origin.check?.on_success != null) replaceIds.push(origin.check.on_success)
      if (fromPort === 'failure' && origin.check?.on_failure != null) replaceIds.push(origin.check.on_failure)
      // a switch has exactly one default exit — a new default wire replaces it
      if (fromPort === 'default') {
        for (const l of s.model.links) {
          if (l.origin_module === origin.module && l.origin_entry_id === origin.id && l.branch === 'default') replaceIds.push(l.id)
        }
      }
      if (!acceptsMultiInput(dest, s.entryMeta[destKey])) {
        for (const l of s.model.links) {
          if (!l.detached && l.destination_module === dest.module && l.destination_entry_id === dest.id) replaceIds.push(l.id)
        }
      }

      // Link ids are GLOBAL — unique across every module and conversation. The
      // editor keys edges by id alone (edge:${id}, the linkPort map, deletion),
      // so per-module ids collided across modules and made two unrelated wires
      // share one identity. max-of-all + 1 guarantees a fresh, project-wide id.
      const id = s.model.links.reduce((mx, l) => Math.max(mx, l.id), 0) + 1
      withModel(m => {
        // a replaced wire that was another Branch's case is detached, not lost
        dropOrDetachLinks(m, replaceIds)
        m.links.push(newLinkRec(id, origin, dest, fromPort))
        // wire check ports
        const e = m.entries[originKey]
        if (e && e.check) {
          if (fromPort === 'success') e.check.on_success = id
          else if (fromPort === 'failure') e.check.on_failure = id
        }
        return m
      })
      afterMutate()
      return id
    },

    deleteLink: (id) => {
      snapshot()
      withModel(m => {
        m.links = m.links.filter(l => l.id !== id)
        for (const e of Object.values(m.entries)) {
          if (e.check) {
            if (e.check.on_success === id) e.check.on_success = undefined
            if (e.check.on_failure === id) e.check.on_failure = undefined
          }
        }
        return m
      })
      afterMutate()
    },

    updateLink: (id, patch) => {
      snapshot()
      withModel(m => { const l = m.links.find(l => l.id === id); if (l) Object.assign(l, patch); return m })
      afterMutate()
    },

    // Re-point an existing wire WITHOUT losing it (preserves id, condition,
    // branch, priority). newDestKey = the new target; null = disconnect. A
    // disconnected switch case is kept (detached) and flagged in Problems —
    // rerouting must never silently destroy an authored case. Other roles
    // delete on disconnect, as before. The same rule covers a case that gets
    // displaced from a single-input target (see dropOrDetachLinks).
    reconnectLink: (linkId, newDestKey) => {
      const s = get(); if (!s.model) return
      const link = s.model.links.find(l => l.id === linkId); if (!link) return
      const origin = s.model.entries[key(link.origin_module, link.origin_entry_id)]
      snapshot()
      if (newDestKey) {
        const dest = s.model.entries[newDestKey]; if (!dest) { afterMutate(); return }
        const multi = acceptsMultiInput(dest, s.entryMeta[newDestKey])
        withModel(m => {
          if (!multi) {
            // single-input target: its current wire is replaced (a Branch case
            // wired there is detached, keeping its condition)
            dropOrDetachLinks(m, m.links
              .filter(l => l.id !== linkId && !l.detached && l.destination_module === dest.module && l.destination_entry_id === dest.id)
              .map(l => l.id))
          }
          const l = m.links.find(x => x.id === linkId); if (!l) return m
          l.destination_module = dest.module
          l.destination_conversation_id = dest.conversation_id
          l.destination_entry_id = dest.id
          delete l.detached
          return m
        })
      } else {
        const isSwitchCase = origin?.role === 'branch' && link.branch !== 'default'
        if (isSwitchCase) {
          withModel(m => { const l = m.links.find(x => x.id === linkId); if (l) l.detached = true; return m })
          toast.info('Case kept without a target — rewire it or delete it in the inspector')
        } else {
          withModel(m => { dropOrDetachLinks(m, [linkId]); return m })
        }
      }
      afterMutate()
    },

    // reorder a switch's case (its precedence = array order among case links)
    moveSwitchCase: (entryKey, linkId, dir) => {
      const s = get(); if (!s.model) return
      const e = s.model.entries[entryKey]; if (!e) return
      snapshot()
      withModel(m => {
        const cases = m.links.filter(l => l.origin_module === e.module && l.origin_entry_id === e.id && l.branch !== 'default')
        const at = cases.findIndex(l => l.id === linkId)
        const to = at + dir
        if (at < 0 || to < 0 || to >= cases.length) return m
        const ai = m.links.findIndex(l => l.id === cases[at].id)
        const bi = m.links.findIndex(l => l.id === cases[to].id)
        ;[m.links[ai], m.links[bi]] = [m.links[bi], m.links[ai]]
        return m
      })
      afterMutate()
    },

    // Apply a named template preset. Archetypes (the workflow opinion) are
    // REPLACED outright; the vocabulary (variable / check / asset types) is only
    // ADDED to — preset definitions win on a name clash, existing extras are
    // kept, nothing is removed. So switching templates can't orphan a variable
    // or asset that referenced a type the new preset doesn't define.
    applyTemplatePreset: (preset) => {
      const s = get(); if (!s.model) return
      snapshot()
      withModel(m => {
        const t = m.template
        t.node_kinds = migrateNodeKinds(structuredClone(preset.node_kinds))
        if (preset.check_presets) t.check_presets = { ...(t.check_presets ?? {}), ...preset.check_presets }
        if (preset.asset_types) {
          const presetCats = normalizeAssetTypes(preset.asset_types)
          const merged = { ...(t.asset_types ?? {}) }
          // additive: bring categories the project lacks WITH their full schema;
          // never clobber a category the author already defines locally.
          for (const [nm, def] of Object.entries(presetCats)) {
            if (!merged[nm]) merged[nm] = structuredClone(def)
          }
          t.asset_types = merged
        }
        // #2 seed shared content modules (empty) that don't exist yet
        if (preset.modules?.length) {
          for (const raw of preset.modules) {
            const id = raw.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_').replace(/^_+|_+$/g, '')
            if (!id || m.modules[id]) continue
            const path = `content/${id}.bdf.json`
            m.modules[id] = 'content'
            m.modulePaths[id] = path
            m.contentOrder.push(id)
            m.manifest.content.push({ module_id: id, path, load_mode: 'eager' })
          }
        }
        // #2 seed the resolver set checks may call (held in the first library module)
        if (preset.resolutions) {
          const mod = m.libraryOrder[0]
          if (mod) {
            for (const [name, r] of Object.entries(preset.resolutions)) {
              if (m.resolution_models[name]) continue
              m.resolution_models[name] = {
                name, module: mod,
                roll_fn: r.roll_fn || undefined, label: r.label || undefined,
                auto_success: r.auto_success || undefined, auto_fail: r.auto_fail || undefined,
              }
            }
          }
        }
        return m
      })
      afterMutate()
      // seeded modules need id counters
      if (preset.modules?.length) {
        set(st => {
          const next = { ...st.idCounters }
          for (const id of Object.keys(st.model?.modules ?? {})) if (next[id] === undefined) next[id] = 0
          return { idCounters: next }
        })
      }
      toast.success(`Applied template: ${preset.name}`)
    },
    createConversation: (module, title) => {
      const s = get(); if (!s.model) return null
      if (s.model.modules[module] !== 'content') return null
      snapshot()
      const counters = { ...s.idCounters }
      const convId = nextId(counters, module)
      const rootId = nextId(counters, module)
      const ck = key(module, convId)
      const rk = key(module, rootId)
      withModel(m => {
        m.conversations[ck] = { module, id: convId, title, root_entry_id: rootId }
        m.entries[rk] = {
          module, id: rootId, conversation_id: convId,
          role: 'say', visibility: 'show', condition: null, effect: null,
          link_policy: 'collect_valid', false_condition_action: 'Passthrough',
          is_root: true, ends_conversation: false,
          fields: [{ title: TEXT_FIELD_TITLE, value: '', type: 'Text' }], check: null,
          canvas: { x: WORLD_CENTER - NODE_W / 2, y: WORLD_CENTER - NODE_H / 2 },
        }
        return m
      })
      set(st => ({ idCounters: counters, positions: { ...st.positions, [rk]: { x: WORLD_CENTER - NODE_W / 2, y: WORLD_CENTER - NODE_H / 2 } } }))
      afterMutate()
      return ck
    },

    setConversationTitle: (convKey, title) => {
      snapshot()
      withModel(m => { const c = m.conversations[convKey]; if (c) c.title = title; return m })
      afterMutate()
    },

    createModule: (rawId) => {
      const s = get(); if (!s.model) return null
      const id = rawId.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_').replace(/^_+|_+$/g, '')
      if (!id) { toast.error('Module id cannot be empty'); return null }
      if (s.model.modules[id]) { toast.error(`Module "${id}" already exists`); return null }
      snapshot()
      const path = `content/${id}.bdf.json`
      withModel(m => {
        m.modules[id] = 'content'
        m.modulePaths[id] = path
        m.contentOrder.push(id)
        m.manifest.content.push({ module_id: id, path, load_mode: 'eager' })
        return m
      })
      set(st => ({ idCounters: { ...st.idCounters, [id]: 0 } }))
      afterMutate()
      toast.success(`Created module "${id}"`)
      return id
    },

    renameModule: (oldId, rawNew) => {
      const s = get(); if (!s.model) return false
      const newId = rawNew.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_').replace(/^_+|_+$/g, '')
      if (!newId || newId === oldId) return false
      if (s.model.modules[oldId] !== 'content') { toast.error('Only content modules can be renamed'); return false }
      if (s.model.modules[newId]) { toast.error(`Module "${newId}" already exists`); return false }
      snapshot()
      const model = structuredClone(s.model)
      const newPath = `content/${newId}.bdf.json`
      // module registry / provenance
      delete model.modules[oldId]; model.modules[newId] = 'content'
      delete model.modulePaths[oldId]; model.modulePaths[newId] = newPath
      model.contentOrder = model.contentOrder.map(m => m === oldId ? newId : m)
      model.manifest.content = model.manifest.content.map(c =>
        c.module_id === oldId ? { ...c, module_id: newId, path: newPath } : c)
      // conversations + entries: module string is part of the identity key, so
      // both the record's .module and its map key must move.
      const newConvs: Record<Key, ConversationRec> = {}
      for (const [k, c] of Object.entries(model.conversations))
        newConvs[c.module === oldId ? key(newId, c.id) : k] = c.module === oldId ? { ...c, module: newId } : c
      model.conversations = newConvs
      const newEntries: Record<Key, EntryRec> = {}
      for (const [k, e] of Object.entries(model.entries))
        newEntries[e.module === oldId ? key(newId, e.id) : k] = e.module === oldId ? { ...e, module: newId } : e
      model.entries = newEntries
      for (const l of model.links) {
        if (l.origin_module === oldId) l.origin_module = newId
        if (l.destination_module === oldId) l.destination_module = newId
      }
      // overlay slices keyed by entry/conv key
      const remap = (k: Key) => { const { module, id } = parseKey(k); return module === oldId ? key(newId, id) : k }
      const positions: Record<Key, { x: number; y: number }> = {}
      for (const [k, p] of Object.entries(s.positions)) positions[remap(k)] = p
      const entryMeta: Record<Key, { multiInput?: boolean; kind?: string }> = {}
      for (const [k, v] of Object.entries(s.entryMeta)) entryMeta[remap(k)] = v
      const backdrops: Record<Key, BackdropData[]> = {}
      for (const [k, v] of Object.entries(s.backdrops)) backdrops[remap(k)] = v
      const idCounters = { ...s.idCounters }
      if (idCounters[oldId] !== undefined) { idCounters[newId] = idCounters[oldId]; delete idCounters[oldId] }
      set({ model, positions, entryMeta, backdrops, idCounters })
      // follow the active conversation if it lived in the renamed module
      const g = useGraphStore.getState()
      if (g.activeConversation) {
        const { module, id } = parseKey(g.activeConversation)
        if (module === oldId) g.setActiveConversation(key(newId, id))
      }
      afterMutate()
      toast.success(`Renamed module to "${newId}"`)
      return true
    },

    deleteModule: (moduleId) => {
      const s = get(); if (!s.model) return false
      if (s.model.modules[moduleId] !== 'content') return false
      if (Object.values(s.model.conversations).some(c => c.module === moduleId)) {
        toast.error('Move or delete this module\u2019s conversations first'); return false
      }
      if (s.model.contentOrder.length <= 1) { toast.error('A project needs at least one content module'); return false }
      snapshot()
      withModel(m => {
        delete m.modules[moduleId]
        delete m.modulePaths[moduleId]
        m.contentOrder = m.contentOrder.filter(x => x !== moduleId)
        m.manifest.content = m.manifest.content.filter(c => c.module_id !== moduleId)
        return m
      })
      set(st => { const idCounters = { ...st.idCounters }; delete idCounters[moduleId]; return { idCounters } })
      afterMutate()
      toast.success(`Deleted module "${moduleId}"`)
      return true
    },

    createVariable: (rawName, type = 'bool', scope = 'global') => {
      const s = get(); if (!s.model) return false
      const name = rawName.trim()
      if (!/^[a-z][a-z0-9_]*(\.[a-z0-9_]+)*$/i.test(name)) { toast.error('Invalid name. Use letters, digits, underscores, dots (e.g. flag.met_greta)'); return false }
      if (s.model.variables[name]) { toast.error(`Variable "${name}" already exists`); return false }
      const mod = s.model.libraryOrder[0]
      if (!mod) { toast.error('No library module to hold variables'); return false }
      snapshot()
      withModel(m => {
        m.variables[name] = { name, type, scope, default: defaultForType(type), module: mod, ...(type === 'enum' ? { members: [] } : {}) }
        return m
      })
      afterMutate()
      toast.success(`Added variable "${name}"`)
      return true
    },

    updateVariable: (name, patch) => {
      snapshot()
      withModel(m => {
        const v = m.variables[name]; if (!v) return m
        const typeChanged = patch.type && patch.type !== v.type
        Object.assign(v, patch)
        if (typeChanged) {
          if (v.type === 'enum') { if (!Array.isArray(v.members)) v.members = []; v.default = v.members[0] ?? null }
          else { delete v.members; v.default = defaultForType(v.type) }
        }
        return m
      })
      afterMutate()
    },

    deleteVariable: (name) => {
      // references in conditions/effects become unknown → validator flags them.
      snapshot()
      withModel(m => { delete m.variables[name]; return m })
      afterMutate()
    },

    renameVariable: (oldName, rawNew) => {
      const s = get(); if (!s.model) return false
      const newName = rawNew.trim()
      if (newName === oldName) return false
      if (!/^[a-z][a-z0-9_]*(\.[a-z0-9_]+)*$/i.test(newName)) { toast.error('Invalid variable name'); return false }
      if (!s.model.variables[oldName]) return false
      if (s.model.variables[newName]) { toast.error(`Variable "${newName}" already exists`); return false }
      snapshot()
      // whole-token replace: not preceded/followed by a name char or dot, so
      // renaming flag.met won't touch flag.met_greta.
      const esc = oldName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const re = new RegExp(`(?<![\\w.])${esc}(?![\\w.])`, 'g')
      const sub = (x: string | null) => x == null ? x : x.replace(re, newName)
      withModel(m => {
        const v = m.variables[oldName]
        if (v) { delete m.variables[oldName]; m.variables[newName] = { ...v, name: newName } }
        for (const e of Object.values(m.entries)) { e.condition = sub(e.condition); e.effect = sub(e.effect) }
        for (const l of m.links) l.condition = sub(l.condition)
        for (const c of Object.values(m.computed)) c.expression = sub(c.expression) ?? c.expression
        return m
      })
      afterMutate()
      toast.success(`Renamed "${oldName}" → "${newName}"`)
      return true
    },

    createResolutionModel: (rawName, roll_fn, label) => {
      const s = get(); if (!s.model) return false
      const name = rawName.trim()
      if (!/^[a-z][a-z0-9_]*$/i.test(name)) { toast.error('Invalid resolution name (letters, digits, underscores)'); return false }
      if (s.model.resolution_models[name]) { toast.error(`Resolution "${name}" already exists`); return false }
      const mod = s.model.libraryOrder[0]
      if (!mod) { toast.error('No library module to hold resolution models'); return false }
      snapshot()
      withModel(m => {
        m.resolution_models[name] = { name, roll_fn: roll_fn?.trim() || undefined, label: label?.trim() || undefined, module: mod }
        return m
      })
      afterMutate()
      toast.success(`Added resolution "${name}"`)
      return true
    },

    // Author documentation on a resolver (what it should do in the engine).
    // Snapshots itself, so its inspector field commits once on blur.
    updateResolutionModel: (name, patch) => {
      snapshot()
      withModel(m => {
        const r = m.resolution_models[name]; if (!r) return m
        if (patch.description !== undefined) r.description = patch.description.trim() ? patch.description : undefined
        return m
      })
      afterMutate()
    },

    deleteResolutionModel: (name) => {
      snapshot()
      withModel(m => { delete m.resolution_models[name]; return m })
      afterMutate()
    },

    // First edit forks the built-in "template 1" defaults into the template, so
    // the user edits a concrete, owned set (model.template.node_kinds) that
    // round-trips on save. resolveNodeKinds then returns this set instead.
    createNodeKind: () => {
      const s = get(); if (!s.model) return null
      let newId = ''
      snapshot()
      withModel(m => {
        const kinds = forkTemplateKinds(m)
        let n = kinds.length + 1
        while (kinds.some(k => k.id === `custom_${n}`)) n++
        newId = `custom_${n}`
        kinds.push({ id: newId, label: 'New type', role: 'say', group: 'Content', swatch: 'sky', hint: '', fields: ['text'] })
        return m
      })
      afterMutate()
      return newId
    },

    updateNodeKind: (id, patch) => {
      snapshot()
      withModel(m => {
        const kinds = forkTemplateKinds(m)
        const k = kinds.find(x => x.id === id)
        if (k) Object.assign(k, patch)
        return m
      })
      afterMutate()
    },

    deleteNodeKind: (id) => {
      snapshot()
      withModel(m => {
        const kinds = forkTemplateKinds(m)
        const i = kinds.findIndex(x => x.id === id)
        if (i >= 0) kinds.splice(i, 1)
        return m
      })
      afterMutate()
    },

    // ---------------- backdrops ----------------
    createBackdrop: (convKey, pos, size) => {
      snapshot()
      const bd: BackdropData = {
        id: `bd_${Math.random().toString(36).slice(2, 9)}`,
        title: 'Group', note: '', color: 'fog',
        position: pos,
        size: { width: Math.max(size.width, BACKDROP_MIN_W), height: Math.max(size.height, BACKDROP_MIN_H) },
      }
      set(st => ({ backdrops: { ...st.backdrops, [convKey]: [...(st.backdrops[convKey] ?? []), bd] } }))
    },

    updateBackdrop: (convKey, id, patch) => {
      set(st => ({
        backdrops: {
          ...st.backdrops,
          [convKey]: (st.backdrops[convKey] ?? []).map(b => b.id === id ? { ...b, ...patch } : b),
        },
      }))
    },

    deleteBackdrop: (convKey, id) => {
      snapshot()
      set(st => ({
        backdrops: { ...st.backdrops, [convKey]: (st.backdrops[convKey] ?? []).filter(b => b.id !== id) },
      }))
    },

    // ---------------- undo / redo ----------------
    undo: () => {
      const s = get(); if (!s.model) return
      const prev = useHistoryStore.getState().undo(snapshotOf(s))
      if (prev) { set({ model: prev.model, positions: prev.positions, backdrops: prev.backdrops, idCounters: prev.idCounters, entryMeta: prev.entryMeta }); afterMutate() }
    },
    redo: () => {
      const s = get(); if (!s.model) return
      const next = useHistoryStore.getState().redo(snapshotOf(s))
      if (next) { set({ model: next.model, positions: next.positions, backdrops: next.backdrops, idCounters: next.idCounters, entryMeta: next.entryMeta }); afterMutate() }
    },
  }
})

/* Exported for the onFocus snapshot pattern (ported from Scriptyard). */
export function snapshotProject() {
  const s = useProjectStore.getState()
  if (s.model) useHistoryStore.getState().push(structuredClone({
    model: s.model, positions: s.positions, backdrops: s.backdrops, idCounters: s.idCounters,
    entryMeta: s.entryMeta,
  }))
}

/* Convenience selectors (non-hook) */
export function roleSwatch(role: Role): string { return ROLE_META[role].swatch }

/**
 * Whether an entry accepts more than one incoming link. Editor-only authoring
 * constraint: defaults true for hub (the convergence role), false otherwise,
 * unless overridden by the per-entry editor flag.
 */
export function acceptsMultiInput(e: { role: string }, meta?: { multiInput?: boolean; kind?: string }): boolean {
  return meta?.multiInput ?? (e.role === 'hub')
}

/*
 * Auto-connect on create. When exactly one node is selected and a new node is
 * created in the same conversation, the selected node's continuation is wired
 * into the new node — but only when "its continuation" is unambiguous:
 *   plain node (Say / Ask / Set / Jump / Event) → its single `out` port
 *   Hub / Branch                                → the spare port (a new spoke /
 *                                                 a new, condition-less case)
 * A Check (success vs failure) or a node that ends the conversation has no
 * single obvious exit, so nothing is wired.
 */
export function autoConnectPort(origin: EntryRec, links: LinkRec[]): string | null {
  const outs = portLayout(origin, links).ports.filter(p => p.side === 'out')
  if (origin.role === 'hub' || origin.role === 'branch') return outs.some(p => p.id === 'out') ? 'out' : null
  return outs.length === 1 && outs[0].id === 'out' && outs[0].kind === 'plain' ? 'out' : null
}

/** The selected node to auto-connect from when creating into `convKey`, or null
 *  if the selection isn't exactly one wireable node of that conversation. */
export function autoConnectOrigin(convKey: Key): Key | null {
  const m = useProjectStore.getState().model
  const sel = [...useSelectionStore.getState().selectedIds]
  if (!m || sel.length !== 1) return null
  const e = m.entries[sel[0]]
  if (!e || key(e.module, e.conversation_id) !== convKey) return null
  return autoConnectPort(e, m.links) ? sel[0] : null
}

/** A spot for a node created FROM `originKey` (palette + auto-connect): one
 *  column to the right, level with the origin, stepping down past any node
 *  already there — so repeated spawns (Say → Ask, Ask, Ask) fan out in a
 *  column instead of stacking. */
export function slotRightOf(originKey: Key): { x: number; y: number } | null {
  const s = useProjectStore.getState()
  const o = s.positions[originKey]; if (!o || !s.model) return null
  const e = s.model.entries[originKey]
  const x = o.x + NODE_W + 100
  const taken = Object.entries(s.positions)
    .filter(([k]) => { const n = s.model!.entries[k]; return n && e && n.module === e.module && n.conversation_id === e.conversation_id })
    .map(([, p]) => p)
  let y = o.y
  for (let guard = 0; guard < 200 && taken.some(p => Math.abs(p.x - x) < NODE_W && Math.abs(p.y - y) < NODE_H); guard++) {
    y += NODE_H + 24
  }
  return { x, y }
}

/** The conversation's current root entry, IF assigning `entryKey` as root would
 *  replace a different existing root (else null). Used to confirm reassignment. */
export function currentRootIfDifferent(entryKey: Key): EntryRec | null {
  const m = useProjectStore.getState().model
  if (!m) return null
  const e = m.entries[entryKey]; if (!e) return null
  const conv = m.conversations[key(e.module, e.conversation_id)]
  if (!conv) return null
  const curKey = key(conv.module, conv.root_entry_id)
  if (curKey === entryKey) return null
  return m.entries[curKey] ?? null
}

/*
 * assetDisplayName — the human label for an asset. Prefers an explicit
 * DisplayName field, then composes FirstName + LastName (so a Character with
 * only first/last names still reads naturally), then a lone Name, then the
 * external_id, then a type+id fallback. Used by the Library, Inspector, and
 * node speaker chips so they all agree.
 */
export function assetDisplayName(a: { type: string; id: number; external_id?: string; fields: BdfField[] }): string {
  const get = (t: string) => a.fields.find(f => f.title === t)?.value?.trim() || ''
  const display = get('DisplayName')
  if (display) return display
  const composed = [get('FirstName'), get('LastName')].filter(Boolean).join(' ')
  if (composed) return composed
  const name = get('Name')
  if (name) return name
  return a.external_id || `${a.type} ${a.id}`
}
export function entryConvKey(entryKey: Key): Key {
  const s = useProjectStore.getState()
  const e = s.model?.entries[entryKey]
  if (!e) { const { module } = parseKey(entryKey); return key(module, 0) }
  return key(e.module, e.conversation_id)
}
