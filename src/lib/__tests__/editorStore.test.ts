import { describe, it, expect, beforeEach } from 'vitest'
import { useProjectStore, autoConnectOrigin, slotRightOf } from '@/store/projectStore'
import { useSelectionStore } from '@/store/selectionStore'
import { autoLayoutConversation } from '@/lib/layout'
import { useHistoryStore } from '@/store/historyStore'
import { validate } from '@/lib/validate'
import { demoFiles } from './fixtures'

/*
 * Store-level behaviour that has no DOM dependency: driven straight through
 * useProjectStore. Fixture: demo_001's Branch main:1005 has one case
 * (link 5, `flag.has_pass == true` → main:1006) and a default (link 6 → main:1007).
 */

const BRANCH = 'main:1005'
const CASE_ID = 5
const S = () => useProjectStore.getState()
const linksFrom = (k: string) => {
  const [module, id] = [k.slice(0, k.lastIndexOf(':')), Number(k.slice(k.lastIndexOf(':') + 1))]
  return S().model!.links.filter(l => l.origin_module === module && l.origin_entry_id === id)
}
const caseLink = () => S().model!.links.find(l => l.id === CASE_ID)!

beforeEach(() => { S().loadProject(demoFiles()) })

describe('Branch cases survive copy / paste / duplicate', () => {
  it('duplicating a lone Branch keeps its case as a detached port, drops the default wire', () => {
    const [dup] = S().duplicateEntries([BRANCH])
    const outs = linksFrom(dup)
    expect(outs).toHaveLength(1)
    expect(outs[0].condition).toBe('flag.has_pass == true')
    expect(outs[0].detached).toBe(true)
    expect(outs[0].branch).not.toBe('default')
    // fresh, project-unique link id
    expect(S().model!.links.filter(l => l.id === outs[0].id)).toHaveLength(1)
  })

  it('copy → paste into another conversation keeps the case detached', () => {
    S().copyEntries([BRANCH])
    const [pasted] = S().pasteEntries('main:1012')
    expect(S().model!.entries[pasted].conversation_id).toBe(1012)
    const outs = linksFrom(pasted)
    expect(outs.map(l => [l.condition, l.detached, l.origin_conversation_id])).toEqual([['flag.has_pass == true', true, 1012]])
  })

  it('a case whose target IS in the copy stays wired to the cloned target', () => {
    const [dupBranch, dupTarget] = S().duplicateEntries([BRANCH, 'main:1006'])
    const c = linksFrom(dupBranch).find(l => l.branch !== 'default')!
    expect(c.detached).toBeUndefined()
    expect(`${c.destination_module}:${c.destination_entry_id}`).toBe(dupTarget)
  })

  it('detached cases are not dangling-link errors', () => {
    S().duplicateEntries([BRANCH])
    const errs = validate(S().model!).filter(p => p.severity === 'error' && p.message.includes('does not resolve'))
    expect(errs).toEqual([])
  })

  it('a cloned check points at the cloned outcome wires', () => {
    const conv = S().createConversation('main', 'checks')!
    const chk = S().createEntry(conv, 'choice', { x: 0, y: 0 }, 'skill_check')!
    const tgt = S().createEntry(conv, 'say', { x: 300, y: 0 })!
    const succId = S().createLink(chk, tgt, 'success')!
    expect(S().model!.entries[chk].check!.on_success).toBe(succId)
    const [dupCheck] = S().duplicateEntries([chk, tgt])
    const c = S().model!.entries[dupCheck].check!
    expect(c.on_success).not.toBe(succId)
    expect(linksFrom(dupCheck).map(l => l.id)).toEqual([c.on_success])
  })
})

describe('re-wiring never loses a Branch case', () => {
  it('drawing a new wire into the case target (single input) detaches the case, keeps its condition', () => {
    // main:1007 is the default's target; wire it into the case target 1006
    S().createLink('main:1007', 'main:1006', 'out')
    expect(caseLink()).toBeDefined()
    expect(caseLink().detached).toBe(true)
    expect(caseLink().condition).toBe('flag.has_pass == true')
  })

  it('reconnecting another wire onto the case target detaches the case', () => {
    const other = S().model!.links.find(l => l.origin_entry_id !== 1005 && !S().model!.entries[`${l.origin_module}:${l.origin_entry_id}`]?.check
      && S().model!.entries[`${l.origin_module}:${l.origin_entry_id}`]?.role !== 'branch')!
    S().reconnectLink(other.id, 'main:1006')
    expect(caseLink().detached).toBe(true)
  })

  it('deleting the case target keeps the case (detached)', () => {
    S().deleteEntries(['main:1006'])
    expect(caseLink().detached).toBe(true)
    expect(linksFrom(BRANCH).filter(l => l.branch !== 'default')).toHaveLength(1)
  })

  it('dragging the case wire off (disconnect) detaches; rewiring re-attaches', () => {
    S().reconnectLink(CASE_ID, null)
    expect(caseLink().detached).toBe(true)
    S().createLink(BRANCH, 'main:1007', `L${CASE_ID}`)
    expect(caseLink().detached).toBeUndefined()
    expect(caseLink().destination_entry_id).toBe(1007)
  })

  it('explicit deleteLink removes the case', () => {
    S().deleteLink(CASE_ID)
    expect(S().model!.links.some(l => l.id === CASE_ID)).toBe(false)
  })

  it('each re-wire is a single undo step', () => {
    const n = useHistoryStore.getState().past.length
    S().createLink('main:1007', 'main:1006', 'out')
    expect(useHistoryStore.getState().past.length).toBe(n + 1)
    S().undo()
    expect(caseLink().detached).toBeUndefined()
  })
})

describe('auto-connect on create', () => {
  const freshConv = () => {
    const conv = S().createConversation('main', 'auto')!
    const root = Object.values(S().model!.entries).find(e => e.conversation_id === Number(conv.split(':')[1]))!
    return { conv, rootKey: `${root.module}:${root.id}` }
  }

  it('wires a selected Say into the new node, as one undo step', () => {
    const { conv, rootKey } = freshConv()
    useSelectionStore.getState().select(rootKey)
    const from = autoConnectOrigin(conv)
    expect(from).toBe(rootKey)
    const n = useHistoryStore.getState().past.length
    const k = S().createEntry(conv, 'choice', slotRightOf(rootKey)!, 'ask', from)!
    expect(useHistoryStore.getState().past.length).toBe(n + 1)
    const outs = linksFrom(rootKey)
    expect(outs.map(l => `${l.destination_module}:${l.destination_entry_id}`)).toEqual([k])
    S().undo()
    expect(S().model!.entries[k]).toBeUndefined()
    expect(linksFrom(rootKey)).toEqual([])
  })

  it('palette slot sits right of the origin and steps down past siblings', () => {
    const { conv, rootKey } = freshConv()
    const o = S().positions[rootKey]
    const a = S().createEntry(conv, 'choice', slotRightOf(rootKey)!, 'ask', rootKey)!
    const b = S().createEntry(conv, 'choice', slotRightOf(rootKey)!, 'ask', rootKey)!
    expect(S().positions[a].x).toBeGreaterThan(o.x)
    expect(S().positions[a].y).toBe(o.y)
    expect(S().positions[b].y).toBeGreaterThan(S().positions[a].y)
    expect(linksFrom(rootKey)).toHaveLength(2)
  })

  it('ambiguous selections do not connect', () => {
    const { conv, rootKey } = freshConv()
    const other = S().createEntry(conv, 'say', { x: 0, y: 0 })!
    useSelectionStore.getState().selectMany([rootKey, other])
    expect(autoConnectOrigin(conv)).toBeNull()                      // two selected
    const chk = S().createEntry(conv, 'choice', { x: 0, y: 0 }, 'skill_check')!
    useSelectionStore.getState().select(chk)
    expect(autoConnectOrigin(conv)).toBeNull()                      // success vs failure
    S().updateEntryMeta(other, { ends_conversation: true })
    useSelectionStore.getState().select(other)
    expect(autoConnectOrigin(conv)).toBeNull()                      // terminal
    useSelectionStore.getState().select(rootKey)
    expect(autoConnectOrigin('main:1012')).toBeNull()               // other conversation
  })

  it('a selected Branch connects through its spare port as a new case', () => {
    useSelectionStore.getState().select(BRANCH)
    const from = autoConnectOrigin('main:100')
    expect(from).toBe(BRANCH)
    const before = linksFrom(BRANCH).length
    S().createEntry('main:100', 'say', { x: 0, y: 0 }, 'say', from)
    const outs = linksFrom(BRANCH)
    expect(outs).toHaveLength(before + 1)
    expect(outs[outs.length - 1].branch).toBeUndefined()            // a case, not the default
  })
})

describe('auto-layout', () => {
  it('lays every node of the conversation out, no two on the same spot', () => {
    const laid = autoLayoutConversation(S().model!, 'main:100')
    const members = Object.values(S().model!.entries).filter(e => e.module === 'main' && e.conversation_id === 100)
    expect(Object.keys(laid)).toHaveLength(members.length)
    const spots = new Set(Object.values(laid).map(p => `${p.x},${p.y}`))
    expect(spots.size).toBe(members.length)
  })

  it('stacks rows by measured height', () => {
    const m = S().model!
    const tall = Object.fromEntries(Object.keys(m.entries).map(k => [k, 400]))
    const laid = autoLayoutConversation(m, 'main:100', tall)
    const byCol = new Map<number, number[]>()
    for (const p of Object.values(laid)) byCol.set(p.x, [...(byCol.get(p.x) ?? []), p.y])
    for (const ys of byCol.values()) {
      ys.sort((a, b) => a - b)
      for (let i = 1; i < ys.length; i++) expect(ys[i] - ys[i - 1]).toBeGreaterThanOrEqual(400)
    }
  })

  it('store action keeps the root in place and is one undo step', () => {
    const rootKey = 'main:' + S().model!.conversations['main:100'].root_entry_id
    const before = { ...S().positions[rootKey] }
    const n = useHistoryStore.getState().past.length
    S().autoLayout('main:100')
    expect(S().positions[rootKey]).toEqual(before)
    expect(useHistoryStore.getState().past.length).toBe(n + 1)
  })
})
