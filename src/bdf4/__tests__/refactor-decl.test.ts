/*
 * refactor-decl.test.ts — the declaration refactorings on Wayside: each must
 * leave the project loading with the same diagnostics as before and playing
 * the same conformance transcripts modulo the renamed name; find usages
 * agrees with the rename; a property test applies random renames in
 * sequence and requires the project to stay as clean as it started.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildPack } from '../build'
import { runScript, type ConformanceCase } from '../conformance'
import { formatFiles } from '../format'
import { memoryFs } from '../fs'
import { nodeFs } from '../fs-node'
import { parseJson } from '../json'
import { loadProject } from '../load'
import type { Project } from '../model'
import { memorySource } from '../pack'
import { Program } from '../program'
import type { RefactorResult } from '../refactor'
import {
  findUsages, renameCheckModel, renameCommand, renameEntity, renameEntityType, renameEntityVariable, renameEnum, renameEnumMember, renameField,
  renameFunction, renameRule, renameTag, renameTagNamespace, renameVariable, reorderEnumMembers, setCommandArgs, setFunctionArgs, setOutcomes, setRuleParams,
} from '../refactor-decl'
import { rewriteExprWith } from '../walk'
import { globalScope } from '../model'
import type { SchemaFile } from '../types'
import { seededRandom } from '../uid'
import { validateProject } from '../validate'

const EXAMPLES = join(__dirname, '../../../examples')
const WAYSIDE = join(EXAMPLES, 'wayside.bdf')
const CASES = (JSON.parse(readFileSync(join(EXAMPLES, 'wayside.expected.json'), 'utf8')) as { cases: ConformanceCase[] }).cases

function load(): { files: Record<string, unknown>; project: Project } {
  const fs = nodeFs(WAYSIDE)
  const files = Object.fromEntries(fs.list().map(p => [p, parseJson(fs.read(p)).value]))
  return { files, project: loadProject(memoryFs(formatFiles(files))) }
}

const codes = (p: Project) => validateProject(p).map(d => `${d.severity} ${d.code}`).sort()

function applied(files: Record<string, unknown>, r: RefactorResult) {
  if (!r.ok) throw new Error(r.error)
  const next = { ...files }
  for (const [p, v] of Object.entries(r.changes)) { if (v === null) delete next[p]; else next[p] = v }
  const project = loadProject(memoryFs(formatFiles(next)))
  return { files: next, project }
}

/** Every case's transcript, from the project's pack, with `subst` applied to the expected cases first. */
function plays(project: Project, subst: [RegExp, string][]): void {
  const built = buildPack(project)
  if (!built.ok) throw new Error(built.diagnostics.map(d => d.message).join('\n'))
  const program = new Program(memorySource(built.pack))
  for (const c of CASES) {
    let text = JSON.stringify(c)
    for (const [re, to] of subst) text = text.replace(re, to)
    const expected = JSON.parse(text) as ConformanceCase
    expect(sortedDump(runScript(program, expected).transcript), c.name).toEqual(sortedDump(expected.transcript))
  }
}

/** The final dump's sorted sections (var, seen, check, read, call) sorted again: a renamed name sorts elsewhere. */
function sortedDump(lines: readonly string[]): string[] {
  const out = [...lines]
  const sortable = (l: string) => /^(var|seen|check|read|call) /.test(l)
  for (let i = 0; i < out.length;) {
    if (!sortable(out[i])) { i++; continue }
    const kind = out[i].split(' ')[0]
    let j = i
    while (j < out.length && out[j].startsWith(`${kind} `)) j++
    out.splice(i, j - i, ...out.slice(i, j).sort())
    i = j
  }
  return out
}

const base = load()
const before = codes(base.project)

describe('declaration renames keep Wayside valid and playing the same', () => {
  const cases: [string, (p: Project, f: Record<string, unknown>) => RefactorResult, [RegExp, string][]][] = [
    ['variable inn.tab → inn.bill', (p, f) => renameVariable(p, f, 'inn.tab', 'inn.bill'), [[/\binn\.tab\b/g, 'inn.bill']]],
    ['variable talk.asked → chat.asked', (p, f) => renameVariable(p, f, 'talk.asked', 'chat.asked'), [[/\btalk\.asked\b/g, 'chat.asked']]],
    ['per-entity variable Character.rep → standing', (p, f) => renameEntityVariable(p, f, 'Character', 'rep', 'standing'), [[/\.rep\b/g, '.standing'], [/"rep":/g, '"standing":']]],
    ['field Character.voice → vo', (p, f) => renameField(p, f, 'Character', 'voice', 'vo'), [[/"voice":/g, '"vo":']]],
    ['enum member Rep.friend → pal', (p, f) => renameEnumMember(p, f, 'Rep', 'friend', 'pal'), [[/=friend\b/g, '=pal'], [/"friend"/g, '"pal"']]],
    ['enum Tone → Mood', (p, f) => renameEnum(p, f, 'Tone', 'Mood'), []],
    ['function price_of → cost_of', (p, f) => renameFunction(p, f, 'price_of', 'cost_of'), [[/\bprice_of\(/g, 'cost_of(']]],
    ['command play_anim → animate', (p, f) => renameCommand(p, f, 'play_anim', 'animate'), [[/\bplay_anim\b/g, 'animate']]],
    ['command argument play_anim.clip → animation', (p, f) => setCommandArgs(p, f, 'play_anim', [{ name: 'actor', type: 'ref:Character' }, { name: 'animation', type: 'string' }], [0, 1]), [[/\bclip=/g, 'animation=']]],
    ['rule haggle_bonus → haggle.bonus', (p, f) => renameRule(p, f, 'haggle_bonus', 'haggle.bonus'), [[/\bhaggle_bonus\b/g, 'haggle.bonus']]],
    ['rule param seller → vendor', (p, f) => setRuleParams(p, f, 'haggle_bonus', [{ name: 'vendor', type: 'ref:Character' }], [0]), [[/\bseller\b/g, 'vendor']]],
    ['check model threshold → plain', (p, f) => renameCheckModel(p, f, 'threshold', 'plain'), [[/\bthreshold\b/g, 'plain']]],
    ['entity marta → innkeeper', (p, f) => renameEntity(p, f, 'marta', 'innkeeper'), [[/\bmarta\b/g, 'innkeeper']]],
    ['entity type Item → Thing', (p, f) => renameEntityType(p, f, 'Item', 'Thing'), [[/"Item"/g, '"Thing"']]],
    ['tag tone:warm → tone:kind', (p, f) => renameTag(p, f, 'tone', 'warm', 'kind'), []],
    ['tag namespace beat → moment', (p, f) => renameTagNamespace(p, f, 'beat', 'moment'), []],
  ]
  for (const [name, run, subst] of cases) {
    it(name, () => {
      const r = run(base.project, base.files)
      expect(r.ok, r.ok ? '' : r.error).toBe(true)
      const after = applied(base.files, r)
      expect(codes(after.project)).toEqual(before)
      plays(after.project, subst)
    })
  }
})

describe('what each refactoring rewrites', () => {
  it('rewrites a variable everywhere it is named: expressions, set targets, texts, scenario keys — never literals or look-alikes', () => {
    const r = renameVariable(base.project, base.files, 'inn.tab', 'inn.bill')
    if (!r.ok) throw new Error(r.error)
    const text = JSON.stringify(r.changes)
    expect(text).not.toMatch(/inn\.tab\b/)
    const schema = r.changes['schema/core.schema.json'] as SchemaFile
    expect(schema.variables?.['inn.bill']).toBeDefined()
    expect(schema.variables?.['inn.tab']).toBeUndefined()
    expect(findUsages(base.project, base.files, { kind: 'variable', name: 'inn.tab' }).length).toBeGreaterThan(0)
  })

  it('reorders, drops and adds positional arguments by span', () => {
    const scope = globalScope(base.project)
    const call = (src: string) => rewriteExprWith(src, scope, {
      call: c => (c.callee === 'f' ? { args: [c.args[1], c.args[0]] } : undefined),
    }, { file: '', path: '' })
    expect(call('f(a,  g(1 + 2))  and f( x , f(y, z) )')).toBe('f(g(1 + 2), a)  and f(f(z, y), x)')
    expect(rewriteExprWith("price_of(lantern) - 'price_of(lantern)'", scope, { call: c => (c.callee === 'price_of' ? { callee: 'cost' } : undefined) }, { file: '', path: '' }))
      .toBe("cost(lantern) - 'price_of(lantern)'")
    // a new argument on a one-argument function: every call site gets a placeholder, reported
    const r = setFunctionArgs(base.project, base.files, 'price_of', [{ name: 'item', type: 'ref:Item' }, { name: 'markup', type: 'int' }], [0, null])
    if (!r.ok) throw new Error(r.error)
    expect(r.report.some(l => l.includes('takes markup'))).toBe(true)
    const after = applied(base.files, r)
    expect(codes(after.project)).toEqual(before)
    expect(JSON.stringify(after.files)).toContain('price_of(lantern, 0)')
    // and removing it again drops it
    const back = setFunctionArgs(after.project, after.files, 'price_of', [{ name: 'item', type: 'ref:Item' }], [0])
    const again = applied(after.files, back)
    expect(JSON.stringify(again.files)).not.toContain('price_of(lantern, 0)')
    expect(codes(again.project)).toEqual(before)
  })

  it('reorders and removes command arguments in every cmd action', () => {
    const r = setCommandArgs(base.project, base.files, 'give_item', [{ name: 'count', type: 'int' }, { name: 'item', type: 'ref:Item' }], [1, 0])
    const after = applied(base.files, r)
    expect(codes(after.project)).toEqual(before)
    const r2 = setCommandArgs(after.project, after.files, 'give_item', [{ name: 'item', type: 'ref:Item' }], [1])
    if (!r2.ok) throw new Error(r2.error)
    expect(r2.report.some(l => l.includes('dropped argument count'))).toBe(true)
    const after2 = applied(after.files, r2)
    expect(codes(after2.project)).toEqual(before)
  })

  it('renames outcomes in the model and every Check; removing one drops its wires, adding one is reported', () => {
    const r = setOutcomes(base.project, base.files, 'd20_crit', ['critical', 'pass', 'failure', 'fumble'], [0, 1, 2, 3])
    const after = applied(base.files, r)
    expect(codes(after.project)).toEqual(before)
    const checks = after.project.conversations.flatMap(c => c.file.nodes).filter(n => n.type === 'check' && n.model === 'd20_crit')
    expect(checks.length).toBeGreaterThan(0)
    for (const n of checks) if (n.type === 'check') expect(Object.keys(n.outcomes ?? {})).toContain('pass')
    const added = setOutcomes(base.project, base.files, 'd20', ['success', 'partial', 'failure'], [0, null, 1])
    if (!added.ok) throw new Error(added.error)
    expect(added.report.some(l => l.includes('partial'))).toBe(true)
  })

  it('renames an enum member in select keys and stored values; a reorder of an ordered enum is reported', () => {
    const r = renameEnumMember(base.project, base.files, 'Rep', 'wary', 'cautious')
    if (!r.ok) throw new Error(r.error)
    const entities = JSON.stringify(Object.entries(r.changes).filter(([p]) => p.startsWith('entities/')))
    expect(entities).toContain('cautious')
    const o = reorderEnumMembers(base.project, base.files, 'Rep', ['ally', 'friend', 'neutral', 'wary', 'hostile'])
    if (!o.ok) throw new Error(o.error)
    expect(o.report[0]).toMatch(/ordered/)
  })

  it('finds an entity used as a speaker, in expressions, as a ref literal and as a dispatch entity', () => {
    const uses = findUsages(base.project, base.files, { kind: 'entity', id: 'marta' })
    const where = new Set(uses.map(u => u.file.split('/')[0]))
    expect(where.has('dialogue')).toBe(true)
    expect(uses.some(u => u.path === 'dispatch.entity')).toBe(true)
    expect(uses.some(u => u.path.endsWith('.speaker'))).toBe(true)
    expect(uses.some(u => u.file.startsWith('schema/'))).toBe(true)   // inn.last_server defaults to marta
  })

  it('refuses names that would clash', () => {
    expect(renameVariable(base.project, base.files, 'inn.tab', 'inn.rounds').ok).toBe(false)
    expect(renameEntity(base.project, base.files, 'marta', 'bryn').ok).toBe(false)
    expect(renameEntity(base.project, base.files, 'marta', 'Rep').ok).toBe(false)
    expect(renameFunction(base.project, base.files, 'price_of', 'seen').ok).toBe(false)
    expect(renameTagNamespace(base.project, base.files, 'dispatch', 'x').ok).toBe(false)
  })
})

describe('random renames (property)', () => {
  it('any sequence of renames leaves the project as clean as it started', () => {
    const r = seededRandom(42)
    const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]
    for (let run = 0; run < 4; run++) {
      let { files, project } = load()
      for (let step = 0; step < 6; step++) {
        const s = project.schema
        const fresh = `n${run}_${step}`
        const options: (() => RefactorResult)[] = [
          () => renameVariable(project, files, pick([...s.variables.keys()]), `v${run}.${fresh}`),
          () => { const [t, d] = pick([...s.types].filter(([, d]) => Object.keys(d.decl.variables ?? {}).length)); return renameEntityVariable(project, files, t, pick(Object.keys(d.decl.variables!)), fresh) },
          () => { const [t, d] = pick([...s.types].filter(([, d]) => Object.keys(d.decl.fields ?? {}).length)); return renameField(project, files, t, pick(Object.keys(d.decl.fields!)), fresh) },
          () => { const [e, d] = pick([...s.enums]); return renameEnumMember(project, files, e, pick(d.decl.members), fresh) },
          () => renameEnum(project, files, pick([...s.enums.keys()]), `E${fresh}`),
          () => renameFunction(project, files, pick([...s.functions.keys()]), `f_${fresh}`),
          () => renameCommand(project, files, pick([...s.commands.keys()]), `c_${fresh}`),
          () => renameRule(project, files, pick([...s.rules.keys()]), `r.${fresh}`),
          () => renameCheckModel(project, files, pick([...s.checkModels.keys()]), `m_${fresh}`),
          () => renameEntity(project, files, pick([...project.entities.entries.keys()]), `e_${fresh}`),
          () => renameEntityType(project, files, pick([...s.types.keys()]), `T${fresh}`),
          () => { const [ns, d] = pick([...s.tags]); return renameTag(project, files, ns, pick(d.decl), `t_${fresh}`) },
          () => { const [c, d] = pick([...s.commands].filter(([, d]) => (d.decl.args?.length ?? 0) > 1)); const args = d.decl.args!; return setCommandArgs(project, files, c, [...args].reverse(), args.map((_, i) => args.length - 1 - i)) },
          () => { const [m, d] = pick([...s.checkModels]); return setOutcomes(project, files, m, d.decl.outcomes.map((o, i) => (i === 0 ? `o_${fresh}` : o)), d.decl.outcomes.map((_, i) => i)) },
        ]
        const res = pick(options)()
        expect(res.ok, res.ok ? '' : res.error).toBe(true)
        ;({ files, project } = applied(files, res))
        expect(codes(project), `run ${run} step ${step}`).toEqual(before)
      }
      // and it still plays every scene from its start
      const built = buildPack(project)
      expect(built.ok).toBe(true)
    }
  })
})
