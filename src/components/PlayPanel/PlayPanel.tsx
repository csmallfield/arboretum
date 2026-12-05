import { useEffect, useMemo, useRef, useState } from 'react'
import { useProjectStore } from '@/store/projectStore'
import { useGraphStore } from '@/store/graphStore'
import { useSelectionStore } from '@/store/selectionStore'
import { usePlayStore, focusEntry, type TranscriptItem } from '@/store/playStore'
import type { ComposedModel, VariableRec } from '@/types/model'
import type { Value } from '@/lib/expr'
import styles from './PlayPanel.module.css'

/*
 * PlayPanel — step through a conversation inside the editor. It drives the
 * reference interpreter in lib/runtime.ts, so what plays here is what an
 * engine following docs/runtime-semantics.md will play. The transcript shows
 * spoken lines and choices; "Details" interleaves what the runtime did between
 * them (effects, skipped nodes, branch decisions, engine events).
 */

const ITEM_CALL = /(?:has_item|item_count)\(\s*['"]([^'"]+)['"]/g

/** Item ids the project's expressions ask about — the inventory worth offering. */
function referencedItems(model: ComposedModel): string[] {
  const out = new Set<string>()
  const scan = (s: string | null | undefined) => {
    if (!s) return
    ITEM_CALL.lastIndex = 0
    let m: RegExpExecArray | null
    while ((m = ITEM_CALL.exec(s)) !== null) out.add(m[1])
  }
  for (const e of Object.values(model.entries)) { scan(e.condition); scan(e.effect); for (const f of e.fields) scan(f.value) }
  for (const l of model.links) scan(l.condition)
  for (const c of Object.values(model.computed)) scan(c.expression)
  return [...out].sort()
}

export function PlayPanel() {
  const model = useProjectStore(s => s.model)
  const activeConversation = useGraphStore(s => s.activeConversation)
  const selectedIds = useSelectionStore(s => s.selectedIds)
  const play = usePlayStore()
  const { rt, transcript, showTrace } = play
  const [tab, setTab] = useState<'play' | 'state'>('play')
  const endRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }) }, [transcript.length, play.tick])

  const selectedEntry = useMemo(() => {
    if (!model || selectedIds.size !== 1) return null
    const id = [...selectedIds][0]
    return model.entries[id] ? id : null
  }, [model, selectedIds])

  if (!model) return null
  const stale = play.isStale(model)
  const step = rt?.step
  const convTitle = activeConversation ? (model.conversations[activeConversation]?.title ?? activeConversation) : null

  return (
    <aside className={styles.panel} aria-label="Playtest">
      <header className={styles.head}>
        <span className={styles.title}>Playtest</span>
        <div className={styles.tabs} role="tablist">
          <button role="tab" aria-selected={tab === 'play'} className={tab === 'play' ? styles.tabOn : styles.tab} onClick={() => setTab('play')}>Dialogue</button>
          <button role="tab" aria-selected={tab === 'state'} className={tab === 'state' ? styles.tabOn : styles.tab} onClick={() => setTab('state')}>State</button>
        </div>
        <button className={styles.closeBtn} onClick={() => play.setOpen(false)} aria-label="Close playtest">×</button>
      </header>

      <div className={styles.controls}>
        <button className={styles.primary} disabled={!activeConversation}
          onClick={() => activeConversation && play.start({ conversation: activeConversation })}
          title={convTitle ? `Play "${convTitle}" from its root` : 'Open a conversation first'}>
          ▶ {rt ? 'Restart from root' : 'Play from root'}
        </button>
        <button className={styles.secondary} disabled={!selectedEntry}
          onClick={() => selectedEntry && play.start({ entry: selectedEntry })}
          title="Start at the node selected on the canvas">
          From selected node
        </button>
      </div>

      {stale && (
        <button className={styles.stale} onClick={play.restart}>
          The project changed since this run started — restart to play the current version
        </button>
      )}

      {tab === 'play' ? (
        <>
          <div className={styles.transcript}>
            {!rt && (
              <p className={styles.empty}>
                Play the open conversation to hear it as a player would. Variables start at their defaults; change them under State.
              </p>
            )}
            {transcript.map((item, i) => <Item key={i} item={item} showTrace={showTrace} />)}
            <div ref={endRef} />
          </div>

          <div className={styles.prompt}>
            {step?.type === 'line' && (
              <button className={styles.primary} autoFocus onClick={play.advance}>Continue</button>
            )}
            {step?.type === 'menu' && (
              <ol className={styles.options}>
                {step.options.map((o, i) => (
                  <li key={o.entryKey}>
                    <button className={styles.option} disabled={o.locked} onClick={() => play.choose(i)}
                      title={o.locked ? 'Locked — its condition is false' : undefined}>
                      <span className={styles.optionNum}>{i + 1}</span>
                      <span>{o.text || <em>(empty option)</em>}</span>
                      {o.locked && <span className={styles.lock}>locked</span>}
                    </button>
                  </li>
                ))}
              </ol>
            )}
            {step?.type === 'check' && (
              <div className={styles.check}>
                <div className={styles.checkInfo}>
                  Check <code>{step.check.input}</code> = <b>{String(step.check.inputValue)}</b> against <b>{String(step.check.difficulty)}</b>
                  <span className={styles.muted}> · {step.check.resolution} ({step.check.rollFn})</span>
                </div>
                <div className={styles.checkBtns}>
                  <button className={styles.primary} onClick={play.rollCheck}>Roll</button>
                  <button className={styles.secondary} onClick={() => play.resolveCheck(true)}>Force success</button>
                  <button className={styles.secondary} onClick={() => play.resolveCheck(false)}>Force failure</button>
                </div>
              </div>
            )}
            {step?.type === 'end' && (
              <button className={styles.secondary} onClick={play.restart}>Play again</button>
            )}
          </div>

          <footer className={styles.foot}>
            <label><input type="checkbox" checked={showTrace} onChange={e => play.setShowTrace(e.target.checked)} /> Details</label>
            <label><input type="checkbox" checked={play.follow} onChange={e => play.setFollow(e.target.checked)} /> Follow on canvas</label>
            <label title="Keep variable values when restarting instead of resetting them to defaults">
              <input type="checkbox" checked={play.keepState} onChange={e => play.setKeepState(e.target.checked)} /> Keep state
            </label>
          </footer>
        </>
      ) : (
        <StateTab model={model} />
      )}
    </aside>
  )
}

function Item({ item, showTrace }: { item: TranscriptItem; showTrace: boolean }) {
  switch (item.kind) {
    case 'line':
      return (
        <button className={styles.line} onClick={() => focusEntry(item.entryKey)} title="Show this node on the canvas">
          <span className={styles.speaker}>{item.speaker ?? 'Narration'}</span>
          <span className={styles.text}>{item.text || <em>(no text)</em>}</span>
        </button>
      )
    case 'choice':
      return (
        <button className={styles.choice} onClick={() => item.entryKey && focusEntry(item.entryKey)} title="Show this node on the canvas">
          {item.text}
        </button>
      )
    case 'end':
      return (
        <div className={item.reason === 'ends_conversation' ? styles.end : styles.endBad}>
          {item.reason === 'ends_conversation' ? 'Conversation ended' : item.message}
        </div>
      )
    case 'trace': {
      const ev = item.event
      if (ev.kind !== 'error' && !showTrace) return null
      return (
        <button className={ev.kind === 'error' ? styles.traceErr : styles.trace}
          onClick={() => ev.entryKey && focusEntry(ev.entryKey)}>
          <span className={styles.traceKind}>{ev.kind}</span> {ev.message}
        </button>
      )
    }
  }
}

function StateTab({ model }: { model: ComposedModel }) {
  const play = usePlayStore()
  const rt = play.rt
  const [filter, setFilter] = useState('')
  const [newItem, setNewItem] = useState('')
  const items = useMemo(() => referencedItems(model), [model])

  if (!rt) return <p className={styles.empty}>Start a run to inspect and change variables.</p>

  const f = filter.trim().toLowerCase()
  const vars = Object.values(rt.model.variables)
    .filter(v => !f || v.name.toLowerCase().includes(f))
    .sort((a, b) => a.name.localeCompare(b.name))
  const computed = Object.values(rt.model.computed).filter(c => !f || c.name.toLowerCase().includes(f))
  const inventoryIds = [...new Set([...items, ...Object.keys(rt.inventory)])].sort()

  return (
    <div className={styles.state}>
      <div className={styles.stateBar}>
        <input className={styles.filter} placeholder="Filter variables" value={filter} onChange={e => setFilter(e.target.value)} />
        <button className={styles.secondary} onClick={play.resetState} title="Reset every variable to its default and empty the inventory">Reset</button>
      </div>

      <h4 className={styles.section}>Variables</h4>
      {vars.length === 0 && <p className={styles.muted}>No variables{f ? ' match' : ' in this project'}.</p>}
      {vars.map(v => (
        <VarRow key={v.name} v={v} value={rt.vars[v.name]} onChange={val => play.setVar(v.name, val)} />
      ))}

      {computed.length > 0 && <h4 className={styles.section}>Computed</h4>}
      {computed.map(c => {
        let shown: string
        try { shown = String(rt.getVar(c.name)) } catch (e) { shown = `error: ${(e as Error).message}` }
        return (
          <div key={c.name} className={styles.row} title={c.expression}>
            <span className={styles.varName}>{c.name}</span>
            <span className={styles.computed}>{shown}</span>
          </div>
        )
      })}

      <h4 className={styles.section}>Inventory <span className={styles.muted}>(stand-in for has_item / item_count)</span></h4>
      {inventoryIds.map(id => (
        <div key={id} className={styles.row}>
          <span className={styles.varName}>{id}</span>
          <input className={styles.num} type="number" min={0} value={rt.inventory[id] ?? 0}
            onChange={e => play.setItem(id, Math.max(0, Number(e.target.value) || 0))} aria-label={`${id} count`} />
        </div>
      ))}
      <form className={styles.row} onSubmit={e => { e.preventDefault(); if (newItem.trim()) { play.setItem(newItem.trim(), 1); setNewItem('') } }}>
        <input className={styles.filter} placeholder="Add item id" value={newItem} onChange={e => setNewItem(e.target.value)} />
        <button className={styles.secondary} type="submit" disabled={!newItem.trim()}>Add</button>
      </form>
    </div>
  )
}

function VarRow({ v, value, onChange }: { v: VariableRec; value: Value | undefined; onChange: (val: Value) => void }) {
  const changed = (v.default ?? null) !== null ? value !== v.default : false
  return (
    <div className={styles.row} title={v.hint || `${v.type} · ${v.scope}`}>
      <span className={changed ? styles.varNameChanged : styles.varName}>{v.name}</span>
      {v.type === 'bool' ? (
        <input type="checkbox" checked={value === true} onChange={e => onChange(e.target.checked)} aria-label={v.name} />
      ) : v.type === 'enum' && v.members?.length ? (
        <select className={styles.sel} value={String(value ?? '')} onChange={e => onChange(e.target.value)} aria-label={v.name}>
          {!v.members.includes(String(value ?? '')) && <option value={String(value ?? '')}>{String(value ?? '—')}</option>}
          {v.members.map(m => <option key={m} value={m}>{m}</option>)}
        </select>
      ) : v.type === 'int' || v.type === 'float' ? (
        <input className={styles.num} type="number" step={v.type === 'int' ? 1 : 'any'} value={typeof value === 'number' ? value : 0}
          onChange={e => onChange(Number(e.target.value) || 0)} aria-label={v.name} />
      ) : (
        <input className={styles.str} value={String(value ?? '')} onChange={e => onChange(e.target.value)} aria-label={v.name} />
      )}
    </div>
  )
}
