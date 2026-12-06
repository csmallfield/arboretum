/*
 * components/Inspector/ActionsEditor.tsx — a `do` list as an editor: add a
 * `set` (variable picker restricted to writable targets, operator restricted
 * by the target's type, value typed to the target) or a `cmd` (command
 * picker; one typed field per declared argument in declaration order,
 * required ones marked; `wait` and `at: end` only where they mean
 * something, with the blocking default shown); reorder and remove.
 *
 * The list lives at `path` inside the conversation file (a node's `do`, or
 * an option's); every change goes through `onChange` as one edit. The
 * variable and command pickers mark the choices the validator would object
 * to (bdf4/choices.ts) and show the current one's problem inside them.
 */

import { useState } from 'react'
import { commandArgs, isNumeric, newAction, parseTypeName, setAt as setPath, type Action, type Project, type SetOp } from '@/bdf4'
import { Choice, ExprField, Picker, RowShell, Toggle, type PickItem } from '@/components/Fields/Fields'
import { useDoc } from '@/hooks/useProject'
import { nodeProblems } from './choiceChecks'
import styles from './Inspector.module.css'

const OPS: Record<string, SetOp[]> = { number: ['=', '+=', '-=', '*=', '/='], string: ['=', '+='], other: ['='] }

function writableVariables(project: Project, convRoles: string[], partner: boolean): PickItem[] {
  const out: PickItem[] = []
  for (const [name, v] of project.schema.variables) {
    if ((v.decl.owner ?? 'dialogue') === 'dialogue' || v.decl.access === 'read_write') out.push({ key: name, label: name, detail: `${v.decl.type} · ${v.decl.owner ?? 'dialogue'}` })
  }
  // per-entity variables through entities, roles and partner
  const heads: [string, string][] = []
  for (const [id, e] of project.entities.entries) heads.push([id, e.decl.type])
  for (const r of convRoles) heads.push([r, ''])
  if (partner) heads.push(['partner', ''])
  for (const [head, type] of heads) {
    for (const [tname, t] of project.schema.types) {
      if (type && tname !== type) continue
      for (const [vn, v] of Object.entries(t.decl.variables ?? {})) {
        if ((v.owner ?? 'dialogue') === 'dialogue' || v.access === 'read_write') out.push({ key: `${head}.${vn}`, label: `${head}.${vn}`, detail: `${v.type} · per ${tname}` })
      }
      if (!type) break
    }
  }
  return out
}

/** An action changed to another command: its declared arguments as placeholders, `at` kept. */
const withCommand = (project: Project, a: Action, cmd: string): Action => ({ cmd, ...commandArgs(cmd, project), ...(a.at ? { at: a.at } : {}) })

export function ActionsEditor({ address, path, actions, onChange, roles = [], partner = false, testId, required = false }: {
  address: string; path: string; actions: Action[] | undefined; onChange: (a: Action[] | undefined) => void; roles?: string[]; partner?: boolean; testId?: string
  /** the list must stay present when empty (a Do node's own list) */
  required?: boolean
}) {
  const doc = useDoc()
  const [drag, setDrag] = useState<number | null>(null)
  if (!doc) return null
  const project = doc.project
  const list = actions ?? []
  const setAt = (i: number, a: Action) => onChange(list.map((x, j) => (j === i ? a : x)))
  const move = (i: number, to: number) => { if (to < 0 || to >= list.length) return; const next = [...list]; const [x] = next.splice(i, 1); next.splice(to, 0, x); onChange(next) }
  const remove = (i: number) => { const next = list.filter((_, j) => j !== i); onChange(next.length ? next : required ? [] : undefined) }
  const vars = writableVariables(project, roles, partner)
  // the node the list belongs to, and the list's path inside it: what the pickers' choice checks change
  const m = /^nodes\[(\d+)\]\.(.+)$/.exec(path)
  const node = m ? project.index.conversationByAddress.get(address)?.file.nodes[Number(m[1])] : undefined
  const checks = (i: number, actionFor: (key: string) => Action) => (node && m ? nodeProblems(project, address, node, `${m[2]}[${i}]`, k => setPath(node, `${m[2]}[${i}]`, actionFor(k))) : undefined)
  const cmds: PickItem[] = [...project.schema.commands].map(([n, c]) => ({ key: n, label: n, detail: `(${(c.decl.args ?? []).map(a => `${a.name}: ${a.type}`).join(', ')})${c.decl.blocking ? ' · blocking' : ''}` })).sort((a, b) => (a.key < b.key ? -1 : 1))
  return (
    <div className={styles.list} data-testid={testId}>
      {list.map((a, i) => {
        const ap = `${path}[${i}]`
        if (a.set !== undefined) {
          const target = project.schema.variables.get(a.set)?.decl.type ?? perEntityType(project, a.set)
          const t = target ? parseTypeName(target, project.schema) : null
          const ops = t && isNumeric(t) ? OPS.number : t?.k === 'string' ? OPS.string : OPS.other
          return (
            <RowShell key={i} index={i} title={<><span className={styles.kindBadge} data-kind="set">set</span>{target && <span className={styles.typeHint}>{target}</span>}</>}
              onUp={i > 0 ? () => move(i, i - 1) : undefined} onDown={i < list.length - 1 ? () => move(i, i + 1) : undefined} onRemove={() => remove(i)} testId={`action-${i}`} onDragStart={setDrag} onDropAt={to => { if (drag !== null) move(drag, to); setDrag(null) }}>
              <div className={styles.inline}>
                <Picker items={vars} value={a.set} onPick={it => setAt(i, { ...a, set: it.key })} placeholder="variable" testId={`action-${i}-target`} label="variable to set"
                  problems={checks(i, k => ({ ...a, set: k }))} at={{ address, path: `${ap}.set` }} />
                <Choice value={a.op ?? '='} options={ops} onChange={op => setAt(i, op === '=' || !op ? withoutKey({ ...a }, 'op') : { ...a, op })} label="operator" testId={`action-${i}-op`} />
              </div>
              <ExprField address={address} path={`${ap}.to`} value={a.to} onCommit={v => setAt(i, { ...a, to: v ?? '' })} label="value" testId={`action-${i}-to`} />
            </RowShell>
          )
        }
        const decl = project.schema.commands.get(a.cmd ?? '')?.decl
        const blocking = decl?.blocking === true
        return (
          <RowShell key={i} index={i} title={<><span className={styles.kindBadge} data-kind="cmd">cmd</span>{blocking && <span className={styles.typeHint}>{a.at === 'end' ? 'deferred' : a.wait === false ? 'blocking · no wait' : 'blocking · waits'}</span>}</>}
            onUp={i > 0 ? () => move(i, i - 1) : undefined} onDown={i < list.length - 1 ? () => move(i, i + 1) : undefined} onRemove={() => remove(i)} testId={`action-${i}`} onDragStart={setDrag} onDropAt={to => { if (drag !== null) move(drag, to); setDrag(null) }}>
            <Picker items={cmds} value={a.cmd} onPick={it => setAt(i, withCommand(project, a, it.key))} placeholder="command" testId={`action-${i}-cmd`} label="command"
              problems={checks(i, k => withCommand(project, a, k))} at={{ address, path: `${ap}.cmd` }} />
            {(decl?.args ?? []).map(arg => (
              <div key={arg.name} className={styles.argRow}>
                <span className={styles.argName} title={arg.doc}>{arg.name}<span className={styles.required} title="required">*</span><span className={styles.typeHint}>{arg.type}</span></span>
                <ExprField address={address} path={`${ap}.args.${arg.name}`} value={a.args?.[arg.name]} onCommit={v => setAt(i, { ...a, args: { ...a.args, [arg.name]: v ?? '' } })} label={arg.name} testId={`action-${i}-arg-${arg.name}`} />
              </div>
            ))}
            <div className={styles.inline}>
              <Toggle checked={a.at === 'end'} onChange={on => setAt(i, on ? { ...withoutKey({ ...a }, 'wait'), at: 'end' } : withoutKey({ ...a }, 'at'))} label="at end (deferred)" testId={`action-${i}-deferred`} />
              {blocking && a.at !== 'end' && <Toggle checked={a.wait !== false} onChange={on => setAt(i, on ? withoutKey({ ...a }, 'wait') : { ...a, wait: false })} label="wait (default: blocks)" testId={`action-${i}-wait`} />}
            </div>
          </RowShell>
        )
      })}
      <div className={styles.addRow}>
        <button className={styles.addButton} onClick={() => onChange([...list, newAction('set', project)])} data-testid={testId ? `${testId}-add-set` : undefined}>+ set</button>
        <button className={styles.addButton} onClick={() => onChange([...list, newAction('cmd', project)])} data-testid={testId ? `${testId}-add-cmd` : undefined}>+ command</button>
      </div>
    </div>
  )
}

function perEntityType(project: Project, name: string): string | undefined {
  const [head, v, more] = name.split('.')
  if (more !== undefined || v === undefined) return undefined
  const e = project.entities.entries.get(head)
  for (const [tn, t] of project.schema.types) {
    if (e && e.decl.type !== tn) continue
    const d = t.decl.variables?.[v]
    if (d) return d.type
  }
  return undefined
}

function withoutKey<T extends object>(o: T, k: string): T {
  const out = { ...o } as Record<string, unknown>
  delete out[k]
  return out as T
}
