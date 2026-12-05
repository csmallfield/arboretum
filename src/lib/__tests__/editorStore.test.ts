import { describe, it, expect, beforeEach } from 'vitest'
import { useProjectStore } from '@/store/projectStore'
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
