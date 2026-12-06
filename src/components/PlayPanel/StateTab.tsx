/*
 * components/PlayPanel/StateTab.tsx — the run's state, live and editable:
 * dialogue-owned variables (global and per entity; changed since the run
 * started highlighted), the mock host's game-owned variables and function
 * results, entities registered at run time (register any type, persistent
 * or ephemeral; unregister), and memory (seen counts, remembered checks;
 * reset). Every edit is an input of the run, so step back and restart
 * replay it (editor/play/PlayController.ts).
 */

import { useState } from 'react'
import type { JsonScalar } from '@/bdf4'
import type { PlayController } from '@/editor/play/PlayController'
import { usePlayStore } from '@/store/playStore'
import { ValueInput } from './ValueInput'
import styles from './PlayPanel.module.css'

export function StateTab({ c }: { c: PlayController }) {
  const input = usePlayStore(s => s.input)
  const [filter, setFilter] = useState('')
  const f = filter.trim().toLowerCase()
  const match = (k: string) => !f || k.toLowerCase().includes(f)
  const vars = c.variables().filter(v => match(v.key))
  const game = c.gameVariables().filter(v => match(v.key))
  const mem = c.memory()
  return (
    <div className={styles.state} data-no-wheel="">
      <input className={styles.filter} placeholder="Filter variables…" value={filter} onChange={e => setFilter(e.target.value)} aria-label="Filter variables" spellCheck={false} />
      <h4 className={styles.section}>Dialogue-owned variables <span className={styles.muted}>({vars.filter(v => v.changed).length} changed)</span></h4>
      {vars.map(v => (
        <div key={v.key} className={styles.row}>
          <span className={v.changed ? styles.varNameChanged : styles.varName} title={`${v.key}: ${v.type}${v.scope === 'run' ? ' (run scope)' : ''}`}>{v.key}{v.scope === 'run' && <span className={styles.scope}>run</span>}</span>
          <ValueInput type={v.type} value={v.value} controller={c} label={v.key} onCommit={value => input({ k: 'setVar', key: v.key, value })} />
        </div>
      ))}
      <h4 className={styles.section}>Game-owned variables (mock host)</h4>
      {game.map(v => (
        <div key={v.key} className={styles.row}>
          <span className={styles.varName} title={`${v.key}: ${v.type} · ${v.access}`}>{v.key}{v.access === 'read_write' && <span className={styles.scope}>rw</span>}</span>
          <ValueInput type={v.type} value={v.value} controller={c} label={v.key} onCommit={value => input({ k: 'setGame', key: v.key, value })} />
        </div>
      ))}
      <Functions c={c} />
      <Entities c={c} />
      <h4 className={styles.section}>Memory <button className={styles.mini} onClick={() => input({ k: 'resetMemory' })}>reset</button></h4>
      {mem.seen.length === 0 && <div className={styles.muted}>nothing seen yet</div>}
      <div className={styles.memory}>
        {mem.seen.map(([k, n]) => <span key={k} className={styles.memKey} title={k}>{k} <strong>×{n}</strong></span>)}
      </div>
      {mem.checks.length > 0 && <>
        <div className={styles.subhead}>remembered checks</div>
        {mem.checks.map(([k, o]) => <div key={k} className={styles.row}><span className={styles.varName}>{k}</span><span className={styles.computed}>{o}</span></div>)}
      </>}
    </div>
  )
}

function Functions({ c }: { c: PlayController }) {
  const input = usePlayStore(s => s.input)
  const [call, setCall] = useState('')
  const [value, setValue] = useState('')
  const fns = c.functions()
  const add = () => {
    const name = call.slice(0, call.indexOf('('))
    const ret = fns.find(f => f.name === name)?.returns
    let v: JsonScalar = value
    if (ret === 'bool') v = value === 'true'
    else if (ret === 'int' || ret === 'float') v = Number(value)
    input({ k: 'mockFn', call: call.trim(), value: v })
    setCall(''); setValue('')
  }
  return (
    <>
      <h4 className={styles.section}>Function results (mock host)</h4>
      {fns.map(f => (
        <div key={f.name} className={styles.fn}>
          <div className={styles.fnHead}>{f.name}({f.args.join(', ')}) → {f.returns}</div>
          {f.mocked.map(([k, v]) => (
            <div key={k} className={styles.row}>
              <span className={styles.varName} title={k}>{k}</span>
              <ValueInput type={f.returns} value={v} controller={c} label={k} onCommit={nv => input({ k: 'mockFn', call: k, value: nv })} />
            </div>
          ))}
          {f.called.filter(k => !f.mocked.some(([m]) => m === k)).map(k => (
            <button key={k} className={styles.called} onClick={() => setCall(k)} title="Mock this call">{k} <span className={styles.muted}>(declared mock)</span></button>
          ))}
        </div>
      ))}
      <div className={styles.addRow}>
        <input className={styles.str} placeholder="has_item(ledger)" value={call} onChange={e => setCall(e.target.value)} aria-label="Call to mock" spellCheck={false} />
        <input className={styles.num} placeholder="value" value={value} onChange={e => setValue(e.target.value)} aria-label="Result" />
        <button className={styles.mini} disabled={!call.includes('(')} onClick={add}>mock</button>
      </div>
    </>
  )
}

function Entities({ c }: { c: PlayController }) {
  const input = usePlayStore(s => s.input)
  const types = [...c.program.schema.types.keys()].sort()
  const [type, setType] = useState(types.includes('Character') ? 'Character' : types[0] ?? '')
  const [id, setId] = useState('gen:visitor_1')
  const [ephemeral, setEphemeral] = useState(true)
  const decl = c.program.schema.types.get(type)?.decl
  const [fields, setFields] = useState<Record<string, JsonScalar>>({})
  const [vars, setVars] = useState<Record<string, JsonScalar>>({})
  const registered = [...c.rt.entities.registered]
  const register = () => {
    input({ k: 'register', spec: { id, type, fields, variables: vars, ephemeral } })
    setId(id.replace(/(\d+)$/, d => String(Number(d) + 1)))
  }
  return (
    <>
      <h4 className={styles.section}>Registered entities</h4>
      {registered.length === 0 && <div className={styles.muted}>none — register one to talk to it</div>}
      {registered.map(([rid, r]) => (
        <div key={rid} className={styles.row}>
          <span className={styles.varName}>{rid} <span className={styles.muted}>{c.rt.entities.entries.get(rid)?.decl.type}{r.ephemeral ? ' · ephemeral' : ''}</span></span>
          <button className={styles.mini} onClick={() => input({ k: 'unregister', id: rid })}>remove</button>
        </div>
      ))}
      <div className={styles.registerForm}>
        <div className={styles.row}>
          <input className={styles.str} value={id} onChange={e => setId(e.target.value)} aria-label="Runtime id (with a colon)" spellCheck={false} />
          <select className={styles.sel} value={type} onChange={e => { setType(e.target.value); setFields({}); setVars({}) }} aria-label="Entity type">
            {types.map(t => <option key={t} value={t}>{t}</option>)}
          </select>
        </div>
        {Object.entries(decl?.fields ?? {}).map(([f, t]) => (
          <div key={f} className={styles.row}>
            <span className={styles.varName}>{f}</span>
            <ValueInput type={t} value={fields[f] ?? null} controller={c} label={`field ${f}`} onCommit={v => setFields(x => ({ ...x, [f]: v }))} />
          </div>
        ))}
        {Object.entries(decl?.variables ?? {}).filter(([, d]) => d.owner !== 'game').map(([v, d]) => (
          <div key={v} className={styles.row}>
            <span className={styles.varName} title="starting value (optional)">{v} <span className={styles.muted}>start</span></span>
            <ValueInput type={d.type} value={vars[v] ?? d.default ?? null} controller={c} label={`variable ${v}`} onCommit={x => setVars(s => ({ ...s, [v]: x }))} />
          </div>
        ))}
        <div className={styles.row}>
          <label className={styles.checkLabel}><input type="checkbox" checked={ephemeral} onChange={e => setEphemeral(e.target.checked)} /> ephemeral (not saved)</label>
          <button className={styles.secondary} onClick={register}>Register</button>
        </div>
      </div>
    </>
  )
}
