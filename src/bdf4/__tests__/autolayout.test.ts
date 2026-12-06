/*
 * autolayout.test.ts — auto-layout never overlaps nodes, whatever their sizes,
 * keeps given positions in placeMissing, and is deterministic; renewUids
 * copies a conversation under fresh uids that still validates.
 */

import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { autoLayout, backEdges, placeMissing, type NodeSize } from '../autolayout'
import { routesOf } from '../routing'
import { renewUids } from '../clone'
import { formatFiles } from '../format'
import { memoryFs } from '../fs'
import { nodeFs } from '../fs-node'
import { loadProject } from '../load'
import type { ConversationFile, Position } from '../types'
import { seededRandom, uidGenerator } from '../uid'
import { validateProject } from '../validate'

const project = loadProject(nodeFs(join(__dirname, '../../../examples/wayside.bdf')))

/** A size per node that varies a lot: wide and tall nodes next to small ones. */
function sizes(conv: ConversationFile, seed: number): (uid: string) => NodeSize {
  const r = seededRandom(seed)
  const m = new Map(conv.nodes.map(n => [n.uid, { w: 200 + Math.floor(r() * 160), h: 60 + Math.floor(r() * 400) }]))
  return u => m.get(u)!
}

function overlaps(pos: Record<string, Position>, size: (u: string) => NodeSize): string[] {
  const ids = Object.keys(pos)
  const out: string[] = []
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
    const a = pos[ids[i]], b = pos[ids[j]], sa = size(ids[i]), sb = size(ids[j])
    if (a.x < b.x + sb.w && b.x < a.x + sa.w && a.y < b.y + sb.h && b.y < a.y + sa.h) out.push(`${ids[i]} × ${ids[j]}`)
  }
  return out
}

/** A random graph of n nodes: lines, choices with several options, some cycles, some islands. */
function randomConversation(n: number, seed: number): ConversationFile {
  const r = seededRandom(seed)
  const gen = uidGenerator(r)
  const uids = Array.from({ length: n }, () => gen('n'))
  const pick = () => uids[Math.floor(r() * n)]
  return {
    format: 'bdf', version: '0.4', uid: gen('c'), entries: { start: uids[0] },
    nodes: uids.map((uid, i) => (i % 4 === 1
      ? { uid, type: 'choice', options: Array.from({ length: 1 + Math.floor(r() * 5) }, () => ({ uid: gen('l'), text: 'x', next: pick() })) }
      : r() < 0.1 ? { uid, type: 'end' } : { uid, type: 'line', speaker: 'a', variants: [{ uid: gen('l'), text: 'x' }], next: i + 1 < n && r() < 0.8 ? uids[i + 1] : pick() })),
  }
}

describe('autoLayout', () => {
  it('places every node of every Wayside conversation without overlaps, left to right from start', () => {
    for (const conv of project.conversations) {
      for (const seed of [1, 2, 3]) {
        const size = sizes(conv.file, seed)
        const pos = autoLayout(conv.file, size, { portY: (_, i) => 20 + i * 24, inputY: 16 })
        expect(Object.keys(pos).sort(), conv.address).toEqual(conv.file.nodes.map(n => n.uid).sort())
        expect(overlaps(pos, size), conv.address).toEqual([])
        const start = pos[conv.file.entries.start]
        for (const p of Object.values(pos)) expect(p.x).toBeGreaterThanOrEqual(start.x)
      }
    }
  })

  it('has no overlaps on random graphs of up to 300 nodes, and is deterministic', () => {
    for (const [n, seed] of [[12, 1], [80, 2], [300, 3]]) {
      const conv = randomConversation(n, seed)
      const size = sizes(conv, seed)
      const pos = autoLayout(conv, size, { portY: (_, i) => 20 + i * 24, inputY: 16 })
      expect(Object.keys(pos)).toHaveLength(n)
      expect(overlaps(pos, size)).toEqual([])
      expect(autoLayout(conv, size, { portY: (_, i) => 20 + i * 24, inputY: 16 })).toEqual(pos)
    }
  })

  it('leaves return edges out: every other wire runs left to right, and a hub fans out to the right', () => {
    for (const conv of [...project.conversations.map(c => c.file), randomConversation(80, 7), randomConversation(300, 8)]) {
      const size = sizes(conv, 3)
      const pos = autoLayout(conv, size, { portY: (_, i) => 20 + i * 24, inputY: 16 })
      const back = new Set(backEdges(conv).map(e => `${e.from}>${e.route}`))
      for (const n of conv.nodes) {
        routesOf(n, '').forEach((r, i) => {
          if (r.target === undefined || !pos[r.target] || r.target === n.uid || back.has(`${n.uid}>${i}`)) return
          if (pos[r.target].y < Object.values(pos).reduce((m, p) => Math.min(m, p.y), Infinity)) return
          // a forward wire may only point left when it crosses into another island (a band placed earlier)
          if (pos[r.target].x <= pos[n.uid].x) expect(pos[r.target].y + size(r.target).h <= pos[n.uid].y || pos[r.target].y >= pos[n.uid].y + size(n.uid).h, `${n.uid}>${i}`).toBe(true)
        })
      }
    }
    // marta's hub: its branches return to it; those are exactly the back edges into the Choice
    const marta = project.index.conversationByAddress.get('inn/marta_greeting')!.file
    const hub = marta.nodes.find(n => n.type === 'choice')!
    const into = backEdges(marta).filter(e => e.to === hub.uid)
    expect(into.length).toBeGreaterThan(2)
    const pos = autoLayout(marta, () => ({ w: 280, h: 120 }))
    for (const o of hub.options) if ('next' in o && o.next) expect(pos[o.next].x).toBeGreaterThan(pos[hub.uid].x)
  })

  it('backEdges breaks every cycle: without them the graph is acyclic', () => {
    for (const conv of [...project.conversations.map(c => c.file), randomConversation(300, 9)]) {
      const back = new Set(backEdges(conv).map(e => `${e.from}>${e.route}`))
      const present = new Set(conv.nodes.map(n => n.uid))
      const next = new Map(conv.nodes.map(n => [n.uid, routesOf(n, '').flatMap((r, i) => (r.target && present.has(r.target) && r.target !== n.uid && !back.has(`${n.uid}>${i}`) ? [r.target] : []))]))
      const state = new Map<string, number>()
      const visit = (u: string): boolean => { if (state.get(u) === 1) return false; if (state.get(u) === 2) return true; state.set(u, 1); for (const v of next.get(u)!) if (!visit(v)) return false; state.set(u, 2); return true }
      for (const n of conv.nodes) expect(visit(n.uid)).toBe(true)
    }
  })

  it('placeMissing keeps placed nodes, places the rest beside their predecessors without overlaps', () => {
    for (const [n, seed] of [[40, 4], [300, 5]]) {
      const conv = randomConversation(n, seed)
      const size = sizes(conv, seed)
      const full = autoLayout(conv, size)
      const placed = Object.fromEntries(Object.entries(full).filter((_, i) => i % 3 !== 0))
      const added = placeMissing(conv, placed, size)
      expect(Object.keys(added).sort()).toEqual(conv.nodes.map(x => x.uid).filter(u => !placed[u]).sort())
      for (const u of Object.keys(placed)) expect(added[u]).toBeUndefined()
      expect(overlaps({ ...placed, ...added }, size)).toEqual([])
    }
  })
})

describe('renewUids', () => {
  it('copies every Wayside conversation under fresh uids; the copies validate like the originals', () => {
    const gen = uidGenerator(seededRandom(9))
    const files: Record<string, unknown> = {}
    for (const f of project.files.values()) files[f.path] = f.raw
    for (const conv of project.conversations) {
      const { file, layout, uids } = renewUids(conv.file, conv.layout, gen)
      expect(file.uid).not.toBe(conv.file.uid)
      expect(uids.size).toBeGreaterThan(conv.file.nodes.length)
      const text = JSON.stringify(file)
      for (const old of uids.keys()) expect(text.includes(old), `${conv.address} still names ${old}`).toBe(false)
      files[`dialogue/copy/${conv.address}.conv.json`] = file
      if (layout) files[`dialogue/copy/${conv.address}.layout.json`] = layout
    }
    const copied = loadProject(memoryFs(formatFiles(files)))
    // the copies call the originals (addresses are not uids), so they validate as cleanly: same codes per conversation
    const codes = (file: string) => validateProject(copied).filter(d => d.file === file).map(d => d.code)
    for (const conv of project.conversations) expect(codes(`dialogue/copy/${conv.address}.conv.json`), conv.address).toEqual(codes(conv.path))
  })
})
