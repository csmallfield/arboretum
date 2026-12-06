/*
 * components/ProjectTree/ConversationDialog.tsx — create, move/rename or
 * duplicate a conversation: its address (folders joined by /), and for a new
 * one its kind and title. A new conversation is created with a `start`
 * entry and a first node, plus its layout file; a move rewrites every Call,
 * Jump and include naming it (the library's refactoring). One undo step.
 */

import { useState } from 'react'
import { createPortal } from 'react-dom'
import { isAddress, type ConversationKind } from '@/bdf4'
import { Choice } from '@/components/Fields/Fields'
import { useDoc } from '@/hooks/useProject'
import { edits } from '@/store/editActions'
import { toast } from '@/store/toastStore'
import { useViewStore } from '@/store/viewStore'
import styles from './ProjectTree.module.css'

export type DialogMode = { kind: 'new'; folder: string } | { kind: 'move'; address: string } | { kind: 'duplicate'; address: string }

export function ConversationDialog({ mode, onClose }: { mode: DialogMode; onClose: () => void }) {
  const doc = useDoc()
  const initial = mode.kind === 'new' ? (mode.folder ? `${mode.folder}/` : '') : mode.kind === 'move' ? mode.address : `${mode.address}_copy`
  const [address, setAddress] = useState(initial)
  const [kind, setKind] = useState<ConversationKind>('scene')
  const [title, setTitle] = useState('')
  if (!doc) return null
  const taken = doc.project.index.conversationByAddress.has(address)
  const problem = !address ? 'an address is needed' : !isAddress(address) ? 'letters, digits, _ and -, folders joined by /' : taken && !(mode.kind === 'move' && address === mode.address) ? 'that conversation exists' : null
  const go = () => {
    if (problem) return
    const r = mode.kind === 'new' ? edits.createConversation(doc, address, kind, title || undefined)
      : mode.kind === 'move' ? (address === mode.address ? { ok: true } : edits.moveConversation(doc, mode.address, address))
        : edits.copyConversation(doc, mode.address, address)
    if (!r.ok) { toast.warning(r.message ?? 'Refused'); return }
    if (r.report?.length) toast.info(r.report.join('; '))
    useViewStore.getState().open(address)
    onClose()
  }
  const label = mode.kind === 'new' ? 'New conversation' : mode.kind === 'move' ? 'Move or rename' : 'Duplicate'
  return createPortal(
    <div className={styles.modalOverlay} onPointerDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className={styles.modal} role="dialog" aria-label={label} data-testid="conversation-dialog">
        <h2 className={styles.modalTitle}>{label}</h2>
        <label className={styles.modalField}>
          <span>address <em>(dialogue/…/name)</em></span>
          <input autoFocus value={address} onChange={e => setAddress(e.target.value)} spellCheck={false} data-testid="dialog-address" aria-invalid={!!problem}
            onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') go(); if (e.key === 'Escape') onClose() }} />
          {problem && address !== initial && <span className={styles.modalProblem}>{problem}</span>}
        </label>
        {mode.kind === 'new' && (
          <>
            <label className={styles.modalField}><span>kind</span><Choice value={kind} options={['scene', 'topic', 'bark', 'logic'] as const} onChange={v => setKind(v ?? 'scene')} testId="dialog-kind" commit="now" /></label>
            <label className={styles.modalField}><span>title</span><input value={title} onChange={e => setTitle(e.target.value)} data-testid="dialog-title" onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') go() }} /></label>
          </>
        )}
        {mode.kind === 'move' && <p className={styles.modalNote}>Every Call, Jump and include naming it is rewritten; its layout moves with it.</p>}
        <div className={styles.modalButtons}>
          <button className={styles.modalCancel} onClick={onClose}>Cancel</button>
          <button className={styles.modalGo} disabled={!!problem} onClick={go} data-testid="dialog-go">{mode.kind === 'new' ? 'Create' : mode.kind === 'move' ? 'Move' : 'Duplicate'}</button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
