/*
 * components/PlayPanel/Prompt.tsx — what the run is waiting for, and the
 * keys for it: a line (Continue — Enter or Space), options (click or press
 * 1–9; locked ones shown, not choosable), a blocking command (Done), a check
 * (accept the proposed outcome, or force any of the model's outcomes), the
 * end (Restart) or a suspended dialogue (Resume).
 */

import { useEffect } from 'react'
import type { Step } from '@/bdf4'
import type { PlayController } from '@/editor/play/PlayController'
import { usePlayStore } from '@/store/playStore'
import styles from './PlayPanel.module.css'

const typing = (t: EventTarget | null) => t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement

export function Prompt({ c, step }: { c: PlayController; step: Step }) {
  const input = usePlayStore(s => s.input)
  const restart = usePlayStore(s => s.restart)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (typing(e.target) || e.ctrlKey || e.metaKey || e.altKey) return
      const s = c.step
      if (s.kind === 'options' && /^[1-9]$/.test(e.key)) {
        const i = Number(e.key) - 1
        if (s.options[i] && !s.options[i].locked) { e.preventDefault(); input({ k: 'choose', index: i }) }
        return
      }
      if (e.key !== 'Enter' && e.key !== ' ') return
      if ((e.target as HTMLElement).tagName === 'BUTTON' && e.key === ' ') return
      if (s.kind === 'line') { e.preventDefault(); input({ k: 'advance' }) }
      else if (s.kind === 'command') { e.preventDefault(); input({ k: 'command' }) }
      else if (s.kind === 'check') { e.preventDefault(); input({ k: 'check' }) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [c, input])

  switch (step.kind) {
    case 'line':
      return <div className={styles.prompt}><button className={styles.primary} onClick={() => input({ k: 'advance' })}>Continue <kbd className={styles.kbd}>Enter</kbd></button></div>
    case 'options':
      return (
        <div className={styles.prompt}>
          <ol className={styles.options}>
            {step.options.map((o, i) => (
              <li key={o.uid}>
                <button className={styles.option} disabled={o.locked} onClick={() => input({ k: 'choose', index: i })} title={o.uid}>
                  <span className={styles.optionNum}>{i + 1}</span>
                  <span className={styles.optionText}>{o.text}</span>
                  {o.locked && <span className={styles.lock}>locked</span>}
                </button>
              </li>
            ))}
          </ol>
        </div>
      )
    case 'command':
      return (
        <div className={styles.prompt}>
          <div className={styles.waiting}>Waiting for <code>{step.command.cmd}</code>{step.command.deferred ? ' (deferred, at the end)' : ''} — the game would play it now.</div>
          <button className={styles.primary} onClick={() => input({ k: 'command' })}>Done <kbd className={styles.kbd}>Enter</kbd></button>
        </div>
      )
    case 'check':
      return (
        <div className={styles.prompt}>
          <div className={styles.waiting}>
            Check <code>{step.model}</code>: input {step.input} vs difficulty {step.difficulty}
            {step.roll !== undefined && <> · rolled <strong>{step.roll}</strong> ({step.dice?.join(' + ')})</>}
            {step.remembered && <> · remembered from before</>}
            {' '}→ <strong>{step.outcome}</strong>
          </div>
          <div className={styles.checkBtns}>
            <button className={styles.primary} onClick={() => input({ k: 'check' })}>Accept {step.outcome} <kbd className={styles.kbd}>Enter</kbd></button>
            {step.outcomes.filter(o => o !== step.outcome).map(o => <button key={o} className={styles.secondary} onClick={() => input({ k: 'check', outcome: o })}>Force {o}</button>)}
          </div>
        </div>
      )
    case 'suspended':
      return <div className={styles.prompt}><button className={styles.primary} onClick={() => input({ k: 'resume' })}>Resume</button></div>
    case 'end':
      return c.point ? <div className={styles.prompt}><button className={styles.secondary} onClick={restart}>↻ Restart</button></div> : null
  }
}
