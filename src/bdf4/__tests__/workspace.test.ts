/*
 * workspace.test.ts — incremental refresh equals a full load and validation.
 *
 * After every edit a Workspace's diagnostics must be exactly what
 * validateProject(loadProject(…)) returns for the same files, and its index
 * must hold the same entries. Edits come from two sources: hand-written ones
 * on Wayside (each kind of refresh: layout, conversation, callers, uid
 * references, project-wide) and every negative fixture, applied file by file
 * onto the base fixture and then reverted — so every diagnostic code is
 * produced and withdrawn incrementally at least once.
 */

import { describe, expect, it } from 'vitest'
import type { ConversationFile, LayoutFile } from '../types'
import { Workspace } from '../workspace'
import { buildCase, NEGATIVE_CASES } from './negative-cases'
import { canonical, expectSame, readAll } from './workspace-helpers'

describe('Workspace', () => {
  it('loads like loadProject + validateProject', () => {
    const texts = readAll()
    expectSame(new Workspace(texts), texts, 'wayside')
  })

  it('a layout edit re-checks only that conversation\'s layout, and stays equal to a full recompute', () => {
    const texts = readAll()
    const ws = new Workspace(texts)
    const path = 'dialogue/inn/marta_greeting.layout.json'
    const layout = JSON.parse(texts[path]) as LayoutFile
    layout.positions!['n_g096tvs85b'] = { x: 13, y: 21 }
    layout.positions!['n_zzzzzzzzzz'] = { x: 1, y: 1 }                // a stale uid: a warning appears
    texts[path] = canonical(texts, path, layout, 'layout')
    const r = ws.set(path, texts[path])
    expect(r).toMatchObject({ scope: 'layout', revalidated: ['inn/marta_greeting'] })
    expectSame(ws, texts, 'layout edit')
    expect(ws.diagnostics.some(d => d.code === 'layout.unknown_uid')).toBe(true)
  })

  it('a text edit re-checks one conversation; a surface edit its callers; a uid change whoever names it', () => {
    const texts = readAll()
    const ws = new Workspace(texts)
    const edit = (path: string, f: (c: ConversationFile) => void) => {
      const c = JSON.parse(texts[path]) as ConversationFile
      f(c)
      texts[path] = canonical(texts, path, c, 'conversation')
      return ws.set(path, texts[path])
    }
    // retype a line: only itself
    const r1 = edit('dialogue/inn/room_for_night.conv.json', c => {
      const n = c.nodes.find(x => x.type === 'line')!
      if (n.type === 'line') n.variants[0].text = 'A new line of text, {pc.name}.'
    })
    expect(r1).toMatchObject({ scope: 'conversation', revalidated: ['inn/room_for_night'] })
    expectSame(ws, texts, 'retype')

    // change a param: a surface change, so the callers are re-checked (and break: binding errors appear)
    const r2 = edit('dialogue/inn/room_for_night.conv.json', c => { c.params = { ...c.params, extra: { type: 'int' } } })
    expect(r2.revalidated).toContain('inn/marta_greeting')
    expectSame(ws, texts, 'surface')
    expect(ws.diagnostics.some(d => d.code === 'binding.missing' && d.file === 'dialogue/inn/marta_greeting.conv.json')).toBe(true)

    // remove a line another conversation's seen() names: that one gets ref.unknown_uid
    edit('dialogue/inn/room_for_night.conv.json', c => {
      const n = c.nodes.find(x => x.type === 'line')!
      if (n.type === 'line') n.variants[0].when = 'seen(l_pcg5trpnv1)'
    })
    expectSame(ws, texts, 'seen() of another conversation\'s line')
    const ix = ws.project.index
    const owner = (uid: string) => (ix.lineByUid.get(uid) ?? ix.nodeByUid.get(uid))?.conversation
    const [uid] = [...ix.uidRefs.entries()].find(([u, refs]) => owner(u) && refs.some(r => r.conversation && r.conversation !== owner(u)!.address))!
    const home = owner(uid)!
    const namedBy = ix.uidRefs.get(uid)!.map(r => r.conversation).filter(a => a && a !== home.address)
    const r3 = edit(home.path, c => {
      for (const n of c.nodes) {
        if (n.type === 'line') n.variants = n.variants.filter(v => v.uid !== uid)
        if (n.type === 'choice') n.options = n.options.filter(o => o.uid !== uid)
      }
    })
    for (const a of namedBy) expect(r3.revalidated).toContain(a)
    expectSame(ws, texts, 'uid removed')
    expect(ws.diagnostics.some(d => d.code === 'ref.unknown_uid')).toBe(true)

    // a duplicate uid: falls back to a full refresh, still equal
    edit('dialogue/inn/patron_greeting.conv.json', c => { c.nodes[0].uid = 'n_g096tvs85b' })
    expectSame(ws, texts, 'duplicate uid')
    edit('dialogue/inn/patron_greeting.conv.json', c => { c.nodes[0].uid = 'n_aaaaaaaaaa' })
    expectSame(ws, texts, 'duplicate resolved')

    // broken JSON, then fixed
    const good = texts['dialogue/road/bryn_farewell.conv.json']
    texts['dialogue/road/bryn_farewell.conv.json'] = good.slice(0, 200)
    ws.set('dialogue/road/bryn_farewell.conv.json', texts['dialogue/road/bryn_farewell.conv.json'])
    expectSame(ws, texts, 'broken json')
    texts['dialogue/road/bryn_farewell.conv.json'] = good
    ws.set('dialogue/road/bryn_farewell.conv.json', good)
    expectSame(ws, texts, 'fixed json')
  })

  it('schema edits, deletions and parsed values', () => {
    const texts = readAll()
    const ws = new Workspace(texts)
    const schema = JSON.parse(texts['schema/core.schema.json'])
    delete schema.variables['stats.wits']
    texts['schema/core.schema.json'] = canonical(texts, 'schema/core.schema.json', schema, 'schema')
    expect(ws.set('schema/core.schema.json', texts['schema/core.schema.json']).scope).toBe('project')
    expectSame(ws, texts, 'schema edit')

    delete texts['dialogue/shared/common_topics.conv.json']
    ws.set('dialogue/shared/common_topics.conv.json', null)
    expectSame(ws, texts, 'deleted conversation')

    // the editor's way: parsed objects, whose text is the canonical writer's
    const path = 'dialogue/inn/ledger_quest.conv.json'
    const value = JSON.parse(texts[path]) as ConversationFile
    value.title = 'Edited as an object'
    ws.set(path, { value })
    texts[path] = canonical(texts, path, value, 'conversation')
    expectSame(ws, texts, 'value input')
    expect(ws.textOf(path)).toBe(texts[path])
  })

  it('every negative fixture, applied file by file onto the base fixture and reverted, matches a full recompute', () => {
    const base = buildCase(NEGATIVE_CASES.find(c => c.folder === 'base')!)
    const ws = new Workspace(base)
    let texts = { ...base }
    for (const c of NEGATIVE_CASES) {
      const target = buildCase(c)
      const paths = [...new Set([...Object.keys(texts), ...Object.keys(target)])].sort()
      for (const p of paths) {
        if (texts[p] === target[p]) continue
        ws.set(p, target[p] ?? null)
        if (target[p] === undefined) delete texts[p]
        else texts[p] = target[p]
      }
      expectSame(ws, texts, c.folder)
      for (const p of paths) {
        if (texts[p] === base[p]) continue
        ws.set(p, base[p] ?? null)
      }
      texts = { ...base }
      expectSame(ws, texts, `${c.folder} reverted`)
    }
  })
})
