import { describe, it, expect } from 'vitest'
import { migrateNodeKinds, TEMPLATE_1_KINDS, resolveNodeKinds, kindById } from '@/lib/nodeKinds'
import type { NodeKind } from '@/lib/nodeKinds'
import { useProjectStore } from '@/store/projectStore'
import { demoFiles } from './fixtures'

describe('node archetypes', () => {
  it('built-in defaults: Check label, Branch rose, distinct swatches, Event end/root/multi-input', () => {
    const check = kindById(TEMPLATE_1_KINDS, 'skill_check')!
    const branch = kindById(TEMPLATE_1_KINDS, 'branch')!
    const event = kindById(TEMPLATE_1_KINDS, 'event')!
    expect(check.label).toBe('Check')
    expect(branch.swatch).toBe('rose')
    expect(check.swatch).not.toBe(branch.swatch)
    expect(event.fields).toEqual(expect.arrayContaining(['ends', 'root', 'multiInput']))
    expect(TEMPLATE_1_KINDS.some(k => (k.group as string) === 'Organize')).toBe(false)
  })

  it('migrateNodeKinds drops Group, renames the old default label, separates Check from Branch', () => {
    const old = [
      { id: 'skill_check', label: 'Skill Check', role: 'choice', group: 'Content', swatch: 'rose', hint: '', fields: ['check'] },
      { id: 'branch', label: 'Branch', role: 'branch', group: 'Flow', swatch: 'gold', hint: '', fields: [] },
      { id: 'group', label: 'Group', role: 'say', group: 'Organize', swatch: 'sky', hint: '', fields: ['text'], isGroup: true },
      { id: 'note', label: 'Note', role: 'say', group: 'Organize', swatch: 'fog', hint: '', fields: ['text'] },
    ] as unknown as NodeKind[]
    const out = migrateNodeKinds(old)
    expect(out.map(k => k.id)).toEqual(['skill_check', 'branch', 'note'])
    expect(kindById(out, 'skill_check')).toMatchObject({ label: 'Check', swatch: 'coral' })
    expect(kindById(out, 'branch')!.swatch).toBe('rose')
    expect(kindById(out, 'note')!.group).toBe('Flow')
    expect(old[0].label).toBe('Skill Check')   // pure
  })

  it('leaves customised values alone', () => {
    const custom = [
      { id: 'skill_check', label: 'Roll', role: 'choice', group: 'Content', swatch: 'violet', hint: '', fields: [] },
      { id: 'branch', label: 'Router', role: 'branch', group: 'Flow', swatch: 'teal', hint: '', fields: [] },
    ] as NodeKind[]
    expect(migrateNodeKinds(custom)).toEqual(custom)
  })

  it('loading a project with a forked template applies the migration', () => {
    useProjectStore.getState().loadProject(demoFiles())
    const kinds = resolveNodeKinds(useProjectStore.getState().model!)
    expect(kinds.some(k => k.id === 'group')).toBe(false)
    expect(kindById(kinds, 'skill_check')).toMatchObject({ label: 'Check', swatch: 'coral' })
  })
})
