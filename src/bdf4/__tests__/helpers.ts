/*
 * helpers.ts — small in-memory projects for runtime tests.
 *
 *   const p = testProgram({ convs: { main: { nodes: [line('a', 'Hi.', { next: n('end') }), end('end')] } } })
 *   play(p, 'main', [0, 'roll'])   → the conformance transcript lines (without the final state dump)
 *
 * Uids are derived from short names (n('end'), l('hi'), c('main')), so tests
 * read like prose and still use valid, stable uids. A default schema (Person
 * who speaks, an ordered Rep enum, coins, a coin-flip check model) and entities
 * (hero the player, ann, bob, key) are merged with whatever a test adds.
 * The project must validate without errors, or testProgram throws with the
 * diagnostics.
 */

import { buildPack } from '../build'
import { runScript, type Input, type Run, type StartSpec } from '../conformance'
import { formatFiles } from '../format'
import { memoryFs } from '../fs'
import { loadProject } from '../load'
import type { Setup } from '../mock-host'
import { memorySource, type Pack } from '../pack'
import { Program } from '../program'
import { UID_ALPHABET } from '../uid'

type Obj = Record<string, unknown>

function uidOf(kind: string, name: string): string {
  let h1 = 0x811c9dc5, h2 = 0x01000193
  for (const ch of `${kind}:${name}`) {
    h1 = Math.imul(h1 ^ ch.charCodeAt(0), 0x01000193) >>> 0
    h2 = Math.imul(h2 ^ ch.charCodeAt(0), 0x5bd1e995) >>> 0
  }
  let body = ''
  for (let i = 0; i < 10; i++) {
    const h = i < 5 ? h1 >>> (i * 6) : h2 >>> ((i - 5) * 6)
    body += UID_ALPHABET[h & 31]
  }
  return `${kind}_${body}`
}

export const n = (name: string) => uidOf('n', name)
export const l = (name: string) => uidOf('l', name)
export const c = (name: string) => uidOf('c', name)

/** A Line node with one variant per text (variant uids l(`${name}.${i}`)). */
export function line(name: string, texts: string | (string | Obj)[], extra: Obj = {}): Obj {
  const list = Array.isArray(texts) ? texts : [texts]
  return {
    uid: n(name), type: 'line', speaker: 'ann',
    ...extra,
    variants: list.map((t, i) => (typeof t === 'string' ? { uid: l(`${name}.${i}`), text: t } : { uid: l(`${name}.${i}`), ...t })),
  }
}
export const end = (name: string, extra: Obj = {}): Obj => ({ uid: n(name), type: 'end', ...extra })
export const opt = (name: string, text: string, next: string, extra: Obj = {}): Obj => ({ uid: l(name), text, ...extra, next: n(next) })

export interface TestProject {
  schema?: Obj
  entities?: Obj
  /** rule name → rule (rules/main.rules.json) */
  rules?: Obj
  convs: Record<string, Obj & { nodes: Obj[] }>
}

const BASE_SCHEMA: Obj = {
  enums: { Rep: { members: ['low', 'mid', 'high'], ordered: true }, Mood: { members: ['calm', 'cross'] } },
  variables: {
    coins: { type: 'int', owner: 'game', access: 'read_write', mock: 10 },
    stat: { type: 'int', owner: 'game', mock: 3 },
  },
  commands: {
    wave: { args: [{ name: 'who', type: 'ref:Person' }], blocking: true },
    ping: { args: [{ name: 'n', type: 'int' }] },
  },
  check_models: { flip: { compare: 'input >= difficulty', outcomes: ['heads', 'tails'] } },
  types: {
    Person: { speaks: true, fields: { name: 'string' }, variables: { rep: { type: 'Rep', default: 'mid' } } },
    Item: { fields: { name: 'string' } },
  },
  tags: { dispatch: ['talk', 'bark'] },
}
const BASE_ENTITIES: Obj = {
  hero: { type: 'Person', player: true, fields: { name: 'Hero' } },
  ann: { type: 'Person', fields: { name: 'Ann' } },
  bob: { type: 'Person', fields: { name: 'Bob' } },
  key: { type: 'Item', fields: { name: 'Key' } },
}

function merge(base: Obj, over: Obj | undefined): Obj {
  const out: Obj = structuredClone(base)
  for (const [k, v] of Object.entries(over ?? {})) out[k] = { ...(out[k] as Obj | undefined), ...(v as Obj) }
  return out
}

export const k = (name: string) => uidOf('k', name)

/** Select cases and include rows get a uid derived from their node and position when a test leaves it out. */
function rowUids(node: Obj): Obj {
  const uid = node.uid as string
  if (node.type === 'select') return { ...node, cases: (node.cases as Obj[]).map((cs, i) => ({ uid: k(`${uid}.${i}`), ...cs })) }
  if (node.type === 'choice') return { ...node, options: (node.options as Obj[]).map((o, i) => ('include' in o ? { uid: k(`${uid}.${i}`), ...o } : o)) }
  return node
}

/** The project's files as path → canonical text. */
export function testFiles(p: TestProject): Record<string, string> {
  const H = { format: 'bdf', version: '0.4' }
  const files: Record<string, Obj> = {
    'project.json': { ...H, name: 'Test', source_locale: 'en' },
    'schema/core.schema.json': { ...H, ...merge(BASE_SCHEMA, p.schema) },
    'entities/main.entities.json': { ...H, entities: { ...BASE_ENTITIES, ...p.entities } },
  }
  if (p.rules) files['rules/main.rules.json'] = { ...H, rules: p.rules }
  for (const [address, conv] of Object.entries(p.convs)) {
    const { nodes, ...rest } = conv
    files[`dialogue/${address}.conv.json`] = { ...H, uid: c(address), ...rest, entries: (rest.entries as Obj) ?? { start: nodes[0].uid }, nodes: nodes.map(rowUids) }
  }
  return formatFiles(files)
}

export function testPack(p: TestProject): Pack {
  const r = buildPack(loadProject(memoryFs(testFiles(p))))
  if (!r.ok) throw new Error(`test project does not build:\n${r.diagnostics.map(d => `${d.code} ${d.file} ${d.path ?? ''}: ${d.message}`).join('\n')}`)
  return r.pack
}

export function testProgram(p: TestProject): Program {
  return new Program(memorySource(testPack(p)))
}

const DUMP = /^(errors=|var |seen |check |read |call |write )/

/** Play runs and return the transcript; `dump` keeps the final state lines. */
export function playRuns(program: Program, runs: Run[], setup?: Setup, dump = false): string[] {
  const t = runScript(program, { ...(setup ? { setup } : {}), runs }).transcript
  return dump ? t : t.filter(x => !DUMP.test(x))
}

export function play(program: Program, conversation: string, inputs: Input[] = [], opts: Omit<StartSpec, 'conversation'> = {}, setup?: Setup): string[] {
  return playRuns(program, [{ start: { conversation, ...opts }, inputs }], setup)
}

/** The spoken text of the `>` lines only. */
export const said = (t: string[]) => t.filter(x => x.startsWith('> ')).map(x => x.slice(x.indexOf(': ') + 2))

/** A command call's arguments as a map (they arrive as a list in declaration order). */
export const argsOf = (c: { args: readonly { name: string; value: unknown }[] }): Record<string, unknown> =>
  Object.fromEntries(c.args.map(a => [a.name, a.value]))

/**
 * Wayside's translations demonstrate a stale and a missing line on purpose (examples/wayside.bdf/locales/de);
 * tests that expect Wayside to validate clean leave those two info diagnostics out.
 */
export const isExampleLocaleInfo = (d: { code: string; file: string }): boolean =>
  (d.code === 'locale.stale' || d.code === 'locale.missing') && d.file.startsWith('locales/de/')
export const withoutExampleLocaleInfo = <T extends { code: string; file: string }>(ds: readonly T[]): T[] => ds.filter(d => !isExampleLocaleInfo(d))
