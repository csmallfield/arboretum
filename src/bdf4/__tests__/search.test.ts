/*
 * search.test.ts — the text index: what it finds and with which filters,
 * that an incrementally synced index equals a rebuilt one after edits, and
 * replace in line text (never expressions, never a result that would not parse).
 */

import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { formatFiles } from '../format'
import { memoryFs } from '../fs'
import { nodeFs } from '../fs-node'
import { parseJson } from '../json'
import { loadProject } from '../load'
import { TextIndex, replaceText } from '../search'
import { setAt } from '../paths'
import { Workspace } from '../workspace'

const WAYSIDE = join(__dirname, '../../../examples/wayside.bdf')
const fs = nodeFs(WAYSIDE)
const files = Object.fromEntries(fs.list().map(p => [p, parseJson(fs.read(p)).value]))
const project = loadProject(memoryFs(formatFiles(files)))

describe('text index', () => {
  const ix = new TextIndex(project)
  it('finds line text, expressions, uids and names, with filters', () => {
    const r = ix.search({ text: 'cellar' })
    if (!r.ok) throw new Error(r.error)
    expect(r.hits.some(h => h.entry.kind === 'text')).toBe(true)
    expect(r.hits.some(h => h.entry.kind === 'name')).toBe(true)
    const e = ix.search({ text: 'inn.tab', kinds: new Set(['expression']) })
    expect(e.ok && e.hits.length).toBeGreaterThan(0)
    const s = ix.search({ text: 'a', kinds: new Set(['text']), speaker: 'marta' })
    expect(s.ok && s.hits.every(h => h.entry.speaker === 'marta')).toBe(true)
    const f = ix.search({ text: 'a', folder: 'road' })
    expect(f.ok && f.hits.every(h => !h.entry.conversation || h.entry.conversation.startsWith('road/'))).toBe(true)
    const re = ix.search({ text: '^Back', regex: true, caseSensitive: true, kinds: new Set(['text']) })
    expect(re.ok && re.hits.every(h => h.entry.text.startsWith('Back'))).toBe(true)
    expect(ix.search({ text: '(', regex: true }).ok).toBe(false)
  })

  it('stays equal to a rebuilt index while files change', () => {
    const ws = new Workspace(Object.fromEntries(Object.entries(files).map(([p, v]) => [p, { value: v }])))
    const inc = new TextIndex(ws.project)
    const conv = ws.project.conversations[3]
    let file = conv.file
    for (let i = 0; i < 5; i++) {
      file = setAt(file, 'nodes[0].note', `edited ${i}`)
      ws.set(conv.path, { value: file })
      inc.sync(ws.project)
      expect(inc.lastSync).toBe(1)
      expect([...inc.entries()]).toEqual([...new TextIndex(ws.project).entries()])
    }
    ws.set('schema/core.schema.json', { value: setAt(files['schema/core.schema.json'], 'variables["new.flag"]', { type: 'bool' }) })
    inc.sync(ws.project)
    expect([...inc.entries()]).toEqual([...new TextIndex(ws.project).entries()])
    expect(inc.search({ text: 'new.flag', kinds: new Set(['name']) }).ok).toBe(true)
  })
})

describe('replace in text', () => {
  it('replaces in line text only and leaves expressions alone', () => {
    const r = replaceText(project, files, { text: 'ale' }, 'beer')
    if (!r.ok) throw new Error(r.error)
    expect(r.preview!.length).toBeGreaterThan(0)
    const after = loadProject(memoryFs(formatFiles({ ...files, ...r.changes })))
    // the entity `ale` and expressions naming it are untouched
    expect(after.entities.entries.has('ale')).toBe(true)
    expect(JSON.stringify(r.changes)).not.toContain('price_of(beer)')
  })
  it('refuses a replacement that would break a placeholder', () => {
    const r = replaceText(project, files, { text: '{pc.name}' }, '{pc.')
    if (!r.ok) throw new Error(r.error)
    expect(r.preview!.length).toBe(0)
    expect(r.report.some(l => l.includes('would not parse'))).toBe(true)
  })
})
