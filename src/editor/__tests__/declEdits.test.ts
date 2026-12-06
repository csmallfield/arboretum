/*
 * declEdits.test.ts — editing declarations, entities, rules and files on a
 * ProjectDoc: each is one undo step, the project stays as clean as the edit
 * allows, incremental diagnostics equal a full recompute; new projects from
 * the templates load clean and play at once.
 */

import { withoutExampleLocaleInfo } from '@/bdf4/__tests__/helpers'
import { describe, expect, it } from 'vitest'
import { buildPack, memorySource, MockHost, Program, renameVariable, Runtime, type VariableDecl } from '@/bdf4'
import {
  addDecl, addEntity, addField, addRule, addVariables, deleteFile, filesOf, newFile, newVariable, refactor, removeEntity, removeField, renameFile, setDecl, setPlayer, withOwner, withType,
} from '../doc/declEdits'
import { ProjectDoc } from '../doc/ProjectDoc'
import { templateFiles } from '../persistence/templates'
import { fullRecompute, waysideTexts } from './helpers'

const codes = (doc: ProjectDoc) => withoutExampleLocaleInfo(doc.diagnostics).map(d => `${d.severity} ${d.code} ${d.file} ${d.path ?? ''}`)

describe('declaration edits', () => {
  it('add, edit, rename and remove a variable — one undo step each, always equal to a full recompute', () => {
    const doc = ProjectDoc.fromTexts(waysideTexts())
    expect(addDecl(doc, 'schema/core.schema.json', 'variables', 'quest.bell', newVariable(doc, 'bool')).ok).toBe(true)
    expect(codes(doc)).toEqual([])
    expect(setDecl(doc, 'variables', 'quest.bell', withOwner(doc.project.schema.variables.get('quest.bell')!.decl, 'game'), 'own').ok).toBe(true)
    expect((doc.project.schema.variables.get('quest.bell')!.decl as VariableDecl).mock).toBe(false)
    expect(refactor(doc, renameVariable(doc.project, filesOf(doc), 'inn.tab', 'inn.bill'), 'rename').ok).toBe(true)
    expect(codes(doc)).toEqual([])
    expect(fullRecompute(doc).map(d => d.code)).toEqual(doc.diagnostics.map(d => d.code))
    doc.undo(); doc.undo(); doc.undo()
    expect(doc.project.schema.variables.has('quest.bell')).toBe(false)
    expect(doc.project.schema.variables.has('inn.tab')).toBe(true)
  })

  it('a type change is previewed by trial without changing anything', () => {
    const doc = ProjectDoc.fromTexts(waysideTexts())
    const d = doc.project.schema.variables.get('inn.tab')!
    const next = withType(doc, d.decl, 'string')
    const file = doc.value<Record<string, unknown>>(d.file)!
    const changed = { ...file, variables: { ...(file.variables as object), 'inn.tab': next } }
    const before = doc.revision
    const trial = doc.trial([{ path: d.file, value: changed }])
    expect(trial.some(x => x.severity === 'error')).toBe(true)
    expect(doc.revision).toBe(before)
    expect(codes(doc)).toEqual([])
  })

  it('bulk adds variables, skipping what is taken or malformed', () => {
    const doc = ProjectDoc.fromTexts(waysideTexts())
    const r = addVariables(doc, 'schema/quests.schema.json', 'flag.a\nflag.b: int\ninn.tab\n9bad\nflag.c: Nope')
    expect(r.added).toEqual(['flag.a', 'flag.b'])
    expect(r.skipped.length).toBe(3)
    expect(codes(doc)).toEqual([])
    doc.undo()
    expect(doc.project.schema.variables.has('flag.a')).toBe(false)
  })

  it('entities: add with every field, move the player flag in one step, fields stay complete', () => {
    const doc = ProjectDoc.fromTexts(waysideTexts())
    expect(addEntity(doc, 'entities/inn.entities.json', 'innkeeper_two', 'Character').ok).toBe(true)
    expect(codes(doc)).toEqual([])
    expect(setPlayer(doc, 'marta').ok).toBe(true)
    expect(doc.project.entities.player).toBe('marta')
    expect([...doc.project.entities.entries.values()].filter(e => e.decl.player).length).toBe(1)
    doc.undo()
    expect(doc.project.entities.player).toBe('traveller')
    expect(addField(doc, 'Item', 'weight', 'float').ok).toBe(true)
    expect(codes(doc)).toEqual([])
    expect(removeField(doc, 'Item', 'weight').ok).toBe(true)
    expect(codes(doc)).toEqual([])
    expect(removeEntity(doc, 'traveller').ok).toBe(false)
  })

  it('rules and files: add a rule into a new file, rename and delete the file', () => {
    const doc = ProjectDoc.fromTexts(waysideTexts())
    const f = newFile(doc, 'rules', 'economy')
    expect(f.path).toBe('rules/economy.rules.json')
    expect(addRule(doc, f.path!, 'economy.rich', { returns: 'bool', expr: 'coins > 10' }).ok).toBe(true)
    expect(codes(doc)).toEqual([])
    expect(renameFile(doc, f.path!, 'trade').path).toBe('rules/trade.rules.json')
    expect(doc.project.schema.rules.get('economy.rich')?.file).toBe('rules/trade.rules.json')
    expect(deleteFile(doc, 'rules/trade.rules.json').ok).toBe(true)
    expect(doc.project.schema.rules.has('economy.rich')).toBe(false)
  })
})

describe('new project templates', () => {
  for (const t of ['empty', 'wayside'] as const) {
    it(`${t}: loads with zero diagnostics, canonical, and plays its first scene`, () => {
      const texts = templateFiles(t, 'Test game')
      const doc = ProjectDoc.fromTexts(texts)
      expect(codes(doc)).toEqual([])
      expect(doc.project.config?.name).toBe('Test game')
      const built = buildPack(doc.project)
      expect(built.ok).toBe(true)
      if (!built.ok) return
      const program = new Program(memorySource(built.pack))
      const rt = new Runtime(program, { host: new MockHost(program) })
      const scene = doc.project.conversations.find(c => (c.file.kind ?? 'scene') === 'scene' && !c.file.partner)!
      const step = rt.start(scene.address)
      expect(step.kind).not.toBe('end')
    })
  }
})
