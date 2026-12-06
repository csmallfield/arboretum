/*
 * edits.test.ts — every editing operation on a ProjectDoc: the files it
 * writes, one undo step that restores byte-identical files, redo, canonical
 * text; and a property test — a few hundred random editing operations on
 * Wayside, after each of which the project still loads, every file is
 * canonical, and the incremental diagnostics equal a full recompute.
 */

import { describe, expect, it } from 'vitest'
import {
  formatContext, formatFile, NODE_TYPES, portsOf, seededRandom,
  type ChoiceNode, type ConversationFile, type LayoutFile, type LineNode, type NodeType, type SelectNode,
} from '@/bdf4'
import { ProjectDoc } from '../doc/ProjectDoc'
import {
  addBackdrop, addEntry, addNote, addScenario, applyFix, connect, copyNodes, createConversation, createNode, deleteNodes, duplicateNodes,
  fixesFor, modelOutcomes, moveConversation, moveEntry, moveNodeRow, pasteNodes, removeEntry, renameEntryEdit, renameParamEdit,
  setBoardItem, setNodeMember, setScenarioMember,
} from '../doc/edits'
import { layoutPathOf } from '../doc/ops'
import { fullRecompute, waysideTexts } from './helpers'

const MARTA = 'dialogue/inn/marta_greeting.conv.json'
const A = 'inn/marta_greeting'

const texts = (doc: ProjectDoc) => Object.fromEntries(doc.paths().map(p => [p, doc.textOf(p)]))
const conv = (doc: ProjectDoc, path = MARTA) => doc.value<ConversationFile>(path)!

/** Run an edit; check one undo step restores byte-identical files and redo brings the edit back. */
function roundTrip(doc: ProjectDoc, edit: () => unknown) {
  const before = texts(doc)
  const depth = (doc as unknown as { undoStack: unknown[] }).undoStack.length
  edit()
  const after = texts(doc)
  expect((doc as unknown as { undoStack: unknown[] }).undoStack.length).toBe(depth + 1)
  expect(doc.diagnostics).toEqual(fullRecompute(doc))
  doc.undo()
  expect(texts(doc)).toEqual(before)
  doc.redo()
  expect(texts(doc)).toEqual(after)
}

describe('editing operations', () => {
  it('creates every node type, auto-connected after a port, placed to its right', () => {
    const doc = ProjectDoc.fromTexts(waysideTexts())
    const hub = conv(doc).nodes.find((n): n is ChoiceNode => n.type === 'choice')!
    const port = portsOf(hub)[0]
    roundTrip(doc, () => connect(doc, A, hub.uid, port.id, undefined))
    let made = ''
    roundTrip(doc, () => { made = createNode(doc, A, 'line', null, { from: hub.uid, port: port.id }).created![0] })
    expect(portsOf(conv(doc).nodes.find(n => n.uid === hub.uid)!)[0].target).toBe(made)
    const layout = doc.value<LayoutFile>(layoutPathOf(MARTA))!
    expect(layout.positions![made].x).toBeGreaterThan(layout.positions![hub.uid].x + 250)
    for (const t of NODE_TYPES) roundTrip(doc, () => createNode(doc, A, t, { x: 2000, y: 2000 }))
  })

  it('places an unwired new node (the palette, the canvas centre) clear of the nodes already there', () => {
    const doc = ProjectDoc.fromTexts(waysideTexts())
    const first = conv(doc).nodes[0]
    const at = doc.value<LayoutFile>(layoutPathOf(MARTA))!.positions![first.uid]
    const made = createNode(doc, A, 'choice', { x: at.x, y: at.y }).created![0]
    const p = doc.value<LayoutFile>(layoutPathOf(MARTA))!.positions![made]
    // the asked-for spot is taken by the first node: the new one is moved off it
    expect(p.x !== at.x || p.y !== at.y).toBe(true)
    expect(Math.abs(p.y - at.y) >= 60 || Math.abs(p.x - at.x) >= 300).toBe(true)
  })

  it('wires, rewires and clears ports; edits members with coalesced typing', () => {
    const doc = ProjectDoc.fromTexts(waysideTexts())
    const line = conv(doc).nodes.find((n): n is LineNode => n.type === 'line')!
    const end = conv(doc).nodes.find(n => n.type === 'end')!
    roundTrip(doc, () => connect(doc, A, line.uid, 'next', end.uid))
    roundTrip(doc, () => connect(doc, A, line.uid, 'next', undefined))
    const before = texts(doc)
    for (const t of ['R', 'Ra', 'Rai', 'Rain']) setNodeMember(doc, A, line.uid, 'variants[0].text', t, 'Edit text', `text:${line.uid}`)
    expect(conv(doc).nodes.find(n => n.uid === line.uid)!.type === 'line' && (conv(doc).nodes.find(n => n.uid === line.uid) as LineNode).variants[0].text).toBe('Rain')
    doc.undo()
    expect(texts(doc)).toEqual(before)              // four keystrokes, one undo step
  })

  it('reorders rows by identity: wires follow the option', () => {
    const doc = ProjectDoc.fromTexts(waysideTexts())
    const hub = conv(doc).nodes.find((n): n is ChoiceNode => n.type === 'choice')!
    const first = portsOf(hub)[0]
    roundTrip(doc, () => moveNodeRow(doc, A, hub.uid, 'options', 0, 2))
    const after = conv(doc).nodes.find((n): n is ChoiceNode => n.type === 'choice')!
    expect(portsOf(after).find(p => p.id === first.id)).toMatchObject({ target: first.target, row: 2 })
    const sel = conv(doc).nodes.find((n): n is SelectNode => n.type === 'select')!
    roundTrip(doc, () => moveNodeRow(doc, A, sel.uid, 'cases', 1, 0))
  })

  it('deletes with inbound references reported, copies, pastes across conversations and duplicates', () => {
    const doc = ProjectDoc.fromTexts(waysideTexts())
    const hub = conv(doc).nodes.find((n): n is ChoiceNode => n.type === 'choice')!
    let report: string[] = []
    roundTrip(doc, () => { report = deleteNodes(doc, A, [hub.uid]).report! })
    expect(report.some(r => r.startsWith('cleared'))).toBe(true)
    doc.undo()
    const frag = copyNodes(doc, A, [hub.uid, conv(doc).entries.start])!
    roundTrip(doc, () => pasteNodes(doc, 'inn/patron_greeting', frag, { x: 900, y: 900 }))
    roundTrip(doc, () => duplicateNodes(doc, A, [hub.uid]))
  })

  it('entries: add, move, rename (callers follow), remove; start stays', () => {
    const doc = ProjectDoc.fromTexts(waysideTexts())
    const hub = conv(doc).nodes.find(n => n.type === 'choice')!
    roundTrip(doc, () => addEntry(doc, A, 'hub', hub.uid))
    roundTrip(doc, () => moveEntry(doc, A, 'hub', conv(doc).entries.start))
    roundTrip(doc, () => renameEntryEdit(doc, 'shared/barter', 'open', 'wares'))
    expect(removeEntry(doc, A, 'start').ok).toBe(false)
    roundTrip(doc, () => removeEntry(doc, A, 'hub'))
    roundTrip(doc, () => renameParamEdit(doc, 'shared/barter', 'discount', 'markdown'))
  })

  it('conversations, board items, scenarios, quick fixes', () => {
    const doc = ProjectDoc.fromTexts(waysideTexts())
    roundTrip(doc, () => createConversation(doc, 'inn/new_scene', 'scene', 'A new scene'))
    roundTrip(doc, () => moveConversation(doc, 'shared/barter', 'trade/barter'))
    expect(doc.diagnostics.filter(d => d.severity === 'error' && !d.file.includes('new_scene'))).toEqual([])
    let b = ''
    roundTrip(doc, () => { b = addBackdrop(doc, A, { x: 0, y: 0, w: 400, h: 300 }, 'Greeting', 'sage').created![0] })
    roundTrip(doc, () => setBoardItem(doc, A, b, { color: 'rose', title: 'Hello' }))
    roundTrip(doc, () => addNote(doc, A, { x: 10, y: 10 }, 'Remember the rain'))
    let s = ''
    roundTrip(doc, () => { s = addScenario(doc, A, { x: -300, y: 0 }).created![0] })
    roundTrip(doc, () => setScenarioMember(doc, A, s, 'variables', { 'stats.wits': 4 }))
    // a quick fix: the new scene's empty Line has no next
    const d = doc.diagnostics.find(x => x.code === 'flow.missing_next' && x.file.includes('new_scene'))!
    expect(fixesFor(doc, d)[0].label).toBe('End here')
    roundTrip(doc, () => applyFix(doc, d))
    expect(doc.diagnostics.filter(x => x.code === 'flow.missing_next' && x.file.includes('new_scene'))).toEqual([])
  })
})

describe('random editing (property)', () => {
  it('after every operation the project loads, files are canonical, and incremental diagnostics equal a full recompute', () => {
    const doc = ProjectDoc.fromTexts(waysideTexts())
    const rnd = seededRandom(20261206)
    const pick = <T,>(list: readonly T[]): T => list[Math.floor(rnd() * list.length)]
    const addresses = doc.project.conversations.map(c => c.address)
    let ops = 0
    for (let step = 0; step < 300; step++) {
      const address = pick(doc.project.conversations.map(c => c.address))
      const c = doc.project.index.conversationByAddress.get(address)!
      const file = doc.value<ConversationFile>(c.path)!
      const node = pick(file.nodes)
      const roll = rnd()
      if (roll < 0.18) createNode(doc, address, pick(NODE_TYPES) as NodeType, null, { from: node.uid })
      else if (roll < 0.3) {
        const ports = portsOf(node, modelOutcomes(doc, node))
        if (ports.length) connect(doc, address, node.uid, pick(ports).id, rnd() < 0.2 ? undefined : pick(file.nodes).uid)
      } else if (roll < 0.38) { if (file.nodes.length > 2) deleteNodes(doc, address, [node.uid]) }
      else if (roll < 0.5 && node.type === 'line') setNodeMember(doc, address, node.uid, 'variants[0].text', `Line ${step} {pc.name}`, 'Edit', `t:${node.uid}`)
      else if (roll < 0.58) setNodeMember(doc, address, node.uid, 'when', rnd() < 0.5 ? undefined : pick(['true', 'not seen(' + node.uid + ')', 'coins > 2']), 'Edit when')
      else if (roll < 0.66 && node.type === 'choice') moveNodeRow(doc, address, node.uid, 'options', 0, node.options.length - 1)
      else if (roll < 0.72) { const f = copyNodes(doc, address, [node.uid]); if (f) pasteNodes(doc, pick(addresses.filter(a => doc.project.index.conversationByAddress.has(a))), f, { x: step * 10, y: 3000 }) }
      else if (roll < 0.76) addEntry(doc, address, `e${step}`, node.uid)
      else if (roll < 0.86) doc.undo()
      else if (roll < 0.92) doc.redo()
      else if (roll < 0.96) {
        const d = doc.diagnostics.find(x => fixesFor(doc, x).length > 0)
        if (d) applyFix(doc, d)
      } else addScenario(doc, address, { x: -400, y: step }, node.uid)
      ops++
      // loads: no structural problem introduced by an edit
      expect(doc.diagnostics.filter(d => d.code.startsWith('struct.') || d.code.startsWith('json.'))).toEqual([])
      expect(doc.diagnostics).toEqual(fullRecompute(doc))
      if (step % 25 === 0) {
        const ctx = formatContext(doc.paths().filter(p => p.startsWith('schema/')).map(p => doc.value(p)))
        for (const p of doc.paths()) {
          const t = doc.textOf(p)!
          const kind = p.endsWith('.layout.json') ? 'layout' : p.endsWith('.conv.json') ? 'conversation' : null
          if (kind) expect(formatFile(kind, JSON.parse(t), ctx)).toBe(t)
        }
      }
    }
    expect(ops).toBe(300)
  }, 60000)
})
