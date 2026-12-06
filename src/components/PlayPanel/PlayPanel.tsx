/*
 * components/PlayPanel/PlayPanel.tsx — Playtest, docked at the right.
 *
 * Instant testing with no game: the library's runtime on an in-memory build
 * of the current, unsaved project (store/playStore.ts, editor/play/
 * PlayController.ts). Start points: the open conversation's entries, the
 * selected node, a scenario of its layout file, or "Talk to…" an entity
 * with a dispatch tag. Controls: restart, step back (replay to the previous
 * decision, same seed), interrupt / resume / stop as the running dialogue's
 * policy allows, seed. A run that no longer matches the project says so and
 * restarts on one click; a project with errors says which and links them.
 */

import { useEffect, useState } from 'react'
import { targetLocales } from '@/bdf4'
import { currentBuildErrors } from '@/editor/play/buildErrors'
import { startDefaults } from '@/editor/play/defaults'
import { useConversation, useProject } from '@/hooks/useProject'
import { navigateTo } from '@/components/ProblemsPanel/navigate'
import { usePlayStore } from '@/store/playStore'
import { useProjectStore } from '@/store/projectStore'
import { useViewStore } from '@/store/viewStore'
import { Prompt } from './Prompt'
import { StateTab } from './StateTab'
import { ToolsTab } from './ToolsTab'
import { Transcript } from './Transcript'
import styles from './PlayPanel.module.css'

export function PlayPanel() {
  const project = useProject()
  const locales = project ? [project.config?.source_locale ?? 'en', ...targetLocales(project)] : []
  const address = useViewStore(s => s.address)
  const conv = useConversation(address)
  const selected = useViewStore(s => s.selected)
  const revision = useProjectStore(s => s.revision)
  const st = usePlayStore()
  const c = st.controller
  const [start, setStart] = useState('entry:start')
  const [talkEntity, setTalkEntity] = useState('')
  const [talkTag, setTalkTag] = useState('talk')

  const f = conv?.file
  const partnerType = f?.partner?.startsWith('ref:') ? f.partner.slice(4) : null
  const entities = project ? [...project.entities.entries].map(([id, e]) => ({ id, type: e.decl.type, name: typeof e.decl.fields?.name === 'string' ? e.decl.fields.name : id })) : []
  const registered = c ? [...c.rt.entities.registered.keys()].map(id => ({ id, type: c.rt.entities.entries.get(id)!.decl.type, name: String(c.rt.entities.entries.get(id)!.decl.fields?.name ?? id) })) : []
  const allEntities = [...entities, ...registered.filter(r => !entities.some(e => e.id === r.id))]
  const dispatchTags = project?.schema.tags.get('dispatch')?.decl ?? []
  const selectedNode = [...selected].find(id => f?.nodes.some(n => n.uid === id))

  // a sensible partner and roles for the open conversation (editor/play/defaults.ts)
  useEffect(() => {
    if (!project || !address) return
    st.setOptions(startDefaults(project, address))
    setStart('entry:start')
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the open conversation changes
  }, [address])

  const doc = useProjectStore(s => s.doc)
  const buildErrors = currentBuildErrors({ errors: st.buildErrors, revision: st.buildRevision }, doc && { revision, diagnostics: doc.diagnostics })
  const stale = c !== null && c.revision !== revision
  const step = c?.step
  const policy = c?.policy ?? null
  const kind = f?.kind ?? 'scene'

  const go = () => {
    if (!address) return
    const [k, v] = [start.slice(0, start.indexOf(':')), start.slice(start.indexOf(':') + 1)]
    if (k === 'scenario') st.play({ kind: 'scenario', conversation: address, scenario: v })
    else st.play({ kind: 'entry', conversation: address, entry: v })
  }

  return (
    <aside className={styles.panel} aria-label="Playtest">
      <header className={styles.head}>
        <span className={`${styles.title} text-display-card`}>Playtest</span>
        <div className={styles.tabs} role="tablist">
          {(['dialogue', 'state', 'tools'] as const).map(t => (
            <button key={t} role="tab" aria-selected={st.tab === t} className={st.tab === t ? styles.tabOn : styles.tab} onClick={() => st.setTab(t)}>{t[0].toUpperCase() + t.slice(1)}</button>
          ))}
        </div>
        {locales.length > 1 && (
          <select className={styles.selSmall} value={st.options.locale ?? locales[0]} aria-label="Locale" data-testid="play-locale" title="The locale lines are shown in (untranslated lines fall back to the source)"
            onChange={e => { st.setOptions({ locale: e.target.value === locales[0] ? undefined : e.target.value }); const c = usePlayStore.getState().controller; if (c?.point) usePlayStore.getState().play(c.point, { ...c.options, locale: e.target.value === locales[0] ? undefined : e.target.value }) }}>
            {locales.map(l => <option key={l}>{l}</option>)}
          </select>
        )}
        <button className={styles.closeBtn} onClick={() => useViewStore.getState().setPanel('playOpen', false)} aria-label="Close Playtest">×</button>
      </header>

      <div className={styles.startBar}>
        <div className={styles.row}>
          <select className={styles.startSel} value={start} onChange={e => setStart(e.target.value)} aria-label="Start point" disabled={!f}>
            {f && <optgroup label={`${address} entries`}>{Object.keys(f.entries).map(e => <option key={e} value={`entry:${e}`}>▶ entry {e}</option>)}</optgroup>}
            {conv?.layout?.scenarios?.length ? <optgroup label="Scenarios">{conv.layout.scenarios.map(s => <option key={s.uid} value={`scenario:${s.uid}`}>◇ {s.title ?? s.uid}</option>)}</optgroup> : null}
          </select>
          <button className={styles.primary} onClick={go} disabled={!f || kind === 'topic' || kind === 'logic'} title={kind === 'topic' || kind === 'logic' ? `A ${kind} cannot be started at top level; play from a node, or call it` : 'Play from this start point'}>▶ Play</button>
          <button className={styles.secondary} disabled={!selectedNode} onClick={() => selectedNode && st.play({ kind: 'node', conversation: address!, node: selectedNode })} title="Play from the selected node">From node</button>
        </div>
        {(partnerType || Object.keys(f?.roles ?? {}).length > 0) && (
          <div className={styles.row}>
            {partnerType && (
              <label className={styles.inline}>partner
                <select className={styles.sel} value={st.options.partner ?? ''} onChange={e => st.setOptions({ partner: e.target.value || undefined })} aria-label="Partner">
                  <option value="">—</option>
                  {allEntities.filter(e => e.type === partnerType).map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
                </select>
              </label>
            )}
            {Object.entries(f?.roles ?? {}).map(([r, t]) => (
              <label key={r} className={styles.inline}>{r}
                <select className={styles.sel} value={st.options.roles?.[r] ?? ''} onChange={e => st.setOptions({ roles: { ...st.options.roles, [r]: e.target.value } })} aria-label={`Role ${r}`}>
                  <option value="">—</option>
                  {allEntities.filter(e => e.type === t.slice(4)).map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
                </select>
              </label>
            ))}
          </div>
        )}
        <div className={styles.row}>
          <span className={styles.inlineLabel}>Talk to</span>
          <select className={styles.sel} value={talkEntity} onChange={e => setTalkEntity(e.target.value)} aria-label="Talk to entity">
            <option value="">entity…</option>
            {allEntities.filter(e => project?.schema.types.get(e.type)?.decl.speaks).map(e => <option key={e.id} value={e.id}>{e.name}{e.id.includes(':') ? ` (${e.id})` : ''}</option>)}
          </select>
          <select className={styles.selSmall} value={talkTag} onChange={e => setTalkTag(e.target.value)} aria-label="Dispatch tag">{dispatchTags.map(t => <option key={t}>{t}</option>)}</select>
          <button className={styles.secondary} disabled={!talkEntity} onClick={() => st.play({ kind: 'talk', entity: talkEntity, tag: talkTag })}>Talk</button>
        </div>
      </div>

      {buildErrors.length > 0 && (
        <div className={styles.blocked}>
          <strong>The project has {buildErrors.length} error{buildErrors.length === 1 ? '' : 's'}, so it cannot be built to play.</strong>
          {buildErrors.slice(0, 8).map((d, i) => (
            <button key={i} className={styles.blockedItem} onClick={() => project && navigateTo(d, project)}>{d.code} — {d.message} <span className={styles.muted}>{d.file}</span></button>
          ))}
        </div>
      )}

      {c && (
        <div className={styles.controls}>
          <button className={styles.secondary} onClick={st.restart} title="Restart the run (same start point and seed)">↻ Restart</button>
          <button className={styles.secondary} onClick={st.stepBack} title="Back to the previous decision (replays with the same seed)">⟲ Step back</button>
          {c.rt.running && policy !== null && (
            <button className={styles.secondary} disabled={policy === 'never'} onClick={() => st.input({ k: 'interrupt' })}
              title={policy === 'never' ? 'This conversation cannot be interrupted (interrupt: never)' : policy === 'suspend' ? 'Interrupt: the dialogue is suspended and can resume' : 'Interrupt: the dialogue is abandoned'}>
              ⏸ Interrupt ({policy})
            </button>
          )}
          {c.parked && !c.rt.running && <button className={styles.secondary} onClick={() => st.input({ k: 'resume' })}>▶ Resume</button>}
          {c.rt.running && <button className={styles.secondary} onClick={() => st.input({ k: 'stop' })} title="Stop: the dialogue is abandoned (deferred commands run)">■ Stop</button>}
          <label className={styles.inline} title="Seed of the random generator for the next run">seed
            <input className={styles.seed} type="number" value={st.options.seed} onChange={e => st.setOptions({ seed: Number(e.target.value) || 1 })} aria-label="Seed" />
          </label>
        </div>
      )}
      {stale && (
        <div className={styles.staleRow}>
          <span>The project changed since this run started.</span>
          <button className={styles.stale} onClick={st.replaySame} data-testid="replay-same" title="Run again on the current version with the same start, seed and inputs">↻ Replay to the same point</button>
          <button className={styles.secondary} onClick={st.restart}>Restart</button>
        </div>
      )}

      {st.tab === 'dialogue' && (
        <>
          <Transcript items={c?.items ?? []} version={st.version} />
          {c && step && <Prompt c={c} step={step} />}
        </>
      )}
      {st.tab === 'state' && (c ? <StateTab c={c} /> : <p className={styles.empty}>Start a run to see and edit its state.</p>)}
      {st.tab === 'tools' && (c ? <ToolsTab c={c} /> : <p className={styles.empty}>Start a run (any start point) to use the tools on its runtime.</p>)}

      <footer className={styles.foot}>
        <label><input type="checkbox" checked={st.autoCommands} onChange={e => st.setFlag('autoCommands', e.target.checked)} /> Finish commands automatically</label>
        <label><input type="checkbox" checked={st.keepState} onChange={e => st.setFlag('keepState', e.target.checked)} /> Keep state between runs</label>
        <label><input type="checkbox" checked={st.follow} onChange={e => st.setFlag('follow', e.target.checked)} /> Follow on canvas</label>
      </footer>
    </aside>
  )
}
