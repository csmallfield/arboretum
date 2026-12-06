/*
 * components/ConversationHeader/ConversationHeader.tsx — the strip across
 * the top of the canvas: what the open conversation IS (edited in the
 * inspector's conversation editor). Title, address and kind; who it is with (partner type) and how it
 * remembers (memory); its interrupt policy and on_resume entry; its dispatch
 * block; roles, params and entries (an entry focuses its node; past
 * ENTRY_LIMIT the rest fold behind "+N", so a conversation with dozens of
 * entries keeps a one-line strip). ▶ plays it from its start entry.
 */

import { useState } from 'react'
import type { LoadedConversation } from '@/bdf4'
import { Expr } from '@/components/Code/Code'
import { KIND_META } from '@/components/Node/meta'
import { usePlayStore } from '@/store/playStore'
import { useViewStore } from '@/store/viewStore'
import styles from './ConversationHeader.module.css'

const ENTRY_LIMIT = 8

export function ConversationHeader({ conv, problems }: { conv: LoadedConversation; problems: number }) {
  const f = conv.file
  const kind = KIND_META[f.kind ?? 'scene']
  const focus = useViewStore(s => s.focus)
  const playable = (f.kind ?? 'scene') === 'scene' || f.kind === 'bark'
  const [allEntries, setAllEntries] = useState(false)
  const entries = Object.entries(f.entries)
  const shown = allEntries ? entries : entries.slice(0, ENTRY_LIMIT)
  return (
    <div className={styles.strip} onPointerDown={e => e.stopPropagation()}>
      <div className={styles.top}>
        <span className={styles.kind} data-swatch={kind.swatch} title={`kind: ${kind.label}`}>{kind.glyph} {kind.label}</span>
        <span className={`${styles.title} text-display-card`}>{f.title ?? conv.address}</span>
        <span className={styles.address}>{conv.address}</span>
        {problems > 0 && <span className={styles.problems} title="diagnostics in this conversation's files">{problems} problem{problems === 1 ? '' : 's'}</span>}
        <span className={styles.spacer} />
        {playable && (
          <button className={styles.play} title="Play from the start entry"
            onClick={() => { useViewStore.getState().setPanel('playOpen', true); usePlayStore.getState().play({ kind: 'entry', conversation: conv.address, entry: 'start' }) }}>
            ▶ Play
          </button>
        )}
      </div>
      <div className={styles.facts}>
        {f.partner && <Fact k="partner">{f.partner}</Fact>}
        {f.memory === 'per_partner' && <Fact k="memory">per partner</Fact>}
        {f.interrupt && f.interrupt !== 'abandon' && <Fact k="interrupt">{f.interrupt}{f.on_resume ? ` · on resume ▷ ${f.on_resume}` : ''}</Fact>}
        {f.dispatch && (
          <Fact k="dispatch">
            {f.dispatch.entity ?? 'any entity'} · {f.dispatch.tags.join(', ')}
            {f.dispatch.when && <> · when <Expr src={f.dispatch.when} /></>}
            {f.dispatch.priority !== undefined && <> · priority {f.dispatch.priority}</>}
          </Fact>
        )}
        {Object.entries(f.roles ?? {}).map(([r, t]) => <Fact key={`r${r}`} k="role">{r}: {t}</Fact>)}
        {Object.entries(f.params ?? {}).map(([p, d]) => <Fact key={`p${p}`} k="param">{p}: {d.type}{d.default !== undefined ? ` = ${JSON.stringify(d.default)}` : ''}</Fact>)}
        <span className={styles.entries}>
          {shown.map(([name, uid]) => (
            <button key={name} className={styles.entry} onClick={() => focus(uid)} title={`Go to entry “${name}” (${uid})`}>{name === 'start' ? '▶' : '▷'} {name}</button>
          ))}
          {entries.length > ENTRY_LIMIT && (
            <button className={styles.entry} onClick={() => setAllEntries(a => !a)} aria-expanded={allEntries} data-testid="entries-more">
              {allEntries ? 'fewer' : `+${entries.length - ENTRY_LIMIT} more`}
            </button>
          )}
        </span>
      </div>
    </div>
  )
}

function Fact({ k, children }: { k: string; children: React.ReactNode }) {
  return <span className={styles.fact}><span className={styles.factKey}>{k}</span>{children}</span>
}
