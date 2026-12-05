import { useState } from 'react'
import type React from 'react'
import { useProjectStore, assetDisplayName } from '@/store/projectStore'
import { Tooltip } from '@/components/Tooltip/Tooltip'
import { useGraphStore } from '@/store/graphStore'
import { useSelectionStore } from '@/store/selectionStore'
import { key, VAR_TYPES } from '@/types/model'
import { resolveNodeKinds } from '@/lib/nodeKinds'
import type { Key, VarType } from '@/types/model'
import type { AssetTypeDef } from '@/types/bdf'
import styles from './LeftPanel.module.css'

/*
 * LeftPanel — the Library + Graphs navigator (design §7). The Library is a
 * tree/inspector, NOT canvas nodes: assets (speakers, items, locations) are
 * reference targets, so they live here and are pointed at from entries. Graphs
 * lists conversations; selecting one opens it on the canvas (one graph = one
 * conversation, §6).
 *
 * Readability: each kind of thing carries a subtle colour of its own — a tint
 * set as `--lp-tint` (always one of the design-token swatches, so it reads in
 * both themes) on its section, group or row. The CSS uses it sparingly: a thin
 * rule on the section head, a faint wash on group heads, coloured glyphs.
 * Library categories each get a stable colour hashed from their name; node
 * types show their own archetype swatch.
 */

const SECTION_TINT = { graphs: 'sky', library: 'teal', variables: 'amber', resolutions: 'mauve', nodetypes: 'lavender' } as const
const CATEGORY_TINTS = ['teal', 'coral', 'lilac', 'ochre', 'mint', 'periwinkle', 'rust', 'jade', 'sand', 'pine']
const tint = (swatch: string) => ({ '--lp-tint': `var(--swatch-${swatch})` } as React.CSSProperties)
/** Stable per-category colour: hash of the name, so it never shifts when other
 *  categories are added or removed. */
function categoryTint(name: string): string {
  let h = 0
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) | 0
  return CATEGORY_TINTS[Math.abs(h) % CATEGORY_TINTS.length]
}

export function LeftPanel() {
  const model = useProjectStore(s => s.model)
  const createConversation = useProjectStore(s => s.createConversation)
  const createAsset = useProjectStore(s => s.createAsset)
  const createAssetType = useProjectStore(s => s.createAssetType)
  const renameAssetType = useProjectStore(s => s.renameAssetType)
  const deleteAssetType = useProjectStore(s => s.deleteAssetType)
  const createModule = useProjectStore(s => s.createModule)
  const renameModule = useProjectStore(s => s.renameModule)
  const setConversationTitle = useProjectStore(s => s.setConversationTitle)
  const createVariable = useProjectStore(s => s.createVariable)
  const deleteVariable = useProjectStore(s => s.deleteVariable)
  const renameVariable = useProjectStore(s => s.renameVariable)
  const createResolutionModel = useProjectStore(s => s.createResolutionModel)
  const deleteResolutionModel = useProjectStore(s => s.deleteResolutionModel)
  const createNodeKind = useProjectStore(s => s.createNodeKind)
  const deleteNodeKind = useProjectStore(s => s.deleteNodeKind)
  const leftPanelWidth = useGraphStore(s => s.leftPanelWidth)
  const activeConversation = useGraphStore(s => s.activeConversation)
  const setActiveConversation = useGraphStore(s => s.setActiveConversation)
  const setInspectorTarget = useGraphStore(s => s.setInspectorTarget)
  const inspectorTarget = useGraphStore(s => s.inspectorTarget)

  const [newConvModule, setNewConvModule] = useState<string | null>(null)
  const [newConvTitle, setNewConvTitle] = useState('')
  const [addingModule, setAddingModule] = useState(false)
  const [newModuleId, setNewModuleId] = useState('')
  const [renamingModule, setRenamingModule] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const [renamingConv, setRenamingConv] = useState<Key | null>(null)
  const [convRenameValue, setConvRenameValue] = useState('')
  const [addingVar, setAddingVar] = useState(false)
  const [newVarName, setNewVarName] = useState('')
  const [newVarType, setNewVarType] = useState('')
  const [renamingVar, setRenamingVar] = useState<string | null>(null)
  const [varRenameValue, setVarRenameValue] = useState('')
  const [addingRes, setAddingRes] = useState(false)
  const [newResName, setNewResName] = useState('')
  const [newResRoll, setNewResRoll] = useState('')
  const [addingCategory, setAddingCategory] = useState(false)
  const [newCategoryName, setNewCategoryName] = useState('')
  const [renamingCategory, setRenamingCategory] = useState<string | null>(null)
  const [categoryRenameValue, setCategoryRenameValue] = useState('')
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const [sortKey, setSortKey] = useState<'name' | 'type' | 'id' | 'external'>('name')
  const [sortDir, setSortDir] = useState<1 | -1>(1)

  if (!model) return <aside className={styles.panel}><div className={styles.empty}>No project loaded</div></aside>

  const conversations = Object.values(model.conversations).sort((a, b) => (a.title ?? '').localeCompare(b.title ?? ''))
  const assetTypes = (model.template.asset_types ?? {}) as Record<string, AssetTypeDef>
  const assetsByType = new Map<string, typeof model.assets[Key][]>()
  for (const a of Object.values(model.assets)) {
    if (!assetsByType.has(a.type)) assetsByType.set(a.type, [])
    assetsByType.get(a.type)!.push(a)
  }
  const knownTypes = new Set([...Object.keys(assetTypes), ...assetsByType.keys()])

  const firstLibraryModule = model.libraryOrder[0]

  // how many nodes reference each asset as a speaker (for library status tips)
  const speakerCounts = new Map<string, number>()
  for (const e of Object.values(model.entries)) {
    if (e.speaker_ref != null) {
      const sk = key(e.speaker_module ?? e.module, e.speaker_ref)
      speakerCounts.set(sk, (speakerCounts.get(sk) ?? 0) + 1)
    }
  }

  // ── collapse + sort ergonomics ──
  const allKeys = [
    'sec:graphs', 'sec:library', 'sec:variables', 'sec:resolutions', 'sec:nodetypes',
    ...model.contentOrder.map(m => `mod:${m}`), ...[...knownTypes].map(t => `cat:${t}`),
  ]
  const isOpen = (k: string) => !collapsed.has(k)
  const toggle = (k: string) => setCollapsed(s => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n })
  const allCollapsed = allKeys.every(k => collapsed.has(k))
  const collapseAll = () => setCollapsed(new Set(allKeys))
  const expandAll = () => setCollapsed(new Set())
  // shared comparator driven by the sort controls; accessor maps an item to the
  // four sortable facets, with graceful fallbacks where a facet doesn't apply.
  const cmp = <T,>(acc: (t: T) => { name: string; type: string; id: number | string; external: string }) =>
    (a: T, b: T) => {
      const av = acc(a)[sortKey], bv = acc(b)[sortKey]
      const r = (typeof av === 'number' && typeof bv === 'number')
        ? av - bv
        : String(av).localeCompare(String(bv), undefined, { numeric: true })
      return r * sortDir
    }

  const chevron = (k: string) => (
    <button className={styles.collapseBtn} onClick={() => toggle(k)} title={isOpen(k) ? 'Collapse' : 'Expand'}>
      {isOpen(k) ? '▾' : '▸'}
    </button>
  )

  const assetName = (a: typeof model.assets[Key]) => assetDisplayName(a)

  return (
    <aside className={styles.panel} style={{ width: leftPanelWidth }}>
      <div className={styles.toolbar}>
        <button className={styles.toolBtn} onClick={allCollapsed ? expandAll : collapseAll}
          title={allCollapsed ? 'Expand all' : 'Collapse all'}>
          {allCollapsed ? '⊕ Expand all' : '⊖ Collapse all'}
        </button>
        <div className={styles.sortWrap}>
          <select className={styles.sortSelect} value={sortKey}
            onChange={e => setSortKey(e.target.value as typeof sortKey)} title="Sort entities by">
            <option value="name">Name</option>
            <option value="type">Type</option>
            <option value="id">ID</option>
            <option value="external">External ID</option>
          </select>
          <button className={styles.toolBtn} onClick={() => setSortDir(d => (d === 1 ? -1 : 1))}
            title={sortDir === 1 ? 'Ascending (A→Z)' : 'Descending (Z→A)'}>
            {sortDir === 1 ? '▲' : '▼'}
          </button>
        </div>
      </div>
      <section className={styles.section} style={tint(SECTION_TINT.graphs)}>
        <header className={styles.sectionHead}>
          {chevron('sec:graphs')}
          <Tooltip text="Conversations grouped by content module. Each graph is one conversation; cross-conversation links appear as portals." placement="bottom">
            <span className={styles.sectionTitle} onClick={() => toggle('sec:graphs')}>Graphs</span>
          </Tooltip>
          <button className={styles.addBtn} title="New module"
            onClick={() => { setAddingModule(v => !v); setNewModuleId('') }}>+</button>
        </header>

        {isOpen('sec:graphs') && (<>
        {addingModule && (
          <div className={styles.newRow}>
            <input className={styles.newInput} placeholder="module id (e.g. region_east)" value={newModuleId}
              autoFocus
              onChange={e => setNewModuleId(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter') { if (createModule(newModuleId)) { setNewModuleId(''); setAddingModule(false) } }
                else if (e.key === 'Escape') { setAddingModule(false); setNewModuleId('') }
              }} />
          </div>
        )}

        {model.contentOrder.map(mod => {
          const convs = conversations.filter(c => c.module === mod).slice().sort(cmp(c => ({ name: c.title ?? '', type: c.module, id: c.id, external: c.title ?? '' })))
          return (
            <div key={mod} className={styles.group}>
              <div className={styles.groupHead}>
                {chevron(`mod:${mod}`)}
                {renamingModule === mod ? (
                  <input className={styles.newInput} value={renameValue} autoFocus
                    onChange={e => setRenameValue(e.target.value)}
                    onBlur={() => setRenamingModule(null)}
                    onKeyDown={e => {
                      if (e.key === 'Enter') { renameModule(mod, renameValue); setRenamingModule(null) }
                      else if (e.key === 'Escape') setRenamingModule(null)
                    }} />
                ) : (
                  <Tooltip text="Content module. Click to inspect, double-click to rename. Conversations created here are written to this module's file." placement="right">
                    <span className={`${styles.groupTitle} ${inspectorTarget?.kind === 'module' && inspectorTarget.id === mod ? styles.itemActive : ''}`}
                      onClick={() => setInspectorTarget({ kind: 'module', id: mod })}
                      onDoubleClick={() => { setRenamingModule(mod); setRenameValue(mod) }}>{mod} <span className={styles.count}>{convs.length}</span></span>
                  </Tooltip>
                )}
                <span className={styles.groupActions}>
                  <button className={styles.addBtnSm} title={`New conversation in ${mod}`}
                    onClick={() => { setNewConvModule(newConvModule === mod ? null : mod); setNewConvTitle('') }}>+</button>
                </span>
              </div>
              {isOpen(`mod:${mod}`) && (<>
              {newConvModule === mod && (
                <div className={styles.newRow}>
                  <input className={styles.newInput} placeholder="Conversation title" value={newConvTitle} autoFocus
                    onChange={e => setNewConvTitle(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter') {
                        const ck = createConversation(mod, newConvTitle || 'Untitled')
                        setNewConvTitle(''); setNewConvModule(null)
                        if (ck) setActiveConversation(ck)
                      } else if (e.key === 'Escape') { setNewConvModule(null); setNewConvTitle('') }
                    }} />
                </div>
              )}

              <ul className={styles.list}>
                {convs.map(c => {
                  const ck = key(c.module, c.id)
                  const convEntries = Object.values(model.entries).filter(e => e.module === c.module && e.conversation_id === c.id)
                  const speakers = [...new Set(convEntries
                    .filter(e => e.speaker_ref != null)
                    .map(e => key(e.speaker_module ?? e.module, e.speaker_ref!)))]
                    .map(sk => model.assets[sk]).filter(Boolean).map(a => assetDisplayName(a))
                  const linkedTitles = [...new Set(model.links
                    .filter(l => key(l.origin_module, l.origin_conversation_id) === ck && key(l.destination_module, l.destination_conversation_id) !== ck)
                    .map(l => model.conversations[key(l.destination_module, l.destination_conversation_id)]?.title))]
                    .filter(Boolean)
                  const tip = `${c.title ?? 'Untitled'} · ${convEntries.length} node${convEntries.length !== 1 ? 's' : ''}`
                    + (speakers.length ? ` · speakers: ${speakers.join(', ')}` : '')
                    + (linkedTitles.length ? ` · → ${linkedTitles.join(', ')}` : '')
                  return (
                    <li key={ck}
                      className={`${styles.item} ${activeConversation === ck ? styles.itemActive : ''}`}
                      onClick={() => { setActiveConversation(ck); setInspectorTarget({ kind: 'conversation', key: ck }) }}
                      onDoubleClick={() => { setRenamingConv(ck); setConvRenameValue(c.title ?? '') }}>
                      <span className={styles.itemGlyph}>◇</span>
                      {renamingConv === ck ? (
                        <input className={styles.newInput} value={convRenameValue} autoFocus
                          onClick={e => e.stopPropagation()}
                          onChange={e => setConvRenameValue(e.target.value)}
                          onBlur={() => setRenamingConv(null)}
                          onKeyDown={e => {
                            if (e.key === 'Enter') { setConversationTitle(ck, convRenameValue || 'Untitled'); setRenamingConv(null) }
                            else if (e.key === 'Escape') setRenamingConv(null)
                          }} />
                      ) : (
                        <Tooltip text={tip} placement="right">
                          <span className={styles.itemLabel}>{c.title ?? `Conversation ${c.id}`}</span>
                        </Tooltip>
                      )}
                    </li>
                  )
                })}
                {convs.length === 0 && <li className={styles.muted}>—</li>}
              </ul>
              </>)}
            </div>
          )
        })}
        </>)}
      </section>

      <section className={styles.section} style={tint(SECTION_TINT.library)}>
        <header className={styles.sectionHead}>
          {chevron('sec:library')}
          <Tooltip text="Reusable assets — characters, items, locations — referenced by nodes (e.g. a line\u2019s speaker). Assets are references, not graph nodes. Group them into categories." placement="bottom">
            <span className={styles.sectionTitle} onClick={() => toggle('sec:library')}>Library</span>
          </Tooltip>
          <button className={styles.addBtn} title="New category"
            onClick={() => { setAddingCategory(v => !v); setNewCategoryName('') }}>+</button>
        </header>

        {isOpen('sec:library') && (<>
        {addingCategory && (
          <div className={styles.newRow}>
            <input className={styles.newInput} placeholder="category name (e.g. Location)" value={newCategoryName} autoFocus
              onChange={e => setNewCategoryName(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter') { if (createAssetType(newCategoryName)) { setNewCategoryName(''); setAddingCategory(false) } }
                else if (e.key === 'Escape') { setAddingCategory(false); setNewCategoryName('') }
              }} />
          </div>
        )}

        {[...knownTypes].sort().map(type => {
          const items = (assetsByType.get(type) ?? []).slice().sort(cmp(a => ({ name: assetName(a), type: a.type, id: a.id, external: a.external_id ?? '' })))
          const declared = type in assetTypes
          const catActive = inspectorTarget?.kind === 'assetType' && inspectorTarget.name === type
          return (
            <div key={type} className={styles.group} style={tint(categoryTint(type))}>
              <div className={styles.groupHead}>
                {chevron(`cat:${type}`)}
                {renamingCategory === type ? (
                  <input className={styles.newInput} value={categoryRenameValue} autoFocus
                    onChange={e => setCategoryRenameValue(e.target.value)}
                    onBlur={() => setRenamingCategory(null)}
                    onKeyDown={e => {
                      if (e.key === 'Enter') { renameAssetType(type, categoryRenameValue); setRenamingCategory(null) }
                      else if (e.key === 'Escape') setRenamingCategory(null)
                    }} />
                ) : (
                  <Tooltip text={`Category \u201c${assetTypes[type]?.label ?? type}\u201d. Click to inspect, double-click to rename. + adds an asset; nodes reference these (e.g. as a speaker).`} placement="right">
                    <span className={`${styles.groupTitle} ${catActive ? styles.itemActive : ''}`}
                      onClick={() => setInspectorTarget({ kind: 'assetType', name: type })}
                      onDoubleClick={() => { if (declared) { setRenamingCategory(type); setCategoryRenameValue(type) } }}>
                      {assetTypes[type]?.label ?? type} <span className={styles.count}>{items.length}</span>
                    </span>
                  </Tooltip>
                )}
                <span className={styles.groupActions}>
                  <button className={styles.addBtnSm} title={`New ${type}`}
                    disabled={!firstLibraryModule}
                    onClick={() => {
                      if (!firstLibraryModule) return
                      const ak = createAsset(firstLibraryModule, type)
                      if (ak) { useSelectionStore.getState().select(ak); setInspectorTarget({ kind: 'asset', key: ak }) }
                    }}>+</button>
                  {declared && items.length === 0 && (
                    <button className={styles.addBtnSm} title={`Delete category "${type}"`}
                      onClick={() => deleteAssetType(type)}>×</button>
                  )}
                </span>
              </div>
              {isOpen(`cat:${type}`) && (
              <ul className={styles.list}>
                {items.map(a => {
                  const ak = key(a.module, a.id)
                  const active = inspectorTarget?.kind === 'asset' && inspectorTarget.key === ak
                  const refs = speakerCounts.get(ak) ?? 0
                  const tip = `${assetName(a)} · ${a.type}${a.is_pc ? ' · PC' : ''}`
                    + (a.external_id ? ` · ${a.external_id}` : '')
                    + ` · referenced by ${refs} node${refs !== 1 ? 's' : ''}`
                  return (
                    <li key={ak} className={`${styles.item} ${active ? styles.itemActive : ''}`}
                      onClick={() => { useSelectionStore.getState().select(ak); setInspectorTarget({ kind: 'asset', key: ak }) }}>
                      <span className={styles.itemGlyph}>{a.is_pc ? '★' : '•'}</span>
                      <Tooltip text={tip} placement="right">
                        <span className={styles.itemLabel}>{assetName(a)}{a.is_pc ? ' (PC)' : ''}</span>
                      </Tooltip>
                      {a.external_id && <span className={styles.itemMeta}>{a.external_id}</span>}
                    </li>
                  )
                })}
                {items.length === 0 && <li className={styles.muted}>—</li>}
              </ul>
              )}
            </div>
          )
        })}
        {knownTypes.size === 0 && <div className={styles.muted}>No categories yet — + to add one</div>}
        </>)}
      </section>

      <section className={styles.section} style={tint(SECTION_TINT.variables)}>
        <header className={styles.sectionHead}>
          {chevron('sec:variables')}
          <Tooltip text="Variables your conditions and effects can reference. Declaring them here enables autocomplete and lets the validator catch typos." placement="bottom">
            <span className={styles.sectionTitle} onClick={() => toggle('sec:variables')}>Variables</span>
          </Tooltip>
          <button className={styles.addBtn} title="New variable"
            onClick={() => { setNewVarType('bool'); setAddingVar(v => !v); setNewVarName('') }}>+</button>
        </header>
        {isOpen('sec:variables') && (<>
        {addingVar && (
          <div className={styles.newRow}>
            <input className={styles.newInput} placeholder="name e.g. flag.met_greta" value={newVarName} autoFocus
              onChange={e => setNewVarName(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter') { if (createVariable(newVarName, newVarType as VarType)) { setNewVarName(''); setAddingVar(false) } }
                else if (e.key === 'Escape') { setAddingVar(false); setNewVarName('') }
              }} />
            <select className={styles.newInput} value={newVarType} onChange={e => setNewVarType(e.target.value)}>
              {VAR_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
            </select>
          </div>
        )}
        <ul className={styles.list}>
          {Object.values(model.variables).sort(cmp(v => ({ name: v.name, type: v.type, id: v.name, external: v.name }))).map(v => (
            <li key={v.name} className={`${styles.item} ${inspectorTarget?.kind === 'variable' && inspectorTarget.name === v.name ? styles.itemActive : ''}`}
              onClick={() => setInspectorTarget({ kind: 'variable', name: v.name })}
              onDoubleClick={() => { setRenamingVar(v.name); setVarRenameValue(v.name) }}>
              <span className={styles.itemGlyph}>ƒ</span>
              {renamingVar === v.name ? (
                <input className={styles.newInput} value={varRenameValue} autoFocus
                  onChange={e => setVarRenameValue(e.target.value)}
                  onBlur={() => setRenamingVar(null)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') { renameVariable(v.name, varRenameValue); setRenamingVar(null) }
                    else if (e.key === 'Escape') setRenamingVar(null)
                  }} />
              ) : (
                <Tooltip text={`${v.type}${v.type === 'enum' && v.members?.length ? ` (${v.members.length})` : ''} · ${v.scope}${v.hint ? ` · ${v.hint}` : ''} · double-click to rename (updates all references)`} placement="right">
                  <span className={styles.itemLabel}>{v.name}</span>
                </Tooltip>
              )}
              <span className={styles.itemMeta}>{v.type}</span>
              <button className={styles.addBtnSm} title="Delete variable"
                onClick={e => { e.stopPropagation(); if (confirm(`Delete variable "${v.name}"? References to it will be flagged as unknown.`)) deleteVariable(v.name) }}>×</button>
            </li>
          ))}
          {Object.keys(model.variables).length === 0 && <li className={styles.muted}>No variables declared</li>}
        </ul>
        </>)}
      </section>

      <section className={styles.section} style={tint(SECTION_TINT.resolutions)}>
        <header className={styles.sectionHead}>
          {chevron('sec:resolutions')}
          <Tooltip text="Resolution models are the check systems (e.g. a dice roll) that Check nodes use. Declared here, they appear in a Check node's Resolution dropdown." placement="bottom">
            <span className={styles.sectionTitle} onClick={() => toggle('sec:resolutions')}>Resolutions</span>
          </Tooltip>
          <button className={styles.addBtn} title="New resolution model"
            onClick={() => { setAddingRes(v => !v); setNewResName(''); setNewResRoll('') }}>+</button>
        </header>
        {isOpen('sec:resolutions') && (<>
        {addingRes && (
          <div className={styles.newRow}>
            <input className={styles.newInput} placeholder="name e.g. d20" value={newResName} autoFocus
              onChange={e => setNewResName(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter') { if (createResolutionModel(newResName, newResRoll)) { setNewResName(''); setNewResRoll(''); setAddingRes(false) } }
                else if (e.key === 'Escape') { setAddingRes(false); setNewResName(''); setNewResRoll('') }
              }} />
            <input className={styles.newInput} placeholder="roll fn e.g. 1d20 (optional)" value={newResRoll}
              onChange={e => setNewResRoll(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter') { if (createResolutionModel(newResName, newResRoll)) { setNewResName(''); setNewResRoll(''); setAddingRes(false) } }
                else if (e.key === 'Escape') { setAddingRes(false); setNewResName(''); setNewResRoll('') }
              }} />
          </div>
        )}
        <ul className={styles.list}>
          {Object.values(model.resolution_models).sort(cmp(r => ({ name: r.name, type: r.name, id: r.name, external: r.name }))).map(r => (
            <li key={r.name} className={`${styles.item} ${inspectorTarget?.kind === 'resolution' && inspectorTarget.name === r.name ? styles.itemActive : ''}`}
              onClick={() => setInspectorTarget({ kind: 'resolution', name: r.name })}>
              <span className={styles.itemGlyph}>⚄</span>
              <Tooltip text={`${r.name}${r.roll_fn ? ' · ' + r.roll_fn : ''}${r.label ? ' · ' + r.label : ''} · click to inspect`} placement="right">
                <span className={styles.itemLabel}>{r.name}</span>
              </Tooltip>
              {r.roll_fn && <span className={styles.itemMeta}>{r.roll_fn}</span>}
              <button className={styles.addBtnSm} title="Delete resolution model"
                onClick={e => { e.stopPropagation(); if (confirm(`Delete resolution model "${r.name}"?`)) deleteResolutionModel(r.name) }}>×</button>
            </li>
          ))}
          {Object.keys(model.resolution_models).length === 0 && <li className={styles.muted}>No resolution models</li>}
        </ul>
        </>)}
      </section>

      <section className={styles.section} style={tint(SECTION_TINT.nodetypes)}>
        <header className={styles.sectionHead}>
          {chevron('sec:nodetypes')}
          <Tooltip text="Node archetypes — the named authoring intents in the palette and inspector (this is your editable 'template 1'). Editing forks the built-in defaults into this project's template." placement="bottom">
            <span className={styles.sectionTitle} onClick={() => toggle('sec:nodetypes')}>Node types</span>
          </Tooltip>
          <button className={styles.addBtn} title="New node type"
            onClick={() => { const id = createNodeKind(); if (id) setInspectorTarget({ kind: 'nodeKind', id }) }}>+</button>
        </header>
        {isOpen('sec:nodetypes') && (
        <ul className={styles.list}>
          {resolveNodeKinds(model).slice().sort(cmp(k => ({ name: k.label, type: k.role, id: k.id, external: k.id }))).map(k => (
            <li key={k.id} className={`${styles.item} ${inspectorTarget?.kind === 'nodeKind' && inspectorTarget.id === k.id ? styles.itemActive : ''}`}
              style={tint(k.swatch)}
              onClick={() => setInspectorTarget({ kind: 'nodeKind', id: k.id })}>
              <span className={styles.itemGlyph}>◆</span>
              <span className={styles.itemLabel}>{k.label}</span>
              <span className={styles.itemMeta}>{k.advanced ? 'adv' : k.role}</span>
              <button className={styles.addBtnSm} title="Delete node type"
                onClick={e => { e.stopPropagation(); if (confirm(`Delete node type "${k.label}"? Existing nodes using it fall back to a role-inferred type.`)) deleteNodeKind(k.id) }}>×</button>
            </li>
          ))}
        </ul>
        )}
      </section>
    </aside>
  )
}
