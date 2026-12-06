/*
 * extract.test.ts — extract nodes into a new conversation the old one calls:
 * the result validates as before and plays the same lines; what would change
 * meaning is refused with the reasons.
 */

import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildPack } from '../build'
import { extractConversation } from '../extract'
import { formatFiles } from '../format'
import { memoryFs } from '../fs'
import { nodeFs } from '../fs-node'
import { parseJson } from '../json'
import { loadProject } from '../load'
import { MockHost } from '../mock-host'
import { memorySource } from '../pack'
import { Program } from '../program'
import { routesOf } from '../routing'
import { Runtime } from '../runtime'
import type { ConversationFile } from '../types'
import { seededRandom, uidGenerator } from '../uid'
import { validateProject } from '../validate'

const fs = nodeFs(join(__dirname, '../../../examples/wayside.bdf'))
const files = Object.fromEntries(fs.list().map(p => [p, parseJson(fs.read(p)).value]))
const project = loadProject(memoryFs(formatFiles(files)))
const gen = uidGenerator(seededRandom(5), new Set([...project.index.nodeByUid.keys(), ...project.index.lineByUid.keys()]))

/** A chain of `n` content nodes, each entered only from the previous one, ending in a single route out. */
function chain(file: ConversationFile, n: number): string[] | null {
  const preds = new Map<string, string[]>()
  for (const x of file.nodes) for (const r of routesOf(x, '')) if (r.target) preds.set(r.target, [...(preds.get(r.target) ?? []), x.uid])
  for (const a of file.nodes) {
    const out: string[] = [a.uid]
    let cur = a
    while (out.length < n) {
      if (cur.type !== 'line' && cur.type !== 'do') break
      const nx = file.nodes.find(x => x.uid === (cur as { next?: string }).next)
      if (!nx || (nx.type !== 'line' && nx.type !== 'do') || (preds.get(nx.uid)?.length ?? 0) !== 1 || out.includes(nx.uid)) break
      out.push(nx.uid); cur = nx
    }
    if (out.length === n && (cur.type === 'line' || cur.type === 'do') && cur.next && !Object.values(file.entries).some(u => out.slice(1).includes(u))) return out
  }
  return null
}

/** Every line a run prints from start, choosing the first open option. */
function lines(p: ReturnType<typeof loadProject>, address: string, partner?: string): string[] {
  const built = buildPack(p)
  if (!built.ok) throw new Error(built.diagnostics.map(d => d.message).join('\n'))
  const program = new Program(memorySource(built.pack))
  const rt = new Runtime(program, { host: new MockHost(program), seed: 3 })
  const out: string[] = []
  let step = rt.start(address, partner ? { partner } : {})
  for (let i = 0; i < 200 && step.kind !== 'end'; i++) {
    if (step.kind === 'line') { out.push(step.text); step = rt.advance() }
    else if (step.kind === 'options') step = rt.choose(step.options.findIndex(o => !o.locked))
    else if (step.kind === 'command') step = rt.commandDone()
    else step = rt.checkDone()
  }
  return out
}

describe('extract to conversation', () => {
  it('moves a chain into a topic the old conversation calls: clean, and it plays the same lines', () => {
    for (const conv of project.conversations) {
      const ids = chain(conv.file, 2)
      if (!ids || (conv.file.kind ?? 'scene') !== 'scene') continue
      const r = extractConversation(project, files, conv.address, ids, `extracted/${conv.address.replace('/', '_')}`, { kind: 'topic' }, gen)
      if (!r.ok) continue  // a name only the old conversation has: refused (tested below)
      const after = loadProject(memoryFs(formatFiles({ ...files, ...r.changes })))
      expect(validateProject(after).filter(d => d.severity !== 'info').map(d => `${d.code} ${d.file}`), conv.address).toEqual([])
      const partner = conv.file.partner ? [...project.entities.entries].find(([, e]) => `ref:${e.decl.type}` === conv.file.partner)?.[0] : undefined
      expect(lines(after, conv.address, partner), conv.address).toEqual(lines(project, conv.address, partner))
      return
    }
    throw new Error('no extractable chain in Wayside')
  })

  it('refuses a selection with two ways in, an End, or names the new conversation lacks', () => {
    const conv = project.index.conversationByAddress.get('inn/marta_greeting')!
    const hub = conv.file.nodes.find(n => n.type === 'choice')!
    const r = extractConversation(project, files, conv.address, [hub.uid, conv.file.nodes.find(n => n.type === 'end')!.uid], 'x/y', {}, gen)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.report?.length).toBeGreaterThan(0)
    const cellar = project.index.conversationByAddress.get('inn/cellar_dispute')!
    const roleLine = cellar.file.nodes.find(n => n.type === 'line' && n.speaker === 'brawler')
    if (roleLine) {
      const r2 = extractConversation(project, files, cellar.address, [roleLine.uid], 'x/z', {}, gen)
      expect(r2.ok).toBe(false)
    }
  })
})
