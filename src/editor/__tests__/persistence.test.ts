/*
 * persistence.test.ts — open and save against an in-memory directory (the
 * same ProjectDirectory contract the File System Access adapter fulfils),
 * and the working copy through a key-value store.
 */

import { describe, expect, it } from 'vitest'
import { ProjectDoc } from '../doc/ProjectDoc'
import { layoutPathOf, setPositions } from '../doc/ops'
import { memoryDirectory } from '../persistence/directory'
import { mapKeyValue, readProject, saveProject, WorkingCopyStore } from '../persistence/session'
import { waysideTexts } from './helpers'

const MARTA_LAYOUT = layoutPathOf('dialogue/inn/marta_greeting.conv.json')

describe('persistence', () => {
  it('reads only BDF files, and saves only dirty ones, canonically; deleted files are removed', async () => {
    const dir = memoryDirectory('wayside.bdf', { ...waysideTexts(), 'README.md': '# not BDF', 'tests/x.test.json': '{}' })
    const texts = await readProject(dir)
    expect(Object.keys(texts)).not.toContain('README.md')
    const doc = ProjectDoc.fromTexts(texts)
    const original = { ...dir.files }

    expect(await saveProject(doc, dir)).toEqual({ written: [], removed: [] })
    doc.apply([{ path: MARTA_LAYOUT, value: setPositions(doc.value(MARTA_LAYOUT), { n_g096tvs85b: { x: 7, y: 9 } }) }], 'Move')
    const newLayout = 'dialogue/shared/barter.layout.json'
    doc.apply([{ path: newLayout, value: setPositions(undefined, { n_zzzzzzzzzz: { x: 1, y: 2 } }) }], 'New layout')
    doc.apply([{ path: 'dialogue/inn/cellar_dispute.layout.json', value: null }], 'Delete layout')
    const r = await saveProject(doc, dir)
    expect(r).toEqual({ written: [MARTA_LAYOUT, newLayout], removed: ['dialogue/inn/cellar_dispute.layout.json'] })
    expect(doc.dirty).toBe(false)
    expect(dir.files[MARTA_LAYOUT]).toBe(doc.textOf(MARTA_LAYOUT))
    expect(dir.files[MARTA_LAYOUT]).toContain('"x": 7')
    expect(dir.files[MARTA_LAYOUT].endsWith('}\n')).toBe(true)
    expect('dialogue/inn/cellar_dispute.layout.json' in dir.files).toBe(false)
    for (const p of Object.keys(original)) if (![MARTA_LAYOUT, 'dialogue/inn/cellar_dispute.layout.json'].includes(p)) expect(dir.files[p]).toBe(original[p])

    // reopening what was saved gives the same project, clean
    const reopened = ProjectDoc.fromTexts(await readProject(dir))
    expect(reopened.diagnostics).toEqual(doc.diagnostics)
  })

  it('autosaves a working copy and restores it after a reload, dirty state included', async () => {
    const kv = mapKeyValue()
    const store = new WorkingCopyStore(kv)
    expect(await store.load()).toBeNull()
    const doc = ProjectDoc.fromTexts(waysideTexts())
    doc.apply([{ path: MARTA_LAYOUT, value: setPositions(doc.value(MARTA_LAYOUT), { n_g096tvs85b: { x: 3, y: 4 } }) }], 'Move')
    await store.save(doc, { kind: 'folder', name: 'wayside.bdf' })
    const back = await store.load()
    expect(back?.copy.source).toEqual({ kind: 'folder', name: 'wayside.bdf' })
    expect(back!.doc.dirtyPaths()).toEqual([MARTA_LAYOUT])
    expect(back!.doc.textOf(MARTA_LAYOUT)).toBe(doc.textOf(MARTA_LAYOUT))
    await store.clear()
    expect(await store.load()).toBeNull()
  })
})

describe('files changed on disk', () => {
  it('notices a file modified or deleted behind the editor and nothing else', async () => {
    const { memoryDirectory } = await import('../persistence/directory')
    const { DiskStamps } = await import('../persistence/session')
    const dir = memoryDirectory('p', { 'a.json': '1', 'b.json': '2' })
    const stamps = new DiskStamps()
    await stamps.record(dir, ['a.json', 'b.json'])
    expect(await stamps.changed(dir)).toEqual([])
    dir.touch('a.json', '11')
    await dir.remove('b.json')
    expect(await stamps.changed(dir)).toEqual(['a.json', 'b.json'])
    await stamps.record(dir, ['a.json'])
    expect(await stamps.changed(dir, ['a.json'])).toEqual([])
  })
})
