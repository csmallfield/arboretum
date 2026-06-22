import { useEffect, useRef, useState } from 'react'
import { useGraphStore } from '@/store/graphStore'
import { useProjectStore, snapshotProject } from '@/store/projectStore'
import { ENTRY_ROLES, ROLE_META, key, parseKey } from '@/types/model'
import type { Key, Role, EntryRec, AssetRec, LinkRec } from '@/types/model'
import type { AssetTypeDef, AssetFieldDef, BdfCheck, BdfField } from '@/types/bdf'
import styles from './Inspector.module.css'

/*
 * Inspector — the right-hand detail editor. It is the single place where the
 * non-spatial attributes of the selected thing are edited; the canvas owns
 * position and links, the Inspector owns everything inside a node (design §7,
 * §11). It switches on graphStore.inspectorTarget.
 *
 * Undo discipline (mirrors projectStore): updateEntryMeta / updateCheck /
 * updateLink snapshot internally, so buffered fields backed by them commit
 * once on blur and must NOT also snapshotProject(). updateEntryField /
 * updateAssetField / setAssetExternalId do NOT snapshot, so their inputs take
 * a checkpoint on focus via snapshotProject(). The `snapshotOnFocus` prop on
 * <Buffered> encodes exactly that split.
 */

export function Inspector() {
  const target = useGraphStore(s => s.inspectorTarget)
  const model = useProjectStore(s => s.model)

  if (!model || !target) {
    return (
      <aside className={styles.panel}>
        <div className={styles.empty}>Nothing selected</div>
        <div className={styles.emptyHint}>Select a node, link, or library asset to edit it here.</div>
      </aside>
    )
  }

  if (target.kind === 'entry') {
    const entry = model.entries[target.key]
    if (!entry) return <aside className={styles.panel}><div className={styles.empty}>Entry not found</div></aside>
    return <aside className={styles.panel}><EntryInspector entryKey={target.key} entry={entry} /></aside>
  }
  if (target.kind === 'asset') {
    const asset = model.assets[target.key]
    if (!asset) return <aside className={styles.panel}><div className={styles.empty}>Asset not found</div></aside>
    return <aside className={styles.panel}><AssetInspector assetKey={target.key} asset={asset} /></aside>
  }
  // link
  const link = model.links.find(l => l.id === target.id)
  if (!link) return <aside className={styles.panel}><div className={styles.empty}>Link not found</div></aside>
  return <aside className={styles.panel}><LinkInspector link={link} /></aside>
}

/* ───────────────────────── shared buffered input ───────────────────────── */

interface BufferedProps {
  value: string
  onCommit: (v: string) => void
  /** take a history checkpoint on focus (for mutators that don't snapshot themselves) */
  snapshotOnFocus?: boolean
  multiline?: boolean
  placeholder?: string
  mono?: boolean
}

/*
 * Buffered — a text field that mirrors the store but only writes back on blur
 * (or Enter, for single-line). Local state lets the user type freely without
 * one-snapshot-per-keystroke; the external value re-syncs whenever it changes
 * underneath us (undo, switching targets) and we're not actively editing.
 */
function Buffered({ value, onCommit, snapshotOnFocus, multiline, placeholder, mono }: BufferedProps) {
  const [local, setLocal] = useState(value)
  const editing = useRef(false)

  useEffect(() => { if (!editing.current) setLocal(value) }, [value])

  const commit = () => {
    editing.current = false
    if (local !== value) onCommit(local)
  }
  const onFocus = () => {
    editing.current = true
    if (snapshotOnFocus) snapshotProject()
  }

  if (multiline) {
    return (
      <textarea
        className={`${styles.input} ${styles.textarea} ${mono ? styles.mono : ''}`}
        value={local}
        placeholder={placeholder}
        onFocus={onFocus}
        onChange={e => setLocal(e.target.value)}
        onBlur={commit}
      />
    )
  }
  return (
    <input
      className={`${styles.input} ${mono ? styles.mono : ''}`}
      value={local}
      placeholder={placeholder}
      onFocus={onFocus}
      onChange={e => setLocal(e.target.value)}
      onBlur={commit}
      onKeyDown={e => { if (e.key === 'Enter') { (e.target as HTMLInputElement).blur() } }}
    />
  )
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className={styles.row}>
      <span className={styles.rowLabel}>{label}</span>
      {children}
    </label>
  )
}

function SectionHead({ children }: { children: React.ReactNode }) {
  return <div className={styles.sectionHead}>{children}</div>
}

/* ───────────────────────────── entry inspector ─────────────────────────── */

function EntryInspector({ entryKey, entry }: { entryKey: Key; entry: EntryRec }) {
  const model = useProjectStore(s => s.model)!
  const updateEntryField = useProjectStore(s => s.updateEntryField)
  const updateEntryMeta = useProjectStore(s => s.updateEntryMeta)
  const updateCheck = useProjectStore(s => s.updateCheck)
  const setRootEntry = useProjectStore(s => s.setRootEntry)

  // entry.role is the on-disk EntryRole which includes 'group'; the editor's
  // 7-role palette folds 'group' onto its container flag, so present 'line'.
  const role: Role = (entry.role === 'group' ? 'line' : entry.role) as Role
  const meta = ROLE_META[role]

  const assets = Object.values(model.assets)
  const speakerKey = entry.speaker_ref != null
    ? key(entry.speaker_module ?? entry.module, entry.speaker_ref)
    : ''

  const resolutionNames = Object.keys(model.resolution_models)

  return (
    <>
      <header className={styles.head}>
        <span className={styles.headDot} data-swatch={meta.swatch} />
        <span className={styles.headTitle}>{meta.label}</span>
        <span className={styles.headId}>#{entry.id}</span>
        <span className={styles.headModule}>{entry.module}</span>
      </header>

      <SectionHead>Role &amp; flow</SectionHead>
      <Row label="Role">
        <select className={styles.input} value={role}
          onChange={e => updateEntryMeta(entryKey, { role: e.target.value as Role })}>
          {ENTRY_ROLES.map(r => <option key={r} value={r}>{ROLE_META[r].label}</option>)}
        </select>
      </Row>
      <Row label="Visibility">
        <select className={styles.input} value={entry.visibility}
          onChange={e => updateEntryMeta(entryKey, { visibility: e.target.value as EntryRec['visibility'] })}>
          <option value="show">show</option>
          <option value="hide">hide</option>
          <option value="locked">locked</option>
        </select>
      </Row>
      <Row label="Link policy">
        <select className={styles.input} value={entry.link_policy}
          onChange={e => updateEntryMeta(entryKey, { link_policy: e.target.value as EntryRec['link_policy'] })}>
          <option value="collect_valid">collect_valid</option>
          <option value="first_true">first_true</option>
        </select>
      </Row>
      <Row label="On false condition">
        <select className={styles.input} value={entry.false_condition_action}
          onChange={e => updateEntryMeta(entryKey, { false_condition_action: e.target.value as EntryRec['false_condition_action'] })}>
          <option value="Passthrough">Passthrough</option>
          <option value="Block">Block</option>
        </select>
      </Row>

      <div className={styles.toggleRow}>
        <label className={styles.toggle}>
          <input type="checkbox" checked={entry.is_root}
            disabled={entry.is_root}
            onChange={() => { if (!entry.is_root) setRootEntry(entryKey) }} />
          <span>Conversation root</span>
        </label>
        <label className={styles.toggle}>
          <input type="checkbox" checked={entry.is_group}
            onChange={e => updateEntryMeta(entryKey, { is_group: e.target.checked })} />
          <span>Group container</span>
        </label>
      </div>

      {meta.renders && (
        <>
          <SectionHead>Speaker</SectionHead>
          <Row label="Asset">
            <select className={styles.input} value={speakerKey}
              onChange={e => {
                if (!e.target.value) { updateEntryMeta(entryKey, { speaker_module: undefined, speaker_ref: undefined }); return }
                const { module, id } = parseKey(e.target.value)
                updateEntryMeta(entryKey, { speaker_module: module, speaker_ref: id })
              }}>
              <option value="">— none —</option>
              {assets.map(a => {
                const ak = key(a.module, a.id)
                return <option key={ak} value={ak}>{assetLabel(a)}</option>
              })}
            </select>
          </Row>
        </>
      )}

      <SectionHead>Content fields</SectionHead>
      {entry.fields.length === 0 && <div className={styles.muted}>No fields</div>}
      {entry.fields.map(f => (
        <Row key={f.title} label={f.title}>
          <Buffered
            value={f.value}
            snapshotOnFocus
            multiline={isLongField(f)}
            onCommit={v => updateEntryField(entryKey, f.title, v)}
          />
        </Row>
      ))}

      <SectionHead>Logic</SectionHead>
      <Row label="Condition">
        <Buffered value={entry.condition ?? ''} mono placeholder="e.g. quest_started == true"
          onCommit={v => updateEntryMeta(entryKey, { condition: v.trim() ? v : null })} />
      </Row>
      <Row label="Effect">
        <Buffered value={entry.effect ?? ''} mono multiline placeholder="e.g. set gold = gold + 10"
          onCommit={v => updateEntryMeta(entryKey, { effect: v.trim() ? v : null })} />
      </Row>

      <SectionHead>Check</SectionHead>
      {entry.check
        ? <CheckEditor entryKey={entryKey} check={entry.check} resolutionNames={resolutionNames}
            onClear={() => updateCheck(entryKey, null)} onPatch={p => updateCheck(entryKey, { ...entry.check!, ...p })} />
        : (
          <button className={styles.addBtn}
            onClick={() => updateCheck(entryKey, {
              input: '', resolution: resolutionNames[0] ?? '', difficulty: '', persistence: 'retryable',
            })}>+ Add check</button>
        )}
    </>
  )
}

function CheckEditor({ check, resolutionNames, onPatch, onClear }: {
  entryKey: Key; check: BdfCheck; resolutionNames: string[]
  onPatch: (p: Partial<BdfCheck>) => void; onClear: () => void
}) {
  return (
    <div className={styles.checkBox}>
      <Row label="Input">
        <Buffered value={check.input} mono onCommit={v => onPatch({ input: v })} />
      </Row>
      <Row label="Resolution">
        <select className={styles.input} value={check.resolution} onChange={e => onPatch({ resolution: e.target.value })}>
          {!resolutionNames.includes(check.resolution) && check.resolution && <option value={check.resolution}>{check.resolution}</option>}
          {resolutionNames.map(r => <option key={r} value={r}>{r}</option>)}
        </select>
      </Row>
      <Row label="Difficulty">
        <Buffered value={String(check.difficulty)} mono onCommit={v => onPatch({ difficulty: v })} />
      </Row>
      <Row label="Persistence">
        <select className={styles.input} value={check.persistence}
          onChange={e => onPatch({ persistence: e.target.value as BdfCheck['persistence'] })}>
          <option value="retryable">retryable</option>
          <option value="one_shot">one_shot</option>
        </select>
      </Row>
      <div className={styles.checkPortsNote}>
        Success / failure routing is drawn from this node's typed ports on the canvas.
      </div>
      <button className={styles.dangerBtn} onClick={onClear}>Remove check</button>
    </div>
  )
}

/* ───────────────────────────── asset inspector ─────────────────────────── */

function AssetInspector({ assetKey, asset }: { assetKey: Key; asset: AssetRec }) {
  const model = useProjectStore(s => s.model)!
  const updateAssetField = useProjectStore(s => s.updateAssetField)
  const setAssetExternalId = useProjectStore(s => s.setAssetExternalId)
  const setAssetType = useProjectStore(s => s.setAssetType)
  const addAssetField = useProjectStore(s => s.addAssetField)
  const removeAssetField = useProjectStore(s => s.removeAssetField)

  const assetTypes = (model.template.asset_types ?? {}) as Record<string, AssetTypeDef>
  const def = assetTypes[asset.type]
  const declared = def?.fields ?? []
  const declaredTitles = new Set(declared.map(d => d.title))
  const extraFields = asset.fields.filter(f => !declaredTitles.has(f.title))

  const [newFieldName, setNewFieldName] = useState('')

  const valueOf = (title: string) => asset.fields.find(f => f.title === title)?.value ?? ''

  return (
    <>
      <header className={styles.head}>
        <span className={styles.headDot} data-swatch="fog" />
        <span className={styles.headTitle}>{def?.label ?? asset.type}</span>
        <span className={styles.headId}>#{asset.id}</span>
        <span className={styles.headModule}>{asset.module}</span>
      </header>

      <SectionHead>Identity</SectionHead>
      <Row label="External ID">
        <Buffered value={asset.external_id ?? ''} mono snapshotOnFocus
          onCommit={v => setAssetExternalId(assetKey, v)} />
      </Row>
      <Row label="Type">
        <select className={styles.input} value={asset.type} onChange={e => setAssetType(assetKey, e.target.value)}>
          {!assetTypes[asset.type] && <option value={asset.type}>{asset.type}</option>}
          {Object.entries(assetTypes).map(([t, d]) => <option key={t} value={t}>{d.label ?? t}</option>)}
        </select>
      </Row>

      <SectionHead>Fields</SectionHead>
      {declared.map(fd => (
        <Row key={fd.title} label={fd.label ?? fd.title}>
          <AssetFieldWidget def={fd} value={valueOf(fd.title)}
            onCommit={v => updateAssetField(assetKey, fd.title, v)} />
        </Row>
      ))}
      {declared.length === 0 && extraFields.length === 0 && <div className={styles.muted}>No fields</div>}

      {extraFields.length > 0 && <SectionHead>Additional fields</SectionHead>}
      {extraFields.map(f => (
        <div key={f.title} className={styles.extraRow}>
          <label className={styles.row}>
            <span className={styles.rowLabel}>{f.title}</span>
            <Buffered value={f.value} snapshotOnFocus onCommit={v => updateAssetField(assetKey, f.title, v)} />
          </label>
          <button className={styles.removeFieldBtn} title="Remove field"
            onClick={() => removeAssetField(assetKey, f.title)}>×</button>
        </div>
      ))}

      <div className={styles.addFieldRow}>
        <input className={styles.input} placeholder="New field name" value={newFieldName}
          onChange={e => setNewFieldName(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter' && newFieldName.trim()) {
              addAssetField(assetKey, { title: newFieldName.trim(), value: '', type: 'Text' } as BdfField)
              setNewFieldName('')
            }
          }} />
        <button className={styles.addBtn} disabled={!newFieldName.trim()}
          onClick={() => { addAssetField(assetKey, { title: newFieldName.trim(), value: '', type: 'Text' } as BdfField); setNewFieldName('') }}>Add</button>
      </div>
    </>
  )
}

function AssetFieldWidget({ def, value, onCommit }: { def: AssetFieldDef; value: string; onCommit: (v: string) => void }) {
  const widget = def.widget ?? 'line'
  if (widget === 'select' && def.options) {
    return (
      <select className={styles.input} value={value}
        onFocus={() => snapshotProject()} onChange={e => onCommit(e.target.value)}>
        <option value="">{def.emptyLabel ?? '—'}</option>
        {def.options.map(o => <option key={o} value={o}>{o}</option>)}
      </select>
    )
  }
  if (widget === 'toggle') {
    return (
      <input type="checkbox" checked={value === 'true'}
        onChange={e => { snapshotProject(); onCommit(e.target.checked ? 'true' : 'false') }} />
    )
  }
  return <Buffered value={value} snapshotOnFocus multiline={widget === 'multiline'}
    mono={widget === 'reference'} placeholder={def.hint} onCommit={onCommit} />
}

/* ───────────────────────────── link inspector ──────────────────────────── */

function LinkInspector({ link }: { link: LinkRec }) {
  const model = useProjectStore(s => s.model)!
  const updateLink = useProjectStore(s => s.updateLink)
  const deleteLink = useProjectStore(s => s.deleteLink)

  const origin = model.entries[key(link.origin_module, link.origin_entry_id)]
  const dest = model.entries[key(link.destination_module, link.destination_entry_id)]
  const crossConv = link.origin_conversation_id !== link.destination_conversation_id
    || link.origin_module !== link.destination_module

  return (
    <>
      <header className={styles.head}>
        <span className={styles.headDot} data-swatch="teal" />
        <span className={styles.headTitle}>Link</span>
        <span className={styles.headId}>#{link.id}</span>
      </header>

      <div className={styles.linkPath}>
        <div className={styles.linkEnd}>
          <span className={styles.linkEndLabel}>From</span>
          <span className={styles.linkEndVal}>{origin ? entrySummary(origin) : `${link.origin_module}:${link.origin_entry_id}`}</span>
        </div>
        <div className={styles.linkArrow}>↓</div>
        <div className={styles.linkEnd}>
          <span className={styles.linkEndLabel}>To{crossConv ? ' (cross-graph)' : ''}</span>
          <span className={styles.linkEndVal}>{dest ? entrySummary(dest) : `${link.destination_module}:${link.destination_entry_id}`}</span>
        </div>
      </div>

      <SectionHead>Routing</SectionHead>
      <Row label="Priority">
        <select className={styles.input} value={link.priority}
          onChange={e => updateLink(link.id, { priority: e.target.value as LinkRec['priority'] })}>
          <option value="High">High</option>
          <option value="Normal">Normal</option>
          <option value="Low">Low</option>
        </select>
      </Row>
      <Row label="Condition">
        <Buffered value={link.condition ?? ''} mono placeholder="optional guard expression"
          onCommit={v => updateLink(link.id, { condition: v.trim() ? v : null })} />
      </Row>

      <button className={styles.dangerBtn} onClick={() => deleteLink(link.id)}>Delete link</button>
    </>
  )
}

/* ───────────────────────────────── helpers ─────────────────────────────── */

function assetLabel(a: AssetRec): string {
  return a.fields.find(f => f.title === 'DisplayName')?.value || a.external_id || `${a.type} ${a.id}`
}

function entrySummary(e: EntryRec): string {
  const primary = e.fields.find(f => f.title === 'DialogueText' || f.title === 'MenuText')?.value
  const role = e.role === 'group' ? 'line' : e.role
  const label = ROLE_META[role as Role]?.label ?? role
  return primary ? `${label} · ${truncate(primary, 40)}` : `${label} #${e.id}`
}

function isLongField(f: BdfField): boolean {
  return f.title === 'DialogueText' || f.value.length > 48
}

function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n - 1) + '…' : s
}
