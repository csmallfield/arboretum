/*
 * components/Inspector/members.tsx — the small read-only building blocks the
 * inspector is made of: a section, a labelled field, an expression, a text,
 * a copyable uid, an action list, tags, a route target, diagnostics, and
 * "used by". Each is one member of a file shape; phase 2 turns them into
 * editors one by one without touching the inspectors that compose them.
 */

import type { Action, Diagnostic, Reference } from '@/bdf4'
import { Expr, Text } from '@/components/Code/Code'
import { ActionLine } from '@/components/Node/Chips'
import { toast } from '@/store/toastStore'
import { useViewStore } from '@/store/viewStore'
import { goTo } from './goTo'
import styles from './Inspector.module.css'

export function Section({ title, children, count }: { title: string; children: React.ReactNode; count?: number }) {
  return (
    <section className={styles.section}>
      <h3 className={styles.sectionHead}>{title}{count !== undefined && <span className={styles.count}>{count}</span>}</h3>
      {children}
    </section>
  )
}

export function Field({ label, children, mono }: { label: string; children: React.ReactNode; mono?: boolean }) {
  return (
    <div className={styles.field}>
      <span className={styles.label}>{label}</span>
      <span className={`${styles.value} ${mono ? styles.mono : ''}`}>{children}</span>
    </div>
  )
}

export function Muted({ children }: { children: React.ReactNode }) {
  return <span className={styles.muted}>{children}</span>
}

export function ExprValue({ src }: { src: string | undefined }) {
  return src === undefined ? <Muted>—</Muted> : <Expr src={src} className={styles.expr} />
}

export function TextValue({ src }: { src: string }) {
  return <div className={styles.text}><Text src={src} /></div>
}

export function Uid({ uid }: { uid: string }) {
  return (
    <button className={styles.uid} title="Copy" onClick={() => { void navigator.clipboard?.writeText(uid); toast.info(`Copied ${uid}`) }}>
      {uid} <span className={styles.copy}>⧉</span>
    </button>
  )
}

export function Actions({ actions }: { actions: Action[] | undefined }) {
  if (!actions?.length) return <Muted>none</Muted>
  return <div className={styles.actions}>{actions.map((a, i) => <ActionLine key={i} a={a} />)}</div>
}

export function Tags({ tags }: { tags: string[] | undefined }) {
  if (!tags?.length) return <Muted>none</Muted>
  return <span className={styles.tags}>{tags.map(t => <span key={t} className={styles.tag}>{t}</span>)}</span>
}

/** A route to a node of this conversation: click to bring it into view and select it. */
export function Target({ uid, address, label }: { uid: string | undefined; address: string; label?: string }) {
  if (uid === undefined) return <Muted>not set</Muted>
  return <button className={styles.link} onClick={() => useViewStore.getState().open(address, uid)}>{label ?? uid}</button>
}

export function Diagnostics({ list }: { list: Diagnostic[] | undefined }) {
  if (!list?.length) return null
  return (
    <div className={styles.diags}>
      {list.map((d, i) => (
        <div key={i} className={styles.diag} data-severity={d.severity}>
          <span className={styles.diagCode}>{d.code}</span>
          <span>{d.message}</span>
          {d.path && <span className={styles.diagPath}>{d.path}</span>}
        </div>
      ))}
    </div>
  )
}

export function UsedBy({ refs, empty = 'Not used anywhere.' }: { refs: Reference[] | undefined; empty?: string }) {
  const list = [...(refs ?? [])].sort((a, b) => (a.file + a.path < b.file + b.path ? -1 : 1))
  return (
    <Section title="Used by" count={list.length}>
      {list.length === 0 ? <Muted>{empty}</Muted> : (
        <div className={styles.usages}>
          {list.map((r, i) => (
            <button key={i} className={styles.usage} onClick={() => goTo(r)} title={`${r.file} ${r.path}`}>
              <span className={styles.usageWhere}>{r.conversation ?? (r.rule ? `rule ${r.rule}` : r.file)}</span>
              <span className={styles.usagePath}>{r.path}</span>
            </button>
          ))}
        </div>
      )}
    </Section>
  )
}

export function Head({ swatch, title, sub, kicker }: { swatch?: string; title: string; sub?: React.ReactNode; kicker: string }) {
  return (
    <div className={styles.head}>
      <span className={styles.headDot} data-swatch={swatch} />
      <div className={styles.headText}>
        <span className={styles.kicker}>{kicker}</span>
        <span className={`${styles.headTitle} text-display-card`}>{title}</span>
        {sub && <span className={styles.headSub}>{sub}</span>}
      </div>
    </div>
  )
}

export function Json({ value }: { value: unknown }) {
  return <span className={styles.mono}>{JSON.stringify(value)}</span>
}
