/*
 * refactor.test.ts — every refactoring on Wayside: the files it changes, the
 * references it rewrites (by span, not by text), and that the project
 * validates as before (or, for a deletion, exactly as the report says).
 */

import { withoutExampleLocaleInfo } from './helpers'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { formatFiles } from '../format'
import { memoryFs } from '../fs'
import { nodeFs } from '../fs-node'
import { parseJson } from '../json'
import { loadProject } from '../load'
import type { Project } from '../model'
import { getAt, parsePath, setAt } from '../paths'
import {
  convPath, copyNodes, deleteConversation, deleteNodes, duplicateConversation, isAddress, layoutPath, newConversation, pasteNodes,
  renameConversation, renameEntry, renameParam, renameRole, type RefactorResult,
} from '../refactor'
import { applyEdits, renameHead, rewriteExpr, rewriteText } from '../rewrite'
import type { ConversationFile, LayoutFile } from '../types'
import { seededRandom, uidGenerator } from '../uid'
import { validateProject } from '../validate'

const WAYSIDE = join(__dirname, '../../../examples/wayside.bdf')

function load(): { files: Record<string, unknown>; project: Project } {
  const fs = nodeFs(WAYSIDE)
  const files = Object.fromEntries(fs.list().map(p => [p, parseJson(fs.read(p)).value]))
  return { files, project: loadProject(memoryFs(formatFiles(files))) }
}

/** Apply a refactoring's changes to the files; returns the new files and their diagnostics as "code @ file path". */
function applied(files: Record<string, unknown>, r: RefactorResult) {
  if (!r.ok) throw new Error(r.error)
  const next = { ...files }
  for (const [p, v] of Object.entries(r.changes)) { if (v === null) delete next[p]; else next[p] = v }
  const project = loadProject(memoryFs(formatFiles(next)))
  return { files: next, project, diagnostics: withoutExampleLocaleInfo(validateProject(project)).map(d => `${d.code} @ ${d.file} ${d.path ?? ''}`) }
}

describe('paths', () => {
  it('parses and sets the paths diagnostics use, immutably', () => {
    expect(parsePath('nodes[3].variants[0].when')).toEqual(['nodes', 3, 'variants', 0, 'when'])
    expect(parsePath('scenarios[1].variables["flag.met"]')).toEqual(['scenarios', 1, 'variables', 'flag.met'])
    const v = { a: [{ b: 1 }, { b: 2 }], m: { 'x.y': 1 } }
    const w = setAt(v, 'a[1].b', 3)
    expect(w).toEqual({ a: [{ b: 1 }, { b: 3 }], m: { 'x.y': 1 } })
    expect(w.a[0]).toBe(v.a[0])
    expect(v.a[1].b).toBe(2)
    expect(setAt(v, 'm["x.y"]', undefined)).toEqual({ a: v.a, m: {} })
    expect(setAt(v, 'a[0]', undefined).a).toEqual([{ b: 2 }])
    expect(getAt(v, 'm["x.y"]')).toBe(1)
  })
})

describe('rewrite by span', () => {
  it('renames name heads and leaves literals and look-alikes alone', () => {
    const fn = renameHead('guard', 'warden')
    expect(rewriteExpr("guard.rep >= Rep.friend and guards == 'guard' and guard", fn)).toBe("warden.rep >= Rep.friend and guards == 'guard' and warden")
    expect(rewriteExpr("  guard.name ==   'x' ", fn)).toBe("  warden.name ==   'x' ")
    expect(rewriteText('Ask {guard.name}, not the guard. {guard.rep, select, friend {Hi} other {{guard.name}}}', fn))
      .toBe('Ask {warden.name}, not the guard. {warden.rep, select, friend {Hi} other {{warden.name}}}')
    expect(rewriteExpr('guard.rep >', fn)).toBe('guard.rep >')            // does not parse: unchanged
    expect(applyEdits('abcdef', [{ span: { start: 4, end: 5 }, text: 'X' }, { span: { start: 0, end: 1 }, text: 'YY' }])).toBe('YYbcdXf')
  })
})

describe('conversations', () => {
  it('moves a conversation and rewrites every call, jump and include', () => {
    const { files, project } = load()
    const callers = project.index.callers.get('shared/barter')!.length
    expect(callers).toBeGreaterThan(1)
    const r = renameConversation(project, files, 'shared/barter', 'trade/barter')
    const a = applied(files, r)
    expect(a.diagnostics).toEqual([])
    expect(a.files[convPath('shared/barter')]).toBeUndefined()
    expect(a.files[convPath('trade/barter')]).toBe(files[convPath('shared/barter')])
    expect(a.project.index.callers.get('trade/barter')!.length).toBe(callers)
    expect(a.project.index.callers.get('shared/barter')).toBeUndefined()
    // a layout moves with it
    const m = applied(files, renameConversation(project, files, 'inn/marta_greeting', 'inn/bar/marta'))
    expect(m.diagnostics).toEqual([])
    expect(m.files[layoutPath('inn/bar/marta')]).toBe(files[layoutPath('inn/marta_greeting')])
  })

  it('refuses a taken or malformed address', () => {
    const { files, project } = load()
    expect(renameConversation(project, files, 'shared/barter', 'inn/marta_greeting').ok).toBe(false)
    expect(renameConversation(project, files, 'shared/barter', 'bad address').ok).toBe(false)
    expect(isAddress('a/b_c/d-1')).toBe(true)
    expect(isAddress('/a')).toBe(false)
  })

  it('creates, duplicates and deletes conversations', () => {
    const { files, project } = load()
    const gen = uidGenerator(seededRandom(1), new Set([...project.index.nodeByUid.keys(), ...project.index.lineByUid.keys()]))
    const n = applied(files, newConversation(project, files, 'inn/new_one', { title: 'New', kind: 'scene' }, gen))
    // a new scene: one empty Line from the pc with no next yet — exactly those diagnostics
    expect(n.diagnostics.map(d => d.split(' @ ')[0]).sort()).toEqual(['flow.missing_next'])
    const d = applied(files, duplicateConversation(project, files, 'inn/marta_greeting', 'inn/marta_copy', gen))
    expect(d.diagnostics).toEqual([])
    expect((d.files[convPath('inn/marta_copy')] as ConversationFile).dispatch).toBeUndefined()
    const refused = deleteConversation(project, files, 'shared/barter')
    expect(refused.ok).toBe(false)
    expect(!refused.ok && refused.report!.length).toBeGreaterThan(1)
    const del = applied(files, deleteConversation(project, files, 'inn/marta_greeting'))
    expect(del.files[layoutPath('inn/marta_greeting')]).toBeUndefined()
    expect(del.diagnostics).toEqual([])
  })
})

describe('entries, roles, params', () => {
  it('renames an entry, its callers\' entry and on_resume', () => {
    const { files, project } = load()
    const a = applied(files, renameEntry(project, files, 'shared/barter', 'open', 'wares'))
    expect(a.diagnostics).toEqual([])
    expect(JSON.stringify(a.files)).not.toContain('"entry":"open"')
    const b = applied(files, renameEntry(project, files, 'inn/marta_greeting', 'resumed', 'where_were_we'))
    expect(b.diagnostics).toEqual([])
    expect((b.files[convPath('inn/marta_greeting')] as ConversationFile).on_resume).toBe('where_were_we')
    expect(renameEntry(project, files, 'shared/barter', 'start', 'begin').ok).toBe(false)
  })

  it('renames a role in expressions, texts, speakers and callers\' bindings', () => {
    const { files, project } = load()
    const before = JSON.stringify(files[convPath('shared/barter')])
    const uses = (before.match(/merchant/g) ?? []).length - 1          // the title's prose stays
    const r = renameRole(project, files, 'shared/barter', 'merchant', 'seller')
    const a = applied(files, r)
    expect(a.diagnostics).toEqual([])
    const after = JSON.stringify(a.files[convPath('shared/barter')])
    expect(after).toContain('"title":"Barter with any merchant"')
    expect(after.replace('Barter with any merchant', '')).not.toMatch(/\bmerchant\b/)
    expect((after.match(/seller/g) ?? []).length).toBe(uses)
    for (const caller of ['road/bryn_pedlar', 'inn/marta_greeting', 'road/wandering_pedlar']) expect(JSON.stringify(a.files[convPath(caller)])).toContain('"seller":')
  })

  it('renames a role bound by scenarios, and a param', () => {
    const { files, project } = load()
    const a = applied(files, renameRole(project, files, 'inn/cellar_dispute', 'brawler', 'rowdy'))
    expect(a.diagnostics).toEqual([])
    expect((a.files[layoutPath('inn/cellar_dispute')] as LayoutFile).scenarios![0].roles).toHaveProperty('rowdy')
    const p = applied(files, renameParam(project, files, 'shared/barter', 'discount', 'markdown'))
    expect(p.diagnostics).toEqual([])
    expect(JSON.stringify(p.files[convPath('road/bryn_pedlar')])).toContain('"markdown":')
    expect(renameParam(project, files, 'shared/barter', 'discount', 'merchant').ok).toBe(false)
  })
})

describe('nodes', () => {
  it('deletes nodes, clears inbound wires and reports them', () => {
    const { files, project } = load()
    const conv = project.index.conversationByAddress.get('inn/marta_greeting')!
    const hub = conv.file.nodes.find(n => n.type === 'choice')!
    const inbound = conv.file.nodes.filter(n => JSON.stringify(n).includes(`"${hub.uid}"`) && n.uid !== hub.uid).length
    const r = deleteNodes(project, files, 'inn/marta_greeting', [hub.uid])
    expect(r.ok && r.report.filter(x => x.startsWith('cleared')).length).toBeGreaterThanOrEqual(inbound)
    const a = applied(files, r)
    expect(a.diagnostics.every(d => /flow\.missing_next|flow\.unreachable|ref\.unknown_uid|layout/.test(d))).toBe(true)
    expect(a.diagnostics.some(d => d.startsWith('flow.missing_next'))).toBe(true)
    expect(JSON.stringify((a.files[layoutPath('inn/marta_greeting')] as LayoutFile).positions)).not.toContain(hub.uid)
  })

  it('copies nodes and pastes them into another conversation under fresh uids, keeping inner wires', () => {
    const { files, project } = load()
    const conv = project.index.conversationByAddress.get('inn/marta_greeting')!
    const start = conv.file.nodes.find(n => n.uid === conv.file.entries.start)!
    const hub = conv.file.nodes.find(n => n.type === 'choice')!
    const frag = copyNodes(project, files, 'inn/marta_greeting', [start.uid, hub.uid])!
    expect(frag.nodes).toHaveLength(2)
    const gen = uidGenerator(seededRandom(5), new Set([...project.index.nodeByUid.keys(), ...project.index.lineByUid.keys(), ...project.index.rowByUid.keys()]))
    const r = pasteNodes(project, files, 'inn/patron_greeting', frag, { x: 1000, y: 500 }, gen)
    const a = applied(files, r)
    expect(a.diagnostics.some(d => d.startsWith('uid.duplicate'))).toBe(false)
    const pasted = (a.files[convPath('inn/patron_greeting')] as ConversationFile).nodes.slice(-2)
    expect(pasted[0].type === 'line' && pasted[0].next).toBe(pasted[1].uid)
    expect((a.files[layoutPath('inn/patron_greeting')] as LayoutFile).positions![pasted[0].uid]).toEqual({ x: 1000 + frag.positions[start.uid].x, y: 500 + frag.positions[start.uid].y })
    // into the same conversation too
    const same = applied(files, pasteNodes(project, files, 'inn/marta_greeting', frag, { x: 0, y: 900 }, gen))
    expect(same.diagnostics.some(d => d.startsWith('uid.duplicate'))).toBe(false)
  })
})
