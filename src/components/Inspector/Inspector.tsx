import { useEffect, useMemo, useRef, useState } from 'react'
import { useGraphStore } from '@/store/graphStore'
import { useProjectStore, snapshotProject, assetDisplayName, acceptsMultiInput, currentRootIfDifferent } from '@/store/projectStore'
import { ENTRY_ROLES, VAR_TYPES, ROLE_META, key, parseKey, findTextField } from '@/types/model'
import type { Key, Role, VarType, VariableRec, EntryRec, AssetRec, LinkRec, ComposedModel } from '@/types/model'
import type { AssetTypeDef, AssetFieldDef, BdfCheck, BdfField } from '@/types/bdf'
import { Tooltip } from '@/components/Tooltip/Tooltip'
import { ExpressionInput } from './ExpressionInput'
import { NameInput } from './NameInput'
import { BUILTINS, analyzeVariableUsage } from '@/lib/validate'
import { resolveNodeKinds, archetypeOf, clearedOnSwitch, normalizeRole } from '@/lib/nodeKinds'
import { parseSetEffect, serializeSetEffect, operatorsForType, operatorMeta, isVarRef, formatLiteral, displayLiteral } from '@/lib/setEffect'
import type { SetOperator, SetOp } from '@/lib/setEffect'
import type { FieldId, NodeKind } from '@/lib/nodeKinds'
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
  if (target.kind === 'conversation') {
    const conv = model.conversations[target.key]
    if (!conv) return <aside className={styles.panel}><div className={styles.empty}>Conversation not found</div></aside>
    return <aside className={styles.panel}><ConversationInspector convKey={target.key} /></aside>
  }
  if (target.kind === 'variable') {
    const v = model.variables[target.name]
    if (!v) return <aside className={styles.panel}><div className={styles.empty}>Variable not found</div></aside>
    return <aside className={styles.panel}><VariableInspector name={target.name} /></aside>
  }
  if (target.kind === 'nodeKind') {
    return <aside className={styles.panel}><ArchetypeInspector id={target.id} /></aside>
  }
  if (target.kind === 'assetType') {
    return <aside className={styles.panel}><AssetTypeInspector name={target.name} /></aside>
  }
  if (target.kind === 'module') {
    return <aside className={styles.panel}><ModuleInspector id={target.id} /></aside>
  }
  if (target.kind === 'resolution') {
    return <aside className={styles.panel}><ResolutionInspector name={target.name} /></aside>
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

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className={styles.row}>
      {hint
        ? <Tooltip text={hint} placement="left"><span className={`${styles.rowLabel} ${styles.hasHint}`}>{label}</span></Tooltip>
        : <span className={styles.rowLabel}>{label}</span>}
      {children}
    </label>
  )
}

function SectionHead({ children, hint }: { children: React.ReactNode; hint?: string }) {
  if (hint) {
    return (
      <Tooltip text={hint} placement="left">
        <div className={`${styles.sectionHead} ${styles.hasHint}`}>{children}</div>
      </Tooltip>
    )
  }
  return <div className={styles.sectionHead}>{children}</div>
}

/* ───────────────────────────── entry inspector ─────────────────────────── */

function EntryInspector({ entryKey, entry }: { entryKey: Key; entry: EntryRec }) {
  const model = useProjectStore(s => s.model)!
  const updateEntryField = useProjectStore(s => s.updateEntryField)
  const updateEntryMeta = useProjectStore(s => s.updateEntryMeta)
  const updateCheck = useProjectStore(s => s.updateCheck)
  const setRootEntry = useProjectStore(s => s.setRootEntry)
  const setEntryMultiInput = useProjectStore(s => s.setEntryMultiInput)
  const setEntryKind = useProjectStore(s => s.setEntryKind)
  const updateLink = useProjectStore(s => s.updateLink)
  const deleteLink = useProjectStore(s => s.deleteLink)
  const moveSwitchCase = useProjectStore(s => s.moveSwitchCase)
  const entryMeta = useProjectStore(s => s.entryMeta[entryKey])
  const multiInput = acceptsMultiInput(entry, entryMeta)

  // archetype = the editor's workflow opinion for this node (template 1 by
  // default). It decides which fields below are surfaced.
  const kinds = resolveNodeKinds(model)
  const kind = archetypeOf(entry, entryMeta, kinds)
  const has = (f: FieldId) => kind.fields.includes(f)

  // entry.role is the on-disk EntryRole; normalize any legacy value to the
  // consolidated set so the inspector presents a current role.
  const role: Role = normalizeRole(entry.role) as Role

  const assets = Object.values(model.assets)
  const speakerKey = entry.speaker_ref != null
    ? key(entry.speaker_module ?? entry.module, entry.speaker_ref)
    : ''

  const resolutionNames = Object.keys(model.resolution_models)
  const exprSuggestions = [...Object.keys(model.variables), ...Object.keys(model.computed), ...BUILTINS]

  return (
    <>
      <header className={styles.head}>
        <span className={styles.headDot} data-swatch={kind.swatch} />
        <span className={styles.headTitle}>{kind.label}</span>
        <span className={styles.headId}>#{entry.id}</span>
        <span className={styles.headModule}>{entry.module}</span>
      </header>

      <SectionHead hint="The authoring intent for this node. It decides which fields appear below.">Type</SectionHead>
      <Row label="Type" hint={kind.hint}>
        <select className={styles.input} value={kind.id}
          onChange={e => {
            const toKind = kinds.find(k => k.id === e.target.value)
            if (!toKind) return
            const cleared = clearedOnSwitch(entry, toKind)
            if (cleared.length && !confirm(`Switching to "${toKind.label}" will clear this node's ${cleared.join(', ')}. Continue?`)) return
            setEntryKind(entryKey, e.target.value)
          }}>
          <optgroup label="Nodes">
            {kinds.filter(k => !k.advanced).map(k => <option key={k.id} value={k.id}>{k.label}</option>)}
          </optgroup>
          {kinds.some(k => k.advanced) && (
            <optgroup label="Advanced">
              {kinds.filter(k => k.advanced).map(k => <option key={k.id} value={k.id}>{k.label}</option>)}
            </optgroup>
          )}
        </select>
      </Row>

      {kind.role === 'branch' && (
        <SwitchCasesEditor entryKey={entryKey} entry={entry} model={model} suggestions={exprSuggestions}
          updateLink={updateLink} deleteLink={deleteLink} moveCase={moveSwitchCase} />
      )}

      {has('jumpTarget') && <JumpTargetPicker entryKey={entryKey} entry={entry} />}

      {has('speaker') && (
        <>
          <SectionHead hint="The library asset (usually a character) credited as speaking this entry.">Speaker</SectionHead>
          <SpeakerPicker entryKey={entryKey} assets={assets} speakerKey={speakerKey} />
        </>
      )}

      {has('text') && (
        entry.role === 'hub'
          ? <HubMenuEditor entryKey={entryKey} entry={entry} />
          : <>
              <SectionHead hint="The authored text this node carries.">Content fields</SectionHead>
              {entry.fields.length === 0 && <div className={styles.muted}>No fields</div>}
              {entry.fields.map(f => {
                const txt = isTextTitle(f.title)
                return (
                  <Row key={f.title} label={txt ? textFieldLabel(role) : f.title} hint={txt ? textFieldHint(role) : fieldHint(f.title)}>
                    <Buffered value={f.value} snapshotOnFocus multiline={isLongField(f)}
                      onCommit={v => updateEntryField(entryKey, f.title, v)} />
                  </Row>
                )
              })}
            </>
      )}

      {(has('condition') || has('effect')) && (
        <>
          <SectionHead hint="Inline gating and side effects evaluated when this node runs.">Logic</SectionHead>
          {has('condition') && (
            <Row label="Condition" hint="Gate: this node is only available when the expression is true. Reads state; must be side-effect free. Autocompletes declared variables.">
              <ExpressionInput value={entry.condition ?? ''} suggestions={exprSuggestions} placeholder="e.g. flag.met_greta == true"
                onCommit={v => updateEntryMeta(entryKey, { condition: v.trim() ? v : null })} />
            </Row>
          )}
          {has('effect') && (
            kind.id === 'set'
              ? <SetOpEditor entryKey={entryKey} entry={entry} model={model} />
              : <Row label="Effect" hint="Side effect: runs once when this node executes. Writes state, e.g. set a flag or adjust a number. Autocompletes declared variables.">
                  <ExpressionInput value={entry.effect ?? ''} suggestions={exprSuggestions} multiline placeholder="e.g. flag.met_greta = true"
                    onCommit={v => updateEntryMeta(entryKey, { effect: v.trim() ? v : null })} />
                </Row>
          )}
        </>
      )}

      {has('whenBlocked') && (
        <WhenBlocked entry={entry} role={role}
          onVisibility={v => updateEntryMeta(entryKey, { visibility: v })}
          onFalseAction={v => updateEntryMeta(entryKey, { false_condition_action: v })} />
      )}

      {has('linkPolicy') && (
        <Row label="Link policy" hint="How this node picks among its outgoing links: collect offers every valid link (a menu); first-true takes the first whose guard passes (a cascade).">
          <select className={styles.input} value={entry.link_policy}
            onChange={e => updateEntryMeta(entryKey, { link_policy: e.target.value as EntryRec['link_policy'] })}>
            <option value="collect_valid">collect — offer all valid</option>
            <option value="first_true">first-true — first that passes</option>
          </select>
        </Row>
      )}

      {has('check') && (
        <>
          <SectionHead hint="A skill/dice check. The node routes to its success or failure ports based on the roll.">Check</SectionHead>
          {entry.check
            ? <CheckEditor entryKey={entryKey} check={entry.check} resolutionNames={resolutionNames}
                onClear={() => updateCheck(entryKey, null)} onPatch={p => updateCheck(entryKey, { ...entry.check!, ...p })} />
            : (
              <button className={styles.addBtn}
                onClick={() => updateCheck(entryKey, { input: '', resolution: resolutionNames[0] ?? '', difficulty: '', persistence: 'retryable' })}>
                + Add check
              </button>
            )}
        </>
      )}

      <div className={styles.toggleRow}>
        {has('root') && (
          <label className={styles.toggle}>
            <input type="checkbox" checked={entry.is_root} disabled={entry.is_root}
              onChange={() => {
                if (entry.is_root) return
                const cur = currentRootIfDifferent(entryKey)
                if (cur && !confirm(`"${kind.label} #${cur.id}" is currently the conversation root. Switch the root to this node?`)) return
                setRootEntry(entryKey)
              }} />
            <Tooltip text="Marks this entry as the conversation\u2019s entry point — where playback begins." placement="left">
              <span className={styles.hasHint}>Conversation root</span>
            </Tooltip>
          </label>
        )}
        {has('ends') && (
          <label className={styles.toggle}>
            <input type="checkbox" checked={entry.ends_conversation}
              onChange={e => updateEntryMeta(entryKey, { ends_conversation: e.target.checked })} />
            <Tooltip text="Marks this node as a place the conversation ends. The validator flags any dead-end that isn\u2019t connected or marked this way." placement="left">
              <span className={styles.hasHint}>Ends conversation</span>
            </Tooltip>
          </label>
        )}
        {has('multiInput') && (
          <label className={styles.toggle}>
            <input type="checkbox" checked={multiInput}
              onChange={e => setEntryMultiInput(entryKey, e.target.checked)} />
            <Tooltip text="Editor-only. Lets this node accept more than one incoming wire (default on for hubs). When off, a new incoming wire replaces the old one." placement="left">
              <span className={styles.hasHint}>Accept multiple inputs</span>
            </Tooltip>
          </label>
        )}
      </div>
    </>
  )
}

/* switch cases — an ordered list of condition→target cases (first match wins)
   plus the always-present default. Order here IS evaluation precedence. */
function SwitchCasesEditor({ entryKey, entry, model, suggestions, updateLink, deleteLink, moveCase }: {
  entryKey: Key; entry: EntryRec; model: ComposedModel; suggestions: string[]
  updateLink: (id: number, patch: { condition?: string | null }) => void
  deleteLink: (id: number) => void
  moveCase: (entryKey: Key, linkId: number, dir: -1 | 1) => void
}) {
  const mine = model.links.filter(l => l.origin_module === entry.module && l.origin_entry_id === entry.id)
  const cases = mine.filter(l => l.branch !== 'default')
  const def = mine.find(l => l.branch === 'default')
  const targetLabel = (l: { destination_module: string; destination_entry_id: number }) => {
    const t = model.entries[key(l.destination_module, l.destination_entry_id)]
    const txt = t?.fields?.[0]?.value?.trim()
    return `→ #${l.destination_entry_id}${txt ? ` ${txt.slice(0, 18)}` : ''}`
  }
  return (
    <>
      <SectionHead hint="Cases are tried top to bottom; the first whose condition holds wins. If none match, the default is taken. Wire each case and the default from the node's ports, then set conditions here.">Cases (first match wins)</SectionHead>
      {cases.length === 0 && <div className={styles.muted}>No cases yet — drag from a case port on the node to a target.</div>}
      {cases.map((l, i) => (
        <div key={l.id} className={styles.switchCase}>
          <div className={styles.switchCaseHead}>
            <span className={styles.switchCaseNo}>{i + 1}</span>
            <span className={styles.switchCaseTarget}>{l.detached ? '⊘ no target' : targetLabel(l)}</span>
            <button className={styles.addBtnSm} title="Move up" disabled={i === 0} onClick={() => moveCase(entryKey, l.id, -1)}>↑</button>
            <button className={styles.addBtnSm} title="Move down" disabled={i === cases.length - 1} onClick={() => moveCase(entryKey, l.id, 1)}>↓</button>
            <button className={styles.addBtnSm} title="Delete case" onClick={() => deleteLink(l.id)}>×</button>
          </div>
          <ExpressionInput value={l.condition ?? ''} suggestions={suggestions} placeholder="case condition, e.g. faction == 'Order'"
            onCommit={v => updateLink(l.id, { condition: v.trim() ? v : null })} />
        </div>
      ))}
      <Row label="Default" hint="Taken when no case matches. Wire it from the node's default port.">
        <span className={styles.metaValue}>{def ? targetLabel(def) : 'not wired'}</span>
      </Row>
    </>
  )
}

/* hub iteration prompts — variant 0 is the first-visit line (excluded from the
   cycle); the rest are the return pool the engine picks from per Mode. */
function HubMenuEditor({ entryKey, entry }: { entryKey: Key; entry: EntryRec }) {
  const setHubMenu = useProjectStore(s => s.setHubMenu)
  const textVal = findTextField(entry.fields)?.value ?? ''
  const variants = entry.menu_variants?.length ? entry.menu_variants : [textVal]
  const mode = entry.menu_mode ?? 'clamp'
  const setAt = (i: number, v: string) => { const n = variants.slice(); n[i] = v; setHubMenu(entryKey, { variants: n }) }
  const add = () => setHubMenu(entryKey, { variants: [...variants, ''] })
  const del = (i: number) => { const n = variants.slice(); n.splice(i, 1); setHubMenu(entryKey, { variants: n }) }
  const move = (i: number, d: -1 | 1) => { const j = i + d; if (j < 0 || j >= variants.length) return; const n = variants.slice();[n[i], n[j]] = [n[j], n[i]]; setHubMenu(entryKey, { variants: n }) }
  return (
    <>
      <SectionHead hint="The hub's prompt. The first line shows on entry and is excluded from the cycle; add return prompts shown on repeat visits, chosen per Mode. Inline {cond: a | b} still works inside any line.">Menu prompts</SectionHead>
      {variants.map((v, i) => (
        <div key={i} className={styles.switchCase}>
          <div className={styles.switchCaseHead}>
            <span className={styles.switchCaseNo}>{i === 0 ? 'first' : `\u21BB${i}`}</span>
            <span className={styles.switchCaseTarget}>{i === 0 ? 'first visit' : 'return'}</span>
            <button className={styles.addBtnSm} title="Move up" disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
            <button className={styles.addBtnSm} title="Move down" disabled={i === variants.length - 1} onClick={() => move(i, 1)}>↓</button>
            {variants.length > 1 && <button className={styles.addBtnSm} title="Remove prompt" onClick={() => del(i)}>×</button>}
          </div>
          <Buffered value={v} multiline snapshotOnFocus placeholder={i === 0 ? 'First-visit line' : 'Return prompt'} onCommit={nv => setAt(i, nv)} />
        </div>
      ))}
      <button className={styles.addRowBtn} onClick={add}>+ return prompt</button>
      {variants.length > 1 && (
        <Row label="Mode" hint="How return prompts (everything after the first) are picked on repeat visits. Engine-executed.">
          <select className={styles.input} value={mode} onChange={e => setHubMenu(entryKey, { mode: e.target.value as 'clamp' | 'cycle' | 'random' })}>
            <option value="clamp">Sequential — hold last</option>
            <option value="cycle">Cycle — loop</option>
            <option value="random">Random</option>
          </select>
        </Row>
      )}
    </>
  )
}

/* unified "when the condition fails" — role-aware: menu options choose how they
   render (visibility), flow nodes choose what happens to flow (false action). */
function WhenBlocked({ entry, role, onVisibility, onFalseAction }: {
  entry: EntryRec; role: Role
  onVisibility: (v: EntryRec['visibility']) => void
  onFalseAction: (v: EntryRec['false_condition_action']) => void
}) {
  const isMenu = role === 'choice' || role === 'hub'
  return (
    <Row label="When condition fails"
      hint={isMenu
        ? "How this option appears when its condition is false: shown, greyed out (visible but unpickable), or hidden entirely."
        : "What happens to flow when this node\u2019s condition is false: pass through to the next node, or block here."}>
      {isMenu ? (
        <select className={styles.input} value={entry.visibility} onChange={e => onVisibility(e.target.value as EntryRec['visibility'])}>
          <option value="show">show — always visible</option>
          <option value="locked">grey out — visible, unpickable</option>
          <option value="hide">hide — not rendered</option>
        </select>
      ) : (
        <select className={styles.input} value={entry.false_condition_action} onChange={e => onFalseAction(e.target.value as EntryRec['false_condition_action'])}>
          <option value="Passthrough">pass through</option>
          <option value="Block">block</option>
        </select>
      )}
    </Row>
  )
}

function CheckEditor({ check, resolutionNames, onPatch, onClear }: {
  entryKey: Key; check: BdfCheck; resolutionNames: string[]
  onPatch: (p: Partial<BdfCheck>) => void; onClear: () => void
}) {
  return (
    <div className={styles.checkBox}>
      <Row label="Input" hint="The value or expression the check tests (the actor\u2019s relevant stat or skill).">
        <Buffered value={check.input} mono onCommit={v => onPatch({ input: v })} />
      </Row>
      <Row label="Resolution" hint="Which resolution model (e.g. a dice system) evaluates this check. Defined in the template.">
        <select className={styles.input} value={check.resolution} onChange={e => onPatch({ resolution: e.target.value })}>
          {!resolutionNames.includes(check.resolution) && check.resolution && <option value={check.resolution}>{check.resolution}</option>}
          {resolutionNames.map(r => <option key={r} value={r}>{r}</option>)}
        </select>
      </Row>
      <Row label="Difficulty" hint="The target to beat, interpreted by the resolution model (e.g. a DC like \u201c12+\u201d).">
        <Buffered value={String(check.difficulty)} mono onCommit={v => onPatch({ difficulty: v })} />
      </Row>
      <Row label="Persistence" hint="retryable: the player can attempt again. one_shot: it resolves once and sticks.">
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

/* ───────────────────────────── jump target ─────────────────────────────── */

function JumpTargetPicker({ entryKey, entry }: { entryKey: Key; entry: EntryRec }) {
  const model = useProjectStore(s => s.model)!
  const createLink = useProjectStore(s => s.createLink)
  const deleteLink = useProjectStore(s => s.deleteLink)

  // a jump has a single target = its one outgoing link
  const current = model.links.find(l => l.origin_module === entry.module && l.origin_entry_id === entry.id)
  const currentConvKey = current ? key(current.destination_module, current.destination_conversation_id) : ''
  const currentEntryKey = current ? key(current.destination_module, current.destination_entry_id) : ''

  const conversations = Object.values(model.conversations)
  const [convKey, setConvKey] = useState<string>(
    currentConvKey || (conversations[0] ? key(conversations[0].module, conversations[0].id) : ''))

  useEffect(() => { if (currentConvKey && currentConvKey !== convKey) setConvKey(currentConvKey) }, [currentConvKey])

  const selectedConv = convKey ? model.conversations[convKey] : undefined
  const targetEntries = selectedConv
    ? Object.values(model.entries).filter(e => e.module === selectedConv.module && e.conversation_id === selectedConv.id)
    : []

  const setTarget = (destKey: string) => {
    if (current) deleteLink(current.id)          // jump has one target — replace
    if (destKey) createLink(entryKey, destKey, 'out')
  }

  return (
    <>
      <SectionHead hint="Where this jump sends the conversation. A target in another conversation appears as a portal on the canvas.">Jump target</SectionHead>
      <Row label="Conversation" hint="The destination conversation — this graph or any other.">
        <select className={styles.input} value={convKey} onChange={e => setConvKey(e.target.value)}>
          {conversations.length === 0 && <option value="">(no conversations)</option>}
          {conversations.map(c => {
            const ck = key(c.module, c.id)
            return <option key={ck} value={ck}>{c.title ?? `${c.module}:${c.id}`}</option>
          })}
        </select>
      </Row>
      <Row label="Entry" hint="The destination entry within that conversation.">
        <select className={styles.input} value={currentConvKey === convKey ? currentEntryKey : ''}
          onChange={e => setTarget(e.target.value)}>
          <option value="">— none —</option>
          {targetEntries.map(e => {
            const ek = key(e.module, e.id)
            return <option key={ek} value={ek}>{entrySummary(e)}{ek === entryKey ? ' (self)' : ''}</option>
          })}
        </select>
      </Row>
      {current && <button className={styles.dangerBtn} onClick={() => deleteLink(current.id)}>Clear target</button>}
    </>
  )
}

/* ───────────────────────────── speaker picker ──────────────────────────── */

function SpeakerPicker({ entryKey, assets, speakerKey }: { entryKey: Key; assets: AssetRec[]; speakerKey: string }) {
  const updateEntryMeta = useProjectStore(s => s.updateEntryMeta)
  const categories = [...new Set(assets.map(a => a.type))]
  const currentType = speakerKey ? assets.find(a => key(a.module, a.id) === speakerKey)?.type : undefined
  const [category, setCategory] = useState<string>(
    currentType ?? (categories.includes('Character') ? 'Character' : categories[0] ?? ''))

  // follow the speaker's type if it changes underneath us (e.g. PC default)
  useEffect(() => { if (currentType && currentType !== category) setCategory(currentType) }, [currentType])

  const filtered = assets.filter(a => a.type === category)

  return (
    <>
      <Row label="Category" hint="Filter the speaker list by asset type. Most lines are spoken by Characters.">
        <select className={styles.input} value={category} onChange={e => setCategory(e.target.value)}>
          {categories.length === 0 && <option value="">(no assets)</option>}
          {categories.map(c => <option key={c} value={c}>{c}</option>)}
        </select>
      </Row>
      <Row label="Asset" hint="Pick the speaking asset. Sets the entry\u2019s speaker reference.">
        <select className={styles.input} value={speakerKey}
          onChange={e => {
            if (!e.target.value) { updateEntryMeta(entryKey, { speaker_module: undefined, speaker_ref: undefined }); return }
            const { module, id } = parseKey(e.target.value)
            updateEntryMeta(entryKey, { speaker_module: module, speaker_ref: id })
          }}>
          <option value="">— none —</option>
          {filtered.map(a => {
            const ak = key(a.module, a.id)
            return <option key={ak} value={ak}>{assetLabel(a)}{a.is_pc ? ' (PC)' : ''}</option>
          })}
        </select>
      </Row>
    </>
  )
}

/* ───────────────────────── conversation inspector ──────────────────────── */

function ConversationInspector({ convKey }: { convKey: Key }) {
  const model = useProjectStore(s => s.model)!
  const setConversationTitle = useProjectStore(s => s.setConversationTitle)
  const conv = model.conversations[convKey]
  const nodeCount = Object.values(model.entries).filter(e => e.module === conv.module && e.conversation_id === conv.id).length
  const root = model.entries[key(conv.module, conv.root_entry_id)]
  const xlinks = model.links.filter(l => {
    const o = key(l.origin_module, l.origin_conversation_id)
    const d = key(l.destination_module, l.destination_conversation_id)
    return (o === convKey) !== (d === convKey)
  }).length
  return (
    <>
      <header className={styles.head}>
        <span className={styles.headDot} data-swatch="teal" />
        <span className={styles.headTitle}>Conversation</span>
        <span className={styles.headId}>#{conv.id}</span>
        <span className={styles.headModule}>{conv.module}</span>
      </header>
      <SectionHead hint="The conversation\u2019s display name. You can also double-click it in the Graphs list to rename.">Title</SectionHead>
      <Row label="Name" hint="What this conversation is called in the Graphs list.">
        <Buffered value={conv.title ?? ''} onCommit={v => setConversationTitle(convKey, v)} />
      </Row>
      <Row label="Nodes" hint="How many entries this conversation contains."><span className={styles.metaValue}>{nodeCount}</span></Row>
      <Row label="Root" hint="The entry where playback begins."><span className={styles.metaValue}>{root ? `${ROLE_META[root.role as Role]?.label ?? root.role} #${root.id}` : '—'}</span></Row>
      <Row label="Cross-links" hint="Links into or out of other conversations (shown as portals)."><span className={styles.metaValue}>{xlinks}</span></Row>
    </>
  )
}

/* ─────────────────── set node: structured variable mutation ──────────────── */

function OperandLiteralInput({ type, operand, members, onCommit }: {
  type?: VarType; operand: string; members?: string[]; onCommit: (formatted: string) => void
}) {
  const display = displayLiteral(operand)
  if (type === 'bool') {
    return (
      <select className={styles.input} value={display === 'true' ? 'true' : 'false'} onChange={e => onCommit(formatLiteral('bool', e.target.value))}>
        <option value="false">false</option>
        <option value="true">true</option>
      </select>
    )
  }
  if (type === 'enum') {
    return (
      <select className={styles.input} value={display} onChange={e => onCommit(formatLiteral('enum', e.target.value))}>
        <option value="">(choose)</option>
        {(members ?? []).map(m => <option key={m} value={m}>{m}</option>)}
      </select>
    )
  }
  const ph = type === 'int' ? 'whole number' : type === 'float' ? 'number' : 'text'
  return <Buffered value={display} placeholder={ph} onCommit={raw => onCommit(formatLiteral(type, raw))} />
}

function SetOpEditor({ entryKey, entry, model }: { entryKey: Key; entry: EntryRec; model: ComposedModel }) {
  const updateEntryMeta = useProjectStore(s => s.updateEntryMeta)
  const raw = entry.effect ?? ''
  const op = parseSetEffect(raw)
  const knownNames = useMemo(() => new Set(Object.keys(model.variables)), [model.variables])
  const varList = useMemo(() => Object.values(model.variables), [model.variables])

  // an effect that isn't a simple assignment: show it raw rather than guess.
  if (raw.trim() && !op) {
    return (
      <>
        <SectionHead hint="This effect isn't a simple variable assignment, so it's shown raw. Clear it to use the builder.">Set variable</SectionHead>
        <Row label="Effect (raw)" hint="Not a single-variable mutation — edit as text, or clear to use the builder.">
          <Buffered value={raw} multiline onCommit={v => updateEntryMeta(entryKey, { effect: v.trim() ? v : null })} />
        </Row>
      </>
    )
  }

  const variable = op?.variable ?? ''
  const targetVar = model.variables[variable]
  const type = targetVar?.type
  const ops = operatorsForType(type)
  const operator: SetOperator = op && ops.some(o => o.id === op.operator) ? op.operator : 'set'
  const opMeta = operatorMeta(operator)

  const write = (next: Partial<SetOp>) => {
    const merged: SetOp = { variable, operator, operand: op?.operand ?? '', ...next }
    if (!merged.variable.trim()) { updateEntryMeta(entryKey, { effect: null }); return }
    const t = model.variables[merged.variable]?.type
    if (!operatorsForType(t).some(o => o.id === merged.operator)) merged.operator = 'set'
    updateEntryMeta(entryKey, { effect: serializeSetEffect(merged) })
  }
  const setOperand = (formatted: string) => write({ operand: formatted })

  const mode: 'literal' | 'ref' = op && isVarRef(op.operand, knownNames) ? 'ref' : 'literal'
  const sameTypeVars = varList.filter(v => v.name !== variable && (!type || v.type === type))

  return (
    <>
      <SectionHead hint="This node applies one variable change, then continues. The operators offered match the variable's type.">Set variable</SectionHead>
      <Row label="Name" hint="The variable to change — type it or pick a declared one; its type filters the operators.">
        <NameInput value={variable} placeholder="e.g. gold" suggestions={varList.map(v => v.name)}
          onCommit={v => write({ variable: v.trim() })} />
      </Row>
      {variable && !targetVar && <div className={styles.emptyHint}>No declared variable named &ldquo;{variable}&rdquo; — operators aren&rsquo;t filtered.</div>}
      <Row label="Operator" hint="Filtered by the variable's type.">
        <select className={styles.input} value={operator} onChange={e => write({ operator: e.target.value as SetOperator })}>
          {ops.map(o => <option key={o.id} value={o.id}>{o.symbol}  {o.label}</option>)}
        </select>
      </Row>
      {opMeta.hasOperand && (
        <Row label="Value" hint="A literal, or a reference to another variable of the same type (e.g. gold += reward_amount).">
          <div className={styles.setOperand}>
            <select className={styles.setOperandMode} value={mode}
              onChange={e => e.target.value === 'ref' ? setOperand(sameTypeVars[0]?.name ?? '') : setOperand(formatLiteral(type, ''))}>
              <option value="literal">literal</option>
              <option value="ref">variable</option>
            </select>
            {mode === 'ref'
              ? <select className={styles.input} value={op?.operand ?? ''} onChange={e => setOperand(e.target.value)}>
                  {sameTypeVars.length === 0 && <option value="">(no same-type variable)</option>}
                  {sameTypeVars.map(v => <option key={v.name} value={v.name}>{v.name}</option>)}
                </select>
              : <OperandLiteralInput type={type} operand={op?.operand ?? ''} members={targetVar?.members} onCommit={setOperand} />}
          </div>
        </Row>
      )}
    </>
  )
}

/* ───────────────────────────── variable inspector ──────────────────────── */

function VariableInspector({ name }: { name: string }) {
  const model = useProjectStore(s => s.model)!
  const updateVariable = useProjectStore(s => s.updateVariable)
  const renameVariable = useProjectStore(s => s.renameVariable)
  const deleteVariable = useProjectStore(s => s.deleteVariable)
  const v = model.variables[name]
  const usage = analyzeVariableUsage(model).get(name) ?? { reads: 0, writes: 0 }

  return (
    <>
      <header className={styles.head}>
        <span className={styles.headDot} data-swatch="amber" />
        <span className={styles.headTitle}>Variable</span>
        <span className={styles.headModule}>{v.module}</span>
      </header>
      <SectionHead hint="The variable\u2019s name. Renaming updates every reference in conditions, effects, and link guards.">Name</SectionHead>
      <Row label="Name" hint="Rename safely — all references follow.">
        <Buffered value={name} onCommit={nv => { if (nv.trim() && nv.trim() !== name) renameVariable(name, nv.trim()) }} />
      </Row>

      <SectionHead hint="What kind of value this variable holds, where it lives, and what it's for.">Definition</SectionHead>
      <Row label="Type" hint="The value type. Changing it resets the default (and clears enum members).">
        <select className={styles.input} value={v.type} onChange={e => updateVariable(name, { type: e.target.value as VarType })}>
          {VAR_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
        </select>
      </Row>
      <Row label="Scope" hint="global persists across the game; conversation resets per conversation; temp is transient.">
        <select className={styles.input} value={v.scope} onChange={e => updateVariable(name, { scope: e.target.value as 'global' | 'conversation' | 'temp' })}>
          <option value="global">global</option>
          <option value="conversation">conversation</option>
          <option value="temp">temp</option>
        </select>
      </Row>
      <Row label="Hint" hint="An optional note describing what this variable is for — shown to you, not the engine.">
        <Buffered value={v.hint ?? ''} multiline placeholder="optional — what is this variable for?"
          onCommit={h => updateVariable(name, { hint: h.trim() || undefined })} />
      </Row>

      {v.type === 'enum' && <EnumMembersEditor name={name} members={v.members ?? []} />}

      <SectionHead hint="The starting value, before any effect changes it.">Default</SectionHead>
      <VarDefaultInput name={name} v={v} />

      <SectionHead hint="Where this variable is used across the project — your manifest of what the engine must read and write.">Usage</SectionHead>
      <Row label="Read by" hint="Conditions, link guards, and inline text that reference this variable."><span className={styles.metaValue}>{usage.reads}</span></Row>
      <Row label="Written by" hint="Effects that assign to this variable."><span className={styles.metaValue}>{usage.writes}</span></Row>
      {usage.writes === 0 && usage.reads > 0 && (
        <div className={styles.emptyHint}>Never set by an effect — the engine is expected to supply this value.</div>
      )}
      {usage.reads === 0 && usage.writes === 0 && (
        <div className={styles.emptyHint}>Not referenced anywhere yet.</div>
      )}
      <button className={styles.dangerBtn}
        onClick={() => { if (confirm(`Delete variable "${name}"? References to it will be flagged as unknown.`)) deleteVariable(name) }}>
        Delete variable
      </button>
    </>
  )
}

/* enum members — an add-as-you-go list, like the hub's return prompts */
function EnumMembersEditor({ name, members }: { name: string; members: string[] }) {
  const updateVariable = useProjectStore(s => s.updateVariable)
  const write = (n: string[]) => updateVariable(name, { members: n })
  const setAt = (i: number, val: string) => { const n = members.slice(); n[i] = val; write(n) }
  const add = () => write([...members, ''])
  const del = (i: number) => { const n = members.slice(); n.splice(i, 1); write(n) }
  const move = (i: number, d: -1 | 1) => { const j = i + d; if (j < 0 || j >= members.length) return; const n = members.slice();[n[i], n[j]] = [n[j], n[i]]; write(n) }
  return (
    <>
      <SectionHead hint="The allowed values for this enum. Order is meaningful — the engine may treat it as low-to-high.">Enum members</SectionHead>
      {members.length === 0 && <div className={styles.muted}>No members yet — add the allowed values.</div>}
      {members.map((mem, i) => (
        <div key={i} className={styles.switchCase}>
          <div className={styles.switchCaseHead}>
            <span className={styles.switchCaseNo}>{i + 1}</span>
            <button className={styles.addBtnSm} title="Move up" disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
            <button className={styles.addBtnSm} title="Move down" disabled={i === members.length - 1} onClick={() => move(i, 1)}>↓</button>
            <button className={styles.addBtnSm} title="Remove" onClick={() => del(i)}>×</button>
          </div>
          <Buffered value={mem} placeholder={`member ${i + 1}`} onCommit={val => setAt(i, val)} />
        </div>
      ))}
      <button className={styles.addRowBtn} onClick={add}>+ member</button>
    </>
  )
}

/* default value input, shaped by the variable's type */
function VarDefaultInput({ name, v }: { name: string; v: VariableRec }) {
  const updateVariable = useProjectStore(s => s.updateVariable)
  const set = (d: unknown) => updateVariable(name, { default: d })
  if (v.type === 'bool') {
    return (
      <Row label="Default" hint="The starting boolean value.">
        <select className={styles.input} value={String(v.default === true)} onChange={e => set(e.target.value === 'true')}>
          <option value="false">false</option>
          <option value="true">true</option>
        </select>
      </Row>
    )
  }
  if (v.type === 'enum') {
    const members = v.members ?? []
    return (
      <Row label="Default" hint="The starting member. Pick from the enum's values.">
        <select className={styles.input} value={v.default == null ? '' : String(v.default)} onChange={e => set(e.target.value || null)}>
          <option value="">(none)</option>
          {members.map(m => <option key={m} value={m}>{m}</option>)}
        </select>
      </Row>
    )
  }
  if (v.type === 'int' || v.type === 'float') {
    return (
      <Row label="Default" hint={v.type === 'int' ? 'The starting whole-number value.' : 'The starting numeric value.'}>
        <Buffered value={v.default == null ? '' : String(v.default)}
          onCommit={raw => {
            const n = v.type === 'int' ? parseInt(raw, 10) : parseFloat(raw)
            set(Number.isFinite(n) ? n : 0)
          }} />
      </Row>
    )
  }
  return (
    <Row label="Default" hint="The starting string value.">
      <Buffered value={v.default == null ? '' : String(v.default)} onCommit={raw => set(raw)} />
    </Row>
  )
}

/* ─────────────────────────── category inspector ────────────────────────── */

function AssetTypeInspector({ name }: { name: string }) {
  const model = useProjectStore(s => s.model)!
  const renameAssetType = useProjectStore(s => s.renameAssetType)
  const deleteAssetType = useProjectStore(s => s.deleteAssetType)
  const updateAssetType = useProjectStore(s => s.updateAssetType)
  const def = (model.template.asset_types as Record<string, AssetTypeDef>)?.[name]
  const inUse = Object.values(model.assets).filter(a => a.type === name).length
  const fields = def?.fields ?? []

  if (!def) return <div className={styles.empty}>Category not found</div>
  return (
    <>
      <header className={styles.head}>
        <span className={styles.headDot} data-swatch="teal" />
        <span className={styles.headTitle}>Category</span>
      </header>
      <SectionHead hint="The category name. Renaming re-points every asset of this type.">Name</SectionHead>
      <Row label="Name" hint="Rename safely — assets of this category follow.">
        <Buffered value={name} onCommit={nv => { if (nv.trim() && nv.trim() !== name) renameAssetType(name, nv.trim()) }} />
      </Row>
      <Row label="Label" hint="Optional display label shown in the Library instead of the raw name.">
        <Buffered value={def.label ?? ''} placeholder={name} onCommit={v => updateAssetType(name, { label: v })} />
      </Row>
      <Row label="Icon" hint="Optional icon hint carried in the template (engine/editor cosmetic).">
        <Buffered value={def.icon ?? ''} placeholder="—" onCommit={v => updateAssetType(name, { icon: v })} />
      </Row>
      <FieldSchemaEditor name={name} fields={fields} categories={Object.keys(model.template.asset_types ?? {})} />
      <SectionHead hint="How many library assets use this category.">Usage</SectionHead>
      <Row label="Assets" hint="Assets currently of this category."><span className={styles.metaValue}>{inUse}</span></Row>
      {inUse > 0 && <div className={styles.emptyHint}>Reassign or remove these assets before deleting the category.</div>}
      <button className={styles.dangerBtn} disabled={inUse > 0}
        onClick={() => deleteAssetType(name)}>
        Delete category
      </button>
    </>
  )
}

/* ─────────────────── module / resolution read-only inspectors ───────────── */

function ModuleInspector({ id }: { id: string }) {
  const model = useProjectStore(s => s.model)!
  const kind = model.modules[id]
  if (!kind) return <div className={styles.empty}>Module not found</div>
  const path = model.modulePaths[id]
  const convs = Object.values(model.conversations).filter(c => c.module === id)
  const entries = Object.values(model.entries).filter(e => e.module === id)
  const assets = Object.values(model.assets).filter(a => a.module === id)
  return (
    <>
      <header className={styles.head}>
        <span className={styles.headDot} data-swatch="indigo" />
        <span className={styles.headTitle}>Module</span>
      </header>
      <SectionHead hint="Module identity and file. These are structural and set when the module is created.">Module</SectionHead>
      <Row label="ID" hint="The module identifier."><span className={styles.metaValue}>{id}</span></Row>
      <Row label="Kind" hint="content holds conversations; library holds assets and resolutions; template holds types."><span className={styles.metaValue}>{kind}</span></Row>
      <Row label="Path" hint="Where this module is written in the exported bundle."><span className={styles.metaValue}>{path}</span></Row>
      <SectionHead hint="What this module currently contains.">Contents</SectionHead>
      {kind === 'content' && <>
        <Row label="Conversations" hint="Conversations in this module."><span className={styles.metaValue}>{convs.length}</span></Row>
        <Row label="Nodes" hint="Total entries across this module's conversations."><span className={styles.metaValue}>{entries.length}</span></Row>
      </>}
      {kind === 'library' && (
        <Row label="Assets" hint="Library assets held in this module."><span className={styles.metaValue}>{assets.length}</span></Row>
      )}
    </>
  )
}

function ResolutionInspector({ name }: { name: string }) {
  const model = useProjectStore(s => s.model)!
  const updateResolutionModel = useProjectStore(s => s.updateResolutionModel)
  const r = model.resolution_models[name]
  if (!r) return <div className={styles.empty}>Resolution not found</div>
  const usedBy = Object.values(model.entries).filter(e => e.check?.resolution === name).length
  return (
    <>
      <header className={styles.head}>
        <span className={styles.headDot} data-swatch="amber" />
        <span className={styles.headTitle}>Resolution model</span>
      </header>
      <SectionHead hint="The check system a Check node can call. These fields are the BDF contract the engine implements.">Resolution</SectionHead>
      <Row label="Name" hint="Referenced by a Check node's Resolution field."><span className={styles.metaValue}>{r.name}</span></Row>
      <Row label="Roll fn" hint="The roll expression/function the engine evaluates (e.g. 1d20)."><span className={styles.metaValue}>{r.roll_fn || '—'}</span></Row>
      <Row label="Label" hint="Optional display label."><span className={styles.metaValue}>{r.label || '—'}</span></Row>
      <Row label="Auto success" hint="Optional threshold/condition for an automatic success."><span className={styles.metaValue}>{r.auto_success || '—'}</span></Row>
      <Row label="Auto fail" hint="Optional threshold/condition for an automatic failure."><span className={styles.metaValue}>{r.auto_fail || '—'}</span></Row>
      <Row label="Module" hint="The library module that holds this resolution."><span className={styles.metaValue}>{r.module}</span></Row>
      <SectionHead hint="Your notes on this resolver: what it should do once it's wired up in the game engine, so authors know how a check using it will play out. Saved with the project; no runtime effect.">Description</SectionHead>
      <Buffered value={r.description ?? ''} multiline
        placeholder="What should this resolver do in the engine? e.g. roll 2d6 + skill vs difficulty; a natural 12 always succeeds."
        onCommit={v => updateResolutionModel(name, { description: v })} />
      <SectionHead hint="How many Check nodes call this resolution.">Usage</SectionHead>
      <Row label="Checks" hint="Check nodes referencing this resolution."><span className={styles.metaValue}>{usedBy}</span></Row>
    </>
  )
}

/* category field-schema authoring — defines the fields every asset of a category
   carries. A friendly "type" maps to the storage type + editor widget the asset
   inspector already renders (AssetFieldWidget). */
type FieldKind = 'Short text' | 'Long text' | 'Number' | 'Toggle' | 'Select' | 'Reference'
const FIELD_KINDS: FieldKind[] = ['Short text', 'Long text', 'Number', 'Toggle', 'Select', 'Reference']

function kindOf(fd: AssetFieldDef): FieldKind {
  if (fd.widget === 'multiline') return 'Long text'
  if (fd.widget === 'select') return 'Select'
  if (fd.widget === 'toggle') return 'Toggle'
  if (fd.widget === 'reference' || fd.type === 'Reference') return 'Reference'
  if (fd.type === 'Number') return 'Number'
  return 'Short text'
}
function applyKind(fd: AssetFieldDef, kind: FieldKind): AssetFieldDef {
  const base: AssetFieldDef = { ...fd }
  delete base.options; delete base.ref_types; delete base.widget
  switch (kind) {
    case 'Long text': return { ...base, type: 'Text', widget: 'multiline' }
    case 'Number': return { ...base, type: 'Number' }
    case 'Toggle': return { ...base, type: 'Boolean', widget: 'toggle' }
    case 'Select': return { ...base, type: 'Text', widget: 'select', options: fd.options ?? [] }
    case 'Reference': return { ...base, type: 'Reference', widget: 'reference', ref_types: fd.ref_types ?? [] }
    default: return { ...base, type: 'Text', widget: 'line' }
  }
}

function FieldSchemaEditor({ name, fields, categories }: { name: string; fields: AssetFieldDef[]; categories: string[] }) {
  const setAssetTypeFields = useProjectStore(s => s.setAssetTypeFields)
  const commit = (next: AssetFieldDef[]) => setAssetTypeFields(name, next)
  const patch = (i: number, p: Partial<AssetFieldDef>) => commit(fields.map((f, j) => (j === i ? { ...f, ...p } : f)))
  const setKind = (i: number, k: FieldKind) => commit(fields.map((f, j) => (j === i ? applyKind(f, k) : f)))
  const add = () => commit([...fields, { title: `field_${fields.length + 1}`, type: 'Text', widget: 'line' }])
  const del = (i: number) => commit(fields.filter((_, j) => j !== i))
  const move = (i: number, d: -1 | 1) => { const j = i + d; if (j < 0 || j >= fields.length) return; const n = fields.slice();[n[i], n[j]] = [n[j], n[i]]; commit(n) }

  return (
    <>
      <SectionHead hint="The fields every asset of this category carries. New assets are seeded from this, and existing assets render these fields too (blank until filled).">Field schema ({fields.length})</SectionHead>
      {fields.length === 0 && <div className={styles.emptyHint}>No fields yet — assets carry just a name until you add some.</div>}
      {fields.map((fd, i) => {
        const kind = kindOf(fd)
        return (
          <div key={i} className={styles.switchCase}>
            <div className={styles.switchCaseHead}>
              <Buffered value={fd.title} placeholder="field name" onCommit={v => patch(i, { title: v.trim() || fd.title })} />
              <button className={styles.addBtnSm} title="Move up" disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
              <button className={styles.addBtnSm} title="Move down" disabled={i === fields.length - 1} onClick={() => move(i, 1)}>↓</button>
              <button className={styles.addBtnSm} title="Remove field" onClick={() => del(i)}>×</button>
            </div>
            <Row label="Type" hint="How this field is stored and edited on each asset.">
              <select className={styles.input} value={kind} onChange={e => setKind(i, e.target.value as FieldKind)}>
                {FIELD_KINDS.map(k => <option key={k} value={k}>{k}</option>)}
              </select>
            </Row>
            {kind === 'Select' && (
              <Row label="Options" hint="Comma-separated choices for the dropdown.">
                <Buffered value={(fd.options ?? []).join(', ')} onCommit={v => patch(i, { options: v.split(',').map(s => s.trim()).filter(Boolean) })} />
              </Row>
            )}
            {kind === 'Reference' && (
              <Row label="Points to" hint={`Comma-separated categories this can reference. Available: ${categories.join(', ') || '—'}`}>
                <Buffered value={(fd.ref_types ?? []).join(', ')} onCommit={v => patch(i, { ref_types: v.split(',').map(s => s.trim()).filter(Boolean) })} />
              </Row>
            )}
            {kind !== 'Toggle' && (
              <Row label="Default" hint="Optional default value for new assets of this category.">
                <Buffered value={fd.default ?? ''} onCommit={v => patch(i, { default: v.trim() || undefined })} />
              </Row>
            )}
            <label className={styles.toggle}>
              <input type="checkbox" checked={!!fd.required} onChange={e => patch(i, { required: e.target.checked || undefined })} />
              <span className={styles.hasHint}>Required</span>
            </label>
          </div>
        )
      })}
      <button className={styles.addRowBtn} onClick={add}>+ field</button>
    </>
  )
}

/* ─────────────────────────── archetype inspector ───────────────────────── */

const FIELD_OPTIONS: { id: FieldId; label: string }[] = [
  { id: 'speaker', label: 'Speaker' },
  { id: 'text', label: 'Content text' },
  { id: 'condition', label: 'Condition (gate)' },
  { id: 'effect', label: 'Effect (mutation)' },
  { id: 'check', label: 'Check (roll)' },
  { id: 'whenBlocked', label: 'When condition fails' },
  { id: 'linkPolicy', label: 'Link policy' },
  { id: 'ends', label: 'Ends conversation' },
  { id: 'root', label: 'Conversation root' },
  { id: 'multiInput', label: 'Accept multiple inputs' },
  { id: 'jumpTarget', label: 'Jump target' },
]
const SWATCHES = ['sky', 'amber', 'violet', 'rose', 'coral', 'teal', 'sage', 'gold', 'fog']
const KIND_GROUPS = ['Content', 'Flow'] as const

function ArchetypeInspector({ id }: { id: string }) {
  const model = useProjectStore(s => s.model)!
  const updateNodeKind = useProjectStore(s => s.updateNodeKind)
  const deleteNodeKind = useProjectStore(s => s.deleteNodeKind)
  const kind = resolveNodeKinds(model).find(k => k.id === id)
  if (!kind) return <div className={styles.empty}>Node type not found</div>

  const toggleField = (f: FieldId) => {
    const has = kind.fields.includes(f)
    updateNodeKind(id, { fields: has ? kind.fields.filter(x => x !== f) : [...kind.fields, f] })
  }

  return (
    <>
      <header className={styles.head}>
        <span className={styles.headDot} data-swatch={kind.swatch} />
        <span className={styles.headTitle}>Node type</span>
        <span className={styles.headModule}>template</span>
      </header>

      <div className={styles.emptyHint}>Edits fork the built-in defaults into this project's template, where they save and travel with the file.</div>

      <SectionHead hint="How this archetype presents in the palette and inspector.">Identity</SectionHead>
      <Row label="Label" hint="Name shown in the palette, Tab menu, and on the node.">
        <Buffered value={kind.label} onCommit={v => v.trim() && updateNodeKind(id, { label: v.trim() })} />
      </Row>
      <Row label="Role" hint="The underlying BDF role — determines ports and runtime behavior.">
        <select className={styles.input} value={kind.role} onChange={e => updateNodeKind(id, { role: e.target.value as Role })}>
          {ENTRY_ROLES.map(r => <option key={r} value={r}>{ROLE_META[r].label}</option>)}
        </select>
      </Row>
      <Row label="Palette group" hint="Which palette section this archetype sits in.">
        <select className={styles.input} value={kind.group} onChange={e => updateNodeKind(id, { group: e.target.value as NodeKind['group'] })}>
          {KIND_GROUPS.map(g => <option key={g} value={g}>{g}</option>)}
        </select>
      </Row>
      <Row label="Colour" hint="Swatch used for the node and its palette chip.">
        <select className={styles.input} value={kind.swatch} onChange={e => updateNodeKind(id, { swatch: e.target.value })}>
          {SWATCHES.map(s => <option key={s} value={s}>{s}</option>)}
        </select>
      </Row>
      <Row label="Hint" hint="One-line description shown as a tooltip.">
        <Buffered value={kind.hint} onCommit={v => updateNodeKind(id, { hint: v })} />
      </Row>
      <div className={styles.toggleRow}>
        <label className={styles.toggle}>
          <input type="checkbox" checked={!!kind.advanced}
            onChange={e => updateNodeKind(id, { advanced: e.target.checked })} />
          <Tooltip text="Advanced archetypes are kept off the palette/Tab menu but remain selectable from a node's Type dropdown." placement="left">
            <span className={styles.hasHint}>Advanced (off the palette)</span>
          </Tooltip>
        </label>
      </div>

      <SectionHead hint="Which inspector fields this archetype surfaces. This is the workflow opinion — only what's checked appears when authoring this node.">Exposed fields</SectionHead>
      {FIELD_OPTIONS.map(f => (
        <label key={f.id} className={styles.toggle} style={{ display: 'flex', padding: '3px 0' }}>
          <input type="checkbox" checked={kind.fields.includes(f.id)} onChange={() => toggleField(f.id)} />
          <span className={styles.hasHint}>{f.label}</span>
        </label>
      ))}

      <button className={styles.dangerBtn}
        onClick={() => { if (confirm(`Delete node type "${kind.label}"? Existing nodes using it fall back to a role-inferred type.`)) deleteNodeKind(id) }}>
        Delete node type
      </button>
    </>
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
  const setAssetIsPc = useProjectStore(s => s.setAssetIsPc)
  const deleteAsset = useProjectStore(s => s.deleteAsset)
  const otherPc = Object.values(model.assets).find(a => a.is_pc && key(a.module, a.id) !== assetKey)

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

      <SectionHead hint="How the engine identifies this asset and what type it is.">Identity</SectionHead>
      <Row label="External ID" hint="Stable id the engine uses to reference this asset, e.g. has_item('guild_seal').">
        <Buffered value={asset.external_id ?? ''} mono snapshotOnFocus
          onCommit={v => setAssetExternalId(assetKey, v)} />
      </Row>
      <Row label="Type" hint="The asset\u2019s type, which determines which fields it has. Types are declared in the template.">
        <select className={styles.input} value={asset.type} onChange={e => setAssetType(assetKey, e.target.value)}>
          {!assetTypes[asset.type] && <option value={asset.type}>{asset.type}</option>}
          {Object.entries(assetTypes).map(([t, d]) => <option key={t} value={t}>{d.label ?? t}</option>)}
        </select>
      </Row>
      <div className={styles.toggleRow}>
        <label className={styles.toggle}>
          <input type="checkbox" checked={asset.is_pc}
            onChange={e => {
              if (e.target.checked && otherPc) {
                if (!confirm(`"${assetDisplayName(otherPc)}" is currently the player character. Switch it to this asset?`)) return
              }
              setAssetIsPc(assetKey, e.target.checked)
            }} />
          <Tooltip text="Marks this asset as the player character. New Choice/Hub nodes default their speaker to it. Only one asset can be the PC." placement="left">
            <span className={styles.hasHint}>Player character</span>
          </Tooltip>
        </label>
      </div>

      <SectionHead hint="Fields declared for this asset type in the template.">Fields</SectionHead>
      {declared.map(fd => (
        <Row key={fd.title} label={fd.label ?? fd.title} hint={fd.hint ?? `Value for ${fd.label ?? fd.title}.`}>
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

      <button className={styles.dangerBtn}
        onClick={() => { if (confirm(`Delete "${assetDisplayName(asset)}"? Entries that use it as a speaker will show an unresolved-speaker warning.`)) deleteAsset(assetKey) }}>
        Delete asset
      </button>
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

      <SectionHead hint="How this link is weighted and gated when the engine chooses an outgoing path.">Routing</SectionHead>
      <Row label="Priority" hint="Ordering weight when several links compete: High, Normal, or Low. Drives choice/hub order.">
        <select className={styles.input} value={link.priority}
          onChange={e => updateLink(link.id, { priority: e.target.value as LinkRec['priority'] })}>
          <option value="High">High</option>
          <option value="Normal">Normal</option>
          <option value="Low">Low</option>
        </select>
      </Row>
      <Row label="Condition" hint="Optional guard expression; the link is only taken when it evaluates true.">
        <ExpressionInput value={link.condition ?? ''}
          suggestions={[...Object.keys(model.variables), ...Object.keys(model.computed), ...BUILTINS]}
          placeholder="optional guard expression"
          onCommit={v => updateLink(link.id, { condition: v.trim() ? v : null })} />
      </Row>

      <button className={styles.dangerBtn} onClick={() => deleteLink(link.id)}>Delete link</button>
    </>
  )
}

/* ───────────────────────────────── helpers ─────────────────────────────── */

function assetLabel(a: AssetRec): string {
  return assetDisplayName(a)
}

function entrySummary(e: EntryRec): string {
  const primary = findTextField(e.fields)?.value
  const label = ROLE_META[normalizeRole(e.role) as Role]?.label ?? e.role
  return primary ? `${label} · ${truncate(primary, 40)}` : `${label} #${e.id}`
}

function isLongField(f: BdfField): boolean {
  return isTextTitle(f.title) || f.value.length > 48
}

const TEXT_FIELD_LABELS: Record<string, string> = { say: 'Dialogue', choice: 'Option label', hub: 'Menu prompt' }
function isTextTitle(t: string): boolean { return t === 'Text' || t === 'DialogueText' || t === 'MenuText' }
function textFieldLabel(role: string): string { return TEXT_FIELD_LABELS[role] ?? 'Text' }
function textFieldHint(role: string): string {
  switch (role) {
    case 'choice': return 'The option label shown to the player in the menu.'
    case 'hub': return 'The menu prompt shown at this hub.'
    default: return 'The spoken text shown to the player for this entry.'
  }
}

function fieldHint(title: string): string {
  return `Value for the \u201c${title}\u201d field.`
}

function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n - 1) + '…' : s
}
