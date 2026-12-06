/*
 * build.test.ts — the JSON pack: refusal on errors, determinism, contents.
 */

import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildPack } from '../build'
import { memoryFs } from '../fs'
import { nodeFs } from '../fs-node'
import { loadProject } from '../load'
import { filesSource, memorySource, packJson, writePack, type PackSource } from '../pack'
import { Program } from '../program'
import { sha256 } from '../sha256'
import { end, line, n, testFiles } from './helpers'

const WAYSIDE = join(__dirname, '../../../examples/wayside.bdf')

describe('buildPack', () => {
  it('refuses a project with error diagnostics and returns them', () => {
    const files = testFiles({ convs: { main: { nodes: [line('a', 'Hi {nobody}.', { next: n('e') }), end('e')] } } })
    const r = buildPack(loadProject(memoryFs(files)))
    expect(r.ok).toBe(false)
    expect(!r.ok && r.diagnostics.map(d => d.code)).toEqual(['name.unknown'])
  })

  it('is deterministic: the same project gives byte-identical files', () => {
    const fs = nodeFs(WAYSIDE)
    const a = buildPack(loadProject(fs))
    const b = buildPack(loadProject(memoryFs(Object.fromEntries(fs.list().map(p => [p, fs.read(p)])))))
    expect(a.ok && b.ok).toBe(true)
    if (a.ok && b.ok) expect(writePack(a.pack)).toEqual(writePack(b.pack))
  })

  it('carries what the runtime needs and nothing the editor owns', () => {
    const r = buildPack(loadProject(nodeFs(WAYSIDE)))
    if (!r.ok) throw new Error('Wayside must build')
    const files = writePack(r.pack)
    const chunks = Object.entries(files).filter(([p]) => p.startsWith('chunks/')).map(([, t]) => t).join('')
    for (const key of ['"note"', '"text"', '"context"', '"doc"', '"positions"', '"scenarios"', '"title"']) expect(chunks).not.toContain(key)
    expect(files['index.json']).not.toContain('"doc"')
    expect(files['index.json']).toContain('"mock"')
    const strings = JSON.parse(files['strings/en/c_qbrgxhm3fq.json']) as Record<string, string>
    expect(strings.l_pcg5trpnv1).toBe("Rain's coming off you in sheets. Sit before you flood my floor.")
    expect(r.pack.index.conversations['inn/marta_greeting']).toBe('c_qbrgxhm3fq')
    expect(r.pack.index.uids.n_j5scyvzeqb).toBe('c_qbrgxhm3fq')
    expect(r.pack.index.dispatch.talk.map(d => d.conversation)).toEqual(['c_qbrgxhm3fq', 'c_zm8sdpyza5', 'c_5m9pezretd'])
    expect(r.pack.chunks.c_qbrgxhm3fq.partner).toBe('Character')
  })

  it('reads back from its files, and the content hash is SHA-256 of index.json', () => {
    const r = buildPack(loadProject(nodeFs(WAYSIDE)))
    if (!r.ok) throw new Error('Wayside must build')
    const files = writePack(r.pack)
    const fromFiles = new Program(filesSource(files) as PackSource)
    const fromMemory = new Program(memorySource(r.pack))
    expect(fromFiles.contentHash).toBe(fromMemory.contentHash)
    expect(fromFiles.contentHash).toBe(sha256(files['index.json']))
    expect(packJson(r.pack.index)).toBe(files['index.json'])
    expect(filesSource({})).toEqual({ error: 'the pack has no index.json' })
  })

  it('sha256 matches the standard test vectors', () => {
    expect(sha256('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
    expect(sha256('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    expect(sha256('a'.repeat(1000))).toBe('41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3')
    for (const t of ['Grüße — ✓', 'x'.repeat(55), 'x'.repeat(56), 'x'.repeat(64)]) expect(sha256(t)).toBe(createHash('sha256').update(t, 'utf8').digest('hex'))
  })
})
