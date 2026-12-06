/*
 * doc.test.ts — the project document: one way to change files, undo/redo
 * over files, dirty tracking by identity, and incremental refresh that
 * always equals a full recompute (a layout drag re-checks one layout only).
 */

import { describe, expect, it } from 'vitest'
import type { ConversationFile, LayoutFile } from '@/bdf4'
import { ProjectDoc } from '../doc/ProjectDoc'
import { addScenario, layoutPathOf, setCollapsed, setPositions } from '../doc/ops'
import { fullRecompute, waysideTexts } from './helpers'

const MARTA = 'dialogue/inn/marta_greeting.conv.json'
const MARTA_LAYOUT = layoutPathOf(MARTA)

describe('ProjectDoc', () => {
  it('opens Wayside clean, with the full validation result', () => {
    const doc = ProjectDoc.fromTexts(waysideTexts())
    expect(doc.dirty).toBe(false)
    expect(doc.diagnostics).toEqual(fullRecompute(doc))
    expect(doc.diagnostics.filter(d => d.severity === 'error')).toEqual([])
  })

  it('a layout edit touches only the layout file, is one undo step, and re-checks one layout', () => {
    const doc = ProjectDoc.fromTexts(waysideTexts())
    const before = doc.value<LayoutFile>(MARTA_LAYOUT)!
    const conv = doc.value<ConversationFile>(MARTA)
    const r = doc.apply([{ path: MARTA_LAYOUT, value: setPositions(before, { n_g096tvs85b: { x: 100.4, y: 40.6 } }) }], 'Move node')!
    expect(r.reports).toEqual([expect.objectContaining({ scope: 'layout', revalidated: ['inn/marta_greeting'] })])
    expect(doc.value<LayoutFile>(MARTA_LAYOUT)!.positions!.n_g096tvs85b).toEqual({ x: 100, y: 41 })
    expect(doc.value(MARTA)).toBe(conv)                         // the content file is untouched
    expect(doc.dirtyPaths()).toEqual([MARTA_LAYOUT])
    expect(doc.diagnostics).toEqual(fullRecompute(doc))
    expect(before).not.toBe(doc.value(MARTA_LAYOUT))             // never mutated in place
    expect(before.positions!.n_g096tvs85b).toEqual({ x: 0, y: 0 })

    expect(doc.undo()?.label).toBe('Move node')
    expect(doc.value(MARTA_LAYOUT)).toBe(before)
    expect(doc.dirty).toBe(false)                               // back to the saved object: clean
    expect(doc.diagnostics).toEqual(fullRecompute(doc))
    doc.redo()
    expect(doc.dirtyPaths()).toEqual([MARTA_LAYOUT])
    expect(doc.canRedo).toBe(false)
  })

  it('creates a layout file on the first layout edit of a conversation that has none, and deletes it on undo', () => {
    const doc = ProjectDoc.fromTexts(waysideTexts())
    const path = 'dialogue/shared/barter.layout.json'
    expect(doc.has(path)).toBe(false)
    doc.apply([{ path, value: setCollapsed(undefined, 'n_x', true) }], 'Collapse')
    expect(doc.has(path)).toBe(true)
    expect(doc.dirtyPaths()).toEqual([path])
    expect(doc.diagnostics).toEqual(fullRecompute(doc))        // a stale uid in the new layout: a warning, as a full load says
    expect(doc.diagnostics.some(d => d.file === path && d.code === 'layout.unknown_uid')).toBe(true)
    doc.undo()
    expect(doc.has(path)).toBe(false)
    expect(doc.dirty).toBe(false)
    expect(doc.diagnostics).toEqual(fullRecompute(doc))
  })

  it('content edits refresh incrementally and equal a full recompute; a new edit clears redo', () => {
    const doc = ProjectDoc.fromTexts(waysideTexts())
    const conv = doc.value<ConversationFile>(MARTA)!
    const edited: ConversationFile = { ...conv, nodes: conv.nodes.map(n => (n.type === 'line' && n.uid === 'n_g096tvs85b' ? { ...n, speaker: 'nobody' } : n)) }
    const r = doc.apply([{ path: MARTA, value: edited }], 'Change speaker')!
    expect(r.reports[0]).toMatchObject({ scope: 'conversation', revalidated: ['inn/marta_greeting'] })
    expect(doc.diagnostics.some(d => d.code === 'ref.unknown_speaker')).toBe(true)
    expect(doc.diagnostics).toEqual(fullRecompute(doc))
    doc.undo()
    expect(doc.diagnostics.some(d => d.code === 'ref.unknown_speaker')).toBe(false)
    expect(doc.canRedo).toBe(true)
    doc.apply([{ path: MARTA_LAYOUT, value: addScenario(doc.value(MARTA_LAYOUT), { uid: 's_aaaaaaaaaa', title: 'x' }) }], 'Add scenario')
    expect(doc.canRedo).toBe(false)
    expect(doc.diagnostics).toEqual(fullRecompute(doc))
    expect(doc.project.index.scenarioByUid.has('s_aaaaaaaaaa')).toBe(true)
  })

  it('markSaved makes files clean; the working copy restores values and dirty state', () => {
    const doc = ProjectDoc.fromTexts(waysideTexts())
    const moved = setPositions(doc.value(MARTA_LAYOUT), { n_g096tvs85b: { x: 5, y: 5 } })
    doc.apply([{ path: MARTA_LAYOUT, value: moved }], 'Move')
    const wc = doc.workingCopy()
    expect(Object.keys(wc.values)).toEqual([MARTA_LAYOUT])
    const again = ProjectDoc.fromWorkingCopy(wc.base, JSON.parse(JSON.stringify(wc.values)))
    expect(again.dirtyPaths()).toEqual([MARTA_LAYOUT])
    expect(again.value<LayoutFile>(MARTA_LAYOUT)!.positions!.n_g096tvs85b).toEqual({ x: 5, y: 5 })
    expect(again.diagnostics).toEqual(doc.diagnostics)
    doc.markSaved([MARTA_LAYOUT])
    expect(doc.dirty).toBe(false)
    expect(doc.workingCopy().base[MARTA_LAYOUT]).toBe(doc.textOf(MARTA_LAYOUT))
  })
})
