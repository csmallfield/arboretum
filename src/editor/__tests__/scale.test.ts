/*
 * scale.test.ts — the store at Fallout scale (spec §1: thousands of
 * conversations). A synthetic project of 2,000 conversations is loaded
 * through the same ProjectDoc the editor uses; the test reports load time,
 * validation time and the refresh time of one layout edit and one content
 * edit, and requires a per-edit refresh to stay interactive — declaration
 * edits too (re-checked at once, and deferred the editor's way: ~30 ms at
 * once, the rest in slices). Numbers are printed so the run log records them.
 */

import { lineRows, renameEnumMember, renameVariable, TextIndex } from '@/bdf4'
import { withoutExampleLocaleInfo } from '@/bdf4/__tests__/helpers'
import { describe, expect, it } from 'vitest'
import { loadProject, memoryFs, validateProject, type ConversationFile } from '@/bdf4'
import { ProjectDoc } from '../doc/ProjectDoc'
import { connect, copyNodes, createNode, deleteNodes, moveNodeRow, pasteNodes, setNodeMember } from '../doc/edits'
import { layoutPathOf, setPositions } from '../doc/ops'
import { syntheticProject } from './synthetic'

const ms = (t0: number) => Math.round((performance.now() - t0) * 10) / 10

describe('scale', () => {
  it('2,000 conversations: load, validate, and a layout and a content edit refresh incrementally', () => {
    let t0 = performance.now()
    const { texts, nodes } = syntheticProject(2000)
    const gen = ms(t0)

    t0 = performance.now()
    const project = loadProject(memoryFs(texts))
    const load = ms(t0)
    t0 = performance.now()
    const full = validateProject(project)
    const validate = ms(t0)

    t0 = performance.now()
    const doc = ProjectDoc.fromTexts(texts)
    const open = ms(t0)
    expect(doc.diagnostics).toEqual(full)

    const conv = doc.project.conversations.find(c => c.address.startsWith('gen/') && c.address.includes('marta_greeting'))!
    const lp = layoutPathOf(conv.path)
    t0 = performance.now()
    doc.apply([{ path: lp, value: setPositions(doc.value(lp), { [conv.file.nodes[0].uid]: { x: 999, y: 999 } }) }], 'Move')
    const layoutEdit = ms(t0)
    const layoutReport = doc.lastRefresh!.reports[0]

    const file = doc.value<ConversationFile>(conv.path)!
    const edited = { ...file, nodes: file.nodes.map((n, i) => (i === 0 && n.type === 'line' ? { ...n, variants: n.variants.map((v, j) => (j === 0 ? { ...v, text: v.text + ' Edited.' } : v)) } : n)) }
    t0 = performance.now()
    doc.apply([{ path: conv.path, value: edited }], 'Retype')
    const contentEdit = ms(t0)
    const contentReport = doc.lastRefresh!.reports[0]

    t0 = performance.now()
    void doc.diagnostics
    const diagnostics = ms(t0)

    console.log([
      `synthetic project: ${doc.project.conversations.length} conversations, ${nodes} nodes, ${Object.keys(texts).length} files (generated in ${gen} ms)`,
      `loadProject: ${load} ms · validateProject: ${validate} ms · ProjectDoc open (load + validate, incremental workspace): ${open} ms`,
      `layout edit: ${layoutEdit} ms (refresh ${Math.round(layoutReport.ms * 10) / 10} ms, scope ${layoutReport.scope}, re-checked ${layoutReport.revalidated.length})`,
      `content edit: ${contentEdit} ms (refresh ${Math.round(contentReport.ms * 10) / 10} ms, scope ${contentReport.scope}, re-checked ${contentReport.revalidated.length})`,
      `diagnostics list after the edits: ${diagnostics} ms (${doc.diagnostics.length} diagnostics)`,
    ].join('\n'))

    expect(nodes).toBeGreaterThan(40000)
    expect(withoutExampleLocaleInfo(full)).toEqual([])                                  // the synthetic project is as clean as Wayside
    expect(layoutReport).toMatchObject({ scope: 'layout', revalidated: [conv.address] })
    expect(contentReport).toMatchObject({ scope: 'conversation', revalidated: [conv.address] })
    expect(layoutEdit).toBeLessThan(50)
    expect(contentEdit).toBeLessThan(50)

    // the editing operations a writer uses, each one undo step, timed end to end (operation + refresh)
    const a = conv.address
    const timed: [string, number][] = []
    const time = (name: string, f: () => unknown) => { const t = performance.now(); f(); timed.push([name, ms(t)]) }
    const line = doc.value<ConversationFile>(conv.path)!.nodes.find(n => n.type === 'line')!
    const hub = doc.value<ConversationFile>(conv.path)!.nodes.find(n => n.type === 'choice')!
    for (let i = 0; i < 20; i++) time(`type a character (${i + 1}/20)`, () => setNodeMember(doc, a, line.uid, 'variants[0].text', `Typed ${'x'.repeat(i)}`, 'Edit text', `t:${line.uid}`))
    time('create a Line wired from a port', () => createNode(doc, a, 'line', null, { from: hub.uid }))
    const made = doc.value<ConversationFile>(conv.path)!.nodes.at(-1)!.uid
    time('connect a port', () => connect(doc, a, made, 'next', hub.uid))
    time('reorder an option', () => moveNodeRow(doc, a, hub.uid, 'options', 0, 1))
    time('copy + paste two nodes', () => { const f = copyNodes(doc, a, [line.uid, hub.uid])!; pasteNodes(doc, a, f, { x: 5000, y: 5000 }) })
    time('delete a node with inbound wires', () => deleteNodes(doc, a, [hub.uid]))
    time('undo', () => doc.undo())
    time('redo', () => doc.redo())
    const typing = timed.filter(([n]) => n.startsWith('type'))
    const worstTyping = Math.max(...typing.map(([, t]) => t))
    console.log(['editing operations on the 2,000-conversation project (operation + incremental refresh):',
      `  typing, 20 keystrokes: median ${typing.map(([, t]) => t).sort((x, y) => x - y)[10]} ms, worst ${worstTyping} ms`,
      ...timed.filter(([n]) => !n.startsWith('type')).map(([n, t]) => `  ${n}: ${t} ms`)].join('\n'))
    for (const [n, t] of timed) expect(t, n).toBeLessThan(50)

    // declarations: typing a doc string is a docs-only refresh; a type change re-checks everything
    const schemaPath = 'schema/core.schema.json'
    const sv = doc.value<Record<string, Record<string, Record<string, unknown>>>>(schemaPath)!
    const docTimes: number[] = []
    for (let i = 0; i < 10; i++) {
      const t = performance.now()
      doc.apply([{ path: schemaPath, value: { ...sv, variables: { ...sv.variables, 'inn.tab': { ...sv.variables['inn.tab'], doc: `What is owed ${'.'.repeat(i)}` } } } }], 'Edit doc', { coalesce: 'doc' })
      docTimes.push(ms(t))
    }
    const docReport = doc.lastRefresh!.reports[0]
    // a declaration edit re-checks only the conversations that read what changed (bdf4/deps.ts)
    let t1 = performance.now()
    doc.apply([{ path: schemaPath, value: { ...sv, variables: { ...sv.variables, 'inn.tab': { ...sv.variables['inn.tab'], default: 1 } } } }], 'Change default')
    const declEdit = ms(t1)
    const declReport = doc.lastRefresh!.reports[0]
    expect(doc.diagnostics).toEqual(validateProject(loadProject(memoryFs(Object.fromEntries(doc.paths().map(p => [p, doc.textOf(p)!]))))))

    // the editor's way: at most ~30 ms at once, the rest drained in slices (idle time), then exact
    doc.deferChecks(30)
    const deferred = (label: string, f: () => void) => {
      const t = performance.now()
      f()
      const interactive = ms(t)
      const report = doc.lastRefresh!.reports[0]
      let slices = 0, worstSlice = 0
      while (doc.pendingChecks) { const s0 = performance.now(); doc.runPendingChecks(10); worstSlice = Math.max(worstSlice, ms(s0)); slices++ }
      return { label, interactive, settled: ms(t), rechecked: report.revalidated.length, slices, worstSlice }
    }
    const sv2 = doc.value<Record<string, Record<string, Record<string, unknown>>>>(schemaPath)!
    const decls = [
      deferred('default of inn.tab', () => doc.apply([{ path: schemaPath, value: { ...sv2, variables: { ...sv2.variables, 'inn.tab': { ...sv2.variables['inn.tab'], default: 3 } } } }], 'Change default')),
      deferred('type of inn.tab int → float', () => doc.apply([{ path: schemaPath, value: { ...sv2, variables: { ...sv2.variables, 'inn.tab': { ...sv2.variables['inn.tab'], type: 'float', default: 0 } } } }], 'Change type')),
      deferred('type back', () => doc.undo()),
    ]
    const rep = doc.value<Record<string, Record<string, { members: string[] }>>>(schemaPath)!.enums.Rep
    const tRefactor = performance.now()
    const rm = renameEnumMember(doc.project, Object.fromEntries(doc.paths().map(p => [p, doc.value(p)])), 'Rep', 'friend', 'pal')
    const renameRefactor = ms(tRefactor)
    if (!rm.ok) throw new Error(rm.error)
    const renameFiles = Object.keys(rm.changes).length
    decls.push(deferred('rename enum member Rep.friend → Rep.pal, applying', () => doc.apply(Object.entries(rm.changes).map(([path, value]) => ({ path, value })), 'Rename member')))
    expect(doc.value<Record<string, Record<string, { members: string[] }>>>(schemaPath)!.enums.Rep.members).not.toEqual(rep.members)
    expect(doc.diagnostics).toEqual(validateProject(loadProject(memoryFs(Object.fromEntries(doc.paths().map(p => [p, doc.textOf(p)!]))))))
    doc.deferChecks(null)
    // a rename touching many files, the text index, the line rows
    t1 = performance.now()
    const rr = renameVariable(doc.project, Object.fromEntries(doc.paths().map(p => [p, doc.value(p)])), 'inn.rounds', 'inn.drinks')
    const renameMs = ms(t1)
    if (!rr.ok) throw new Error(rr.error)
    t1 = performance.now()
    doc.apply(Object.entries(rr.changes).map(([path, value]) => ({ path, value })), 'Rename')
    const renameApply = ms(t1)
    t1 = performance.now()
    const ix = new TextIndex(doc.project)
    const indexBuild = ms(t1)
    const queries: number[] = []
    for (const q of ['marta', 'Rain', 'inn.drinks', 'l_', 'zzzz-not-there']) { const t = performance.now(); ix.search({ text: q }); queries.push(ms(t)) }
    const tr = performance.now(); ix.search({ text: 'r[a-z]+n', regex: true }); queries.push(ms(tr))
    t1 = performance.now()
    const rowsN = lineRows(doc.project).length
    const rowsMs = ms(t1)
    console.log(['declarations, search and lines on the 2,000-conversation project:',
      `  typing a variable's doc string: worst ${Math.max(...docTimes)} ms over 10 keystrokes (refresh scope ${docReport.scope})`,
      `  changing a variable's default, at once: ${declEdit} ms (re-checked ${declReport.revalidated.length} of ${doc.project.conversations.length})`,
      ...decls.map(d => `  deferred, ${d.label}: interactive after ${d.interactive} ms, settled after ${d.settled} ms (${d.rechecked} conversations re-checked, ${d.slices} slices, worst slice ${d.worstSlice} ms)${d.label.startsWith('rename') ? `; ${renameFiles} files changed, the refactoring itself ${renameRefactor} ms` : ''}`),
      `  rename a variable: refactoring ${renameMs} ms, ${Object.keys(rr.changes).length} files changed, applying ${renameApply} ms`,
      `  text index: built in ${indexBuild} ms (${ix.size} entries); queries ${queries.join(' / ')} ms (last one a regex)`,
      `  line rows: ${rowsN} lines in ${rowsMs} ms`].join('\n'))
    expect(Math.max(...docTimes)).toBeLessThan(50)
    expect(declReport.revalidated.length).toBeLessThan(doc.project.conversations.length / 2)
    for (const d of decls.filter(x => !x.label.startsWith('rename'))) expect(d.interactive, d.label).toBeLessThan(100)
    for (const d of decls) expect(d.worstSlice, d.label).toBeLessThan(40)
    expect(docReport.scope).toBe('none')
    expect(Math.max(...queries)).toBeLessThan(100)
    expect(doc.diagnostics).toEqual(validateProject(loadProject(memoryFs(Object.fromEntries(doc.paths().map(p => [p, doc.textOf(p)!]))))))
  }, 120000)
})
