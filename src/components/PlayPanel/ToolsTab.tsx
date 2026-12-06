/*
 * components/PlayPanel/ToolsTab.tsx — what a game does beside dialogue,
 * without a game: evaluate a rule with typed arguments, run a logic graph
 * (its path is listed and highlighted on the canvas), play a bark for an
 * entity and tag, save and restore the runtime mid-conversation (the blob
 * shown as JSON, editable), and save the current state as a scenario in
 * the conversation's layout file (one undo step).
 */

import { useState } from 'react'
import type { JsonScalar } from '@/bdf4'
import type { PlayController } from '@/editor/play/PlayController'
import { useProject } from '@/hooks/useProject'
import { saveScenario } from '@/store/canvasActions'
import { usePlayStore } from '@/store/playStore'
import { toast } from '@/store/toastStore'
import { useViewStore } from '@/store/viewStore'
import { ValueInput } from './ValueInput'
import styles from './PlayPanel.module.css'

export function ToolsTab({ c }: { c: PlayController }) {
  const input = usePlayStore(s => s.input)
  const schema = c.program.schema
  const rules = [...schema.rules.keys()].sort()
  const [rule, setRule] = useState(rules[0] ?? '')
  const [picked, setArgs] = useState<Record<string, JsonScalar>>({})
  const firstOf = (type: string) => type.startsWith('ref:') ? [...c.rt.entities.entries].find(([, e]) => e.decl.type === type.slice(4))?.[0] : undefined
  const args: Record<string, JsonScalar> = {}
  for (const p of schema.rules.get(rule)?.decl.params ?? []) { const v = picked[p.name] ?? firstOf(p.type); if (v !== undefined) args[p.name] = v }
  const logics = Object.keys(c.program.index.conversations).filter(a => c.program.conversation(c.program.index.conversations[a])?.chunk.kind === 'logic').sort()
  const [logic, setLogic] = useState(logics[0] ?? '')
  const logicChunk = logic ? c.program.conversation(c.program.index.conversations[logic])?.chunk : undefined
  const characters = [...c.rt.entities.entries].map(([id, e]) => [id, e.decl.type] as const).sort()
  const [runPartner, setRunPartner] = useState('')
  const tags = useProject()?.schema.tags.get('dispatch')?.decl ?? []
  const [barkEntity, setBarkEntity] = useState('')
  const [barkTag, setBarkTag] = useState(tags.includes('bark') ? 'bark' : tags[0] ?? '')
  const blob = usePlayStore(s => s.savedBlob)
  const setBlob = usePlayStore(s => s.setSavedBlob)
  const [title, setTitle] = useState('Saved from Playtest')
  const { evaluate: evaluated, run: ran, bark: barked } = c.tools
  const ruleDecl = schema.rules.get(rule)?.decl

  const highlight = (path: { conversation: string; node: string }[]) => {
    if (!path.length) return
    const view = useViewStore.getState()
    view.open(path[0].conversation)
    view.select(path.filter(p => p.conversation === path[0].conversation).map(p => p.node))
  }

  return (
    <div className={styles.state} data-no-wheel="">
      <h4 className={styles.section}>Evaluate a rule</h4>
      <div className={styles.row}>
        <select className={styles.sel} value={rule} onChange={e => { setRule(e.target.value); setArgs({}) }} aria-label="Rule">{rules.map(r => <option key={r}>{r}</option>)}</select>
        <button className={styles.secondary} disabled={!rule} onClick={() => input({ k: 'evaluate', rule, args })}>Evaluate</button>
      </div>
      {(ruleDecl?.params ?? []).map(p => (
        <div key={p.name} className={styles.row}><span className={styles.varName}>{p.name}: {p.type}</span><ValueInput type={p.type} value={args[p.name] ?? null} controller={c} label={p.name} onCommit={v => setArgs(a => ({ ...a, [p.name]: v }))} /></div>
      ))}
      {evaluated && <div className={evaluated.ok ? styles.result : styles.error}>= {evaluated.text}</div>}

      <h4 className={styles.section}>Run a logic graph</h4>
      <div className={styles.row}>
        <select className={styles.sel} value={logic} onChange={e => setLogic(e.target.value)} aria-label="Logic graph">{logics.map(l => <option key={l}>{l}</option>)}</select>
        {logicChunk?.partner && (
          <select className={styles.sel} value={runPartner} onChange={e => setRunPartner(e.target.value)} aria-label="Partner">
            <option value="">partner…</option>
            {characters.filter(([, t]) => t === logicChunk.partner).map(([id]) => <option key={id}>{id}</option>)}
          </select>
        )}
        <button className={styles.secondary} disabled={!logic} onClick={() => input({ k: 'run', conversation: logic, ...(runPartner ? { partner: runPartner } : {}) })}>Run</button>
      </div>
      {ran && (
        <div className={styles.toolOut}>
          <div className={styles.result}>result: {ran.result ?? '(none)'}</div>
          {ran.path.length > 0 && <button className={styles.mini} onClick={() => highlight(ran.path)}>show path on canvas ({ran.path.length} nodes)</button>}
          <div className={styles.path}>{ran.path.map((p, i) => <button key={i} className={styles.memKey} onClick={() => useViewStore.getState().open(p.conversation, p.node)}>{p.node}</button>)}</div>
          {ran.commands.map((cmd, i) => <div key={i} className={styles.cmdArgs}>⚙ {cmd}</div>)}
          {ran.errors.map((e, i) => <div key={i} className={styles.error}>{e}</div>)}
        </div>
      )}

      <h4 className={styles.section}>Bark</h4>
      <div className={styles.row}>
        <select className={styles.sel} value={barkEntity} onChange={e => setBarkEntity(e.target.value)} aria-label="Entity">
          <option value="">entity…</option>
          {characters.map(([id]) => <option key={id}>{id}</option>)}
        </select>
        <select className={styles.sel} value={barkTag} onChange={e => setBarkTag(e.target.value)} aria-label="Tag">{tags.map(t => <option key={t}>{t}</option>)}</select>
        <button className={styles.secondary} disabled={!barkEntity} onClick={() => input({ k: 'bark', entity: barkEntity, tag: barkTag })}>Bark</button>
      </div>
      {barked && (
        <div className={styles.toolOut}>
          {barked.conversation ? <div className={styles.muted}>{barked.conversation}</div> : <div className={styles.muted}>no bark for this entity and tag</div>}
          {barked.lines.map((l, i) => <button key={i} className={styles.line} onClick={() => useViewStore.getState().open(l.at.conversation, l.at.node)}><span className={styles.speaker}>{l.speaker}</span><span className={styles.text}>{l.text}</span></button>)}
        </div>
      )}

      <h4 className={styles.section}>Save and restore</h4>
      <div className={styles.row}>
        <button className={styles.secondary} onClick={() => { const b = c.save(); if (b) setBlob(JSON.stringify(b, null, 2)); else toast.warning('The runtime is not resting; save between steps') }}>Save state</button>
        <button className={styles.secondary} disabled={!blob} onClick={() => { try { input({ k: 'restore', blob: JSON.parse(blob) }) } catch { toast.error('The save is not valid JSON') } }}>Restore</button>
      </div>
      {blob && <textarea className={styles.blob} value={blob} onChange={e => setBlob(e.target.value)} spellCheck={false} aria-label="Save blob (JSON)" />}

      <h4 className={styles.section}>Save state as scenario</h4>
      <div className={styles.row}>
        <input className={styles.str} value={title} onChange={e => setTitle(e.target.value)} aria-label="Scenario title" />
        <button className={styles.secondary} disabled={!c.point} onClick={() => {
          const conv = c.asScenario('s_placeholder', title)
          if (!conv) { toast.warning('Start a run first'); return }
          const uid = saveScenario(conv.conversation, u => ({ ...conv.scenario, uid: u }))
          if (uid) {
            toast.success(`Scenario saved in ${conv.conversation}'s layout file`)
            if (conv.dropped.length) toast.warning(`Left out (a scenario cannot name entities registered at run time): ${conv.dropped.join(', ')}`)
            const view = useViewStore.getState()
            view.open(conv.conversation)
            view.select([uid], { kind: 'scenario', address: conv.conversation, uid })
            view.focus(uid)
          }
        }}>Save as scenario</button>
      </div>
    </div>
  )
}
