/*
 * negative-cases.ts — the definition of examples/negative/.
 *
 * Each case is a minimal valid base project plus one described mutation that
 * must produce exactly the listed diagnostic codes. The cases are written to
 * disk as plain project folders (so anyone can load them without this code)
 * with `BDF4_WRITE_FIXTURES=1 npx vitest run src/bdf4/__tests__/negative.test.ts`;
 * the test fails if the folders on disk drift from these definitions.
 *
 * Uids come from the library's own generator with fixed seeds, so they look
 * random but never change between runs.
 */

import type { DiagnosticCode } from '../diagnostics'
import { classifyPath } from '../files'
import { formatFile, formatFiles } from '../format'
import { sourceRev } from '../locales'
import { seededRandom, uidGenerator, type UidKind } from '../uid'

type Obj = Record<string, unknown>

export interface CaseBuilder {
  /** path → object, formatted canonically on write */
  files: Record<string, Obj>
  /** path → exact text (wins over `files`) */
  raw: Record<string, string>
  uid(kind: UidKind): string
  /** the main conversation */
  conv: Obj & { nodes: Obj[]; entries: Record<string, string> }
  /** its Line node, End node, Line's variant */
  line: Obj
  end: Obj
  variant: Obj
  schema: Obj & { variables: Record<string, Obj>; check_models: Record<string, Obj>; types: Record<string, Obj> }
  /** add a node to the main conversation, routed from the Line (line.next = node.uid) */
  insertAfterLine(node: Obj): Obj
  /** add a second conversation dialogue/<name>.conv.json, returns it */
  addConversation(name: string, extra?: Obj, nodes?: Obj[]): Obj & { nodes: Obj[]; entries: Record<string, string> }
}

export interface NegativeCase {
  folder: string
  codes: DiagnosticCode[]
  description: string
  build(b: CaseBuilder): void
}

const HEADER = { format: 'bdf', version: '0.4' }
const CONV = 'dialogue/main.conv.json'

function base(): CaseBuilder {
  const uid = uidGenerator(seededRandom(20261205))
  const variant = { uid: uid('l'), text: 'Hello.' }
  const end = { uid: uid('n'), type: 'end' }
  const line = { uid: uid('n'), type: 'line', speaker: 'ann', variants: [variant], next: end.uid }
  const conv = { ...HEADER, uid: uid('c'), title: 'Main', entries: { start: line.uid }, nodes: [line, end] as Obj[] }
  const schema = {
    ...HEADER,
    enums: { Rep: { members: ['low', 'mid', 'high'], ordered: true }, Mood: { members: ['calm', 'cross'] } },
    variables: {
      'flag.a': { type: 'bool', default: false },
      coins: { type: 'int', owner: 'game', access: 'read_write', mock: 0 },
      stat: { type: 'int', owner: 'game', access: 'read', mock: 1 },
      mood: { type: 'Mood', default: 'calm' },
    } as Record<string, Obj>,
    functions: { has_item: { args: [{ name: 'item', type: 'ref:Item' }], returns: 'bool' } },
    commands: { wave: { args: [{ name: 'who', type: 'ref:Person' }], blocking: true }, ping: { blocking: false } },
    check_models: { coin: { compare: 'input >= difficulty', outcomes: ['heads', 'tails'] } } as Record<string, Obj>,
    types: {
      Person: { speaks: true, fields: { name: 'string' }, variables: { rep: { type: 'Rep', default: 'mid' } } },
      Item: { fields: { name: 'string' } },
    } as Record<string, Obj>,
    tags: { dispatch: ['talk'], tone: ['kind', 'curt'] } as Record<string, string[]>,
  }
  const files: Record<string, Obj> = {
    'project.json': { ...HEADER, name: 'Negative case', source_locale: 'en' },
    'schema/core.schema.json': schema,
    'entities/main.entities.json': {
      ...HEADER,
      entities: {
        hero: { type: 'Person', player: true, fields: { name: 'Hero' } },
        ann: { type: 'Person', fields: { name: 'Ann' } },
        key: { type: 'Item', fields: { name: 'Key' } },
      },
    },
    [CONV]: conv,
  }
  const caseUid = uidGenerator(seededRandom(7), new Set([variant.uid, end.uid, line.uid, conv.uid]))
  const b: CaseBuilder = {
    files, raw: {}, uid: caseUid, conv, line, end, variant, schema,
    insertAfterLine(node) {
      conv.nodes.splice(1, 0, node)
      line.next = node.uid as string
      return node
    },
    addConversation(name, extra = {}, nodes) {
      const e = nodes ? undefined : { uid: caseUid('n'), type: 'end' }
      const ns = nodes ?? [e!]
      const c = { ...HEADER, uid: caseUid('c'), ...extra, entries: { start: ns[0].uid as string }, nodes: ns }
      files[`dialogue/${name}.conv.json`] = c
      return c
    },
  }
  return b
}

const option = (b: CaseBuilder, extra: Obj = {}) => ({ uid: b.uid('l'), text: 'Go on.', ...extra, next: b.end.uid })
const choice = (b: CaseBuilder, options: Obj[], extra: Obj = {}) => ({ uid: b.uid('n'), type: 'choice', options, ...extra })

export const NEGATIVE_CASES: NegativeCase[] = [
  { folder: 'base', codes: [], description: 'The valid minimal project every other case mutates; it produces no diagnostics.', build: () => {} },

  // ── files and JSON ──
  { folder: 'json-syntax', codes: ['json.syntax'], description: 'The conversation file is cut off mid-object.',
    build: b => { b.raw[CONV] = '{\n  "format": "bdf",\n' } },
  { folder: 'json-duplicate-key', codes: ['json.duplicate_key', 'format.not_canonical'], description: 'The conversation names "title" twice (a botched merge); formatting would drop one, so it is also not canonical.',
    build: b => { b.raw[CONV] = formatFile('conversation', b.conv).replace('"title": "Main",', '"title": "Main",\n  "title": "Main again",') } },
  { folder: 'file-missing-project', codes: ['file.missing_project'], description: 'There is no project.json.',
    build: b => { delete b.files['project.json'] } },
  { folder: 'file-misplaced', codes: ['file.misplaced'], description: 'An entities file sits in schema/ and is not loaded.',
    build: b => { b.files['schema/extra.entities.json'] = { ...HEADER, entities: {} } } },
  { folder: 'file-orphan-layout', codes: ['file.orphan_layout'], description: 'A layout file has no conversation beside it.',
    build: b => { b.files['dialogue/ghost.layout.json'] = { ...HEADER } } },
  { folder: 'format-version', codes: ['format.version'], description: 'The conversation declares version 0.3.',
    build: b => { b.conv.version = '0.3' } },
  { folder: 'format-not-canonical', codes: ['format.not_canonical'], description: 'The conversation is valid but written on one line.',
    build: b => { b.raw[CONV] = JSON.stringify(b.conv) + '\n' } },

  // ── structure ──
  { folder: 'struct-missing-member', codes: ['struct.missing_member'], description: 'The Line has no speaker.',
    build: b => { delete b.line.speaker } },
  { folder: 'struct-unknown-member', codes: ['struct.unknown_member'], description: 'The Line has a misspelt member "nxt".',
    build: b => { b.line.nxt = b.end.uid } },
  { folder: 'struct-wrong-type', codes: ['struct.wrong_type'], description: 'The Line\'s pick is "sometimes".',
    build: b => { b.line.pick = 'sometimes' } },
  { folder: 'struct-unknown-node-type', codes: ['struct.unknown_node_type'], description: 'A node has type "say", which is not a node type.',
    build: b => { b.conv.nodes.push({ uid: b.uid('n'), type: 'say' }) } },
  { folder: 'struct-wrong-type-scope', codes: ['struct.wrong_type'], description: 'A variable has scope "conversation", which BDF 0.4 dropped (save or run only).',
    build: b => { b.schema.variables['flag.a'] = { type: 'bool', default: false, scope: 'conversation' } } },
  { folder: 'struct-empty-collection', codes: ['struct.empty_collection'], description: 'The dispatch block has an empty tags list.',
    build: b => { b.conv.dispatch = { entity: 'ann', tags: [] } } },
  { folder: 'struct-misplaced-member', codes: ['struct.misplaced_member'], description: 'A set action is deferred with "at": "end"; only commands can be.',
    build: b => { b.line.do = [{ set: 'flag.a', to: 'true', at: 'end' }] } },

  // ── identity ──
  { folder: 'uid-bad-format', codes: ['uid.bad_format'], description: 'The Line\'s uid uses capitals and a letter outside the base32 alphabet.',
    build: b => { b.line.uid = 'n_ILLEGAL123'; b.conv.entries.start = 'n_ILLEGAL123' } },
  { folder: 'uid-duplicate', codes: ['uid.duplicate'], description: 'A second conversation is a copy of the first, uids and all.',
    build: b => { b.files['dialogue/copy.conv.json'] = structuredClone(b.conv) } },
  { folder: 'entry-missing-start', codes: ['entry.missing_start'], description: 'The only entry is named "begin", so there is no start.',
    build: b => { b.conv.entries = { begin: b.line.uid as string } } },

  // ── declarations and names ──
  { folder: 'decl-duplicate', codes: ['decl.duplicate'], description: 'A second schema file declares "coins" again.',
    build: b => { b.files['schema/more.schema.json'] = { ...HEADER, variables: { coins: { type: 'int', default: 0 } } } } },
  { folder: 'decl-bad-name', codes: ['decl.bad_name'], description: 'A variable is named "flag b", with a space.',
    build: b => { b.schema.variables['flag b'] = { type: 'bool' } } },
  { folder: 'name-unknown', codes: ['name.unknown'], description: 'A variant gates on flag.b, which is not declared.',
    build: b => { b.variant.when = 'flag.b' } },
  { folder: 'name-ambiguous', codes: ['name.ambiguous'], description: 'A variable is named "ann", the same as an entity id, so "ann" reads two ways.',
    build: b => { b.schema.variables.ann = { type: 'bool' } } },
  { folder: 'name-reserved', codes: ['name.reserved'], description: 'The conversation declares a role named "partner".',
    build: b => { b.conv.roles = { partner: 'ref:Person' } } },
  { folder: 'enum-unknown-member', codes: ['enum.unknown_member'], description: 'A variant compares mood with Mood.happy, which is not a member.',
    build: b => { b.variant.when = 'mood == Mood.happy' } },

  // ── references ──
  { folder: 'ref-unknown-type', codes: ['ref.unknown_type'], description: 'A variable has type "Integer".',
    build: b => { b.schema.variables.score = { type: 'Integer' } } },
  { folder: 'ref-unknown-node', codes: ['ref.unknown_node'], description: 'The Line\'s next points at a uid that is no node (the End stays reachable through a second entry).',
    build: b => { b.line.next = b.uid('n'); b.conv.entries.alt = b.end.uid as string } },
  { folder: 'ref-unknown-conversation', codes: ['ref.unknown_conversation'], description: 'A Call targets "nowhere".',
    build: b => { b.insertAfterLine({ uid: b.uid('n'), type: 'call', target: 'nowhere', next: b.end.uid }) } },
  { folder: 'ref-unknown-entry', codes: ['ref.unknown_entry'], description: 'A Call names entry "middle", which its target does not have.',
    build: b => { b.addConversation('side', { kind: 'topic' }); b.insertAfterLine({ uid: b.uid('n'), type: 'call', target: 'side', entry: 'middle', next: b.end.uid }) } },
  { folder: 'ref-unknown-speaker', codes: ['ref.unknown_speaker'], description: 'The Line is spoken by "bob", who is not an entity.',
    build: b => { b.line.speaker = 'bob' } },
  { folder: 'ref-not-a-speaker', codes: ['ref.not_a_speaker'], description: 'The Line is spoken by "key", an Item, which cannot speak.',
    build: b => { b.line.speaker = 'key' } },
  { folder: 'ref-unknown-command', codes: ['ref.unknown_command'], description: 'The Line runs command "dance", which is not declared.',
    build: b => { b.line.do = [{ cmd: 'dance' }] } },
  { folder: 'ref-unknown-function', codes: ['ref.unknown_function'], description: 'A variant calls has_hat(), which is not declared.',
    build: b => { b.variant.when = 'has_hat(key)' } },
  { folder: 'ref-unknown-check-model', codes: ['ref.unknown_check_model'], description: 'A Check uses model "dice", which is not declared.',
    build: b => { b.insertAfterLine({ uid: b.uid('n'), type: 'check', model: 'dice', input: 'stat', difficulty: '2', outcomes: { heads: b.end.uid, tails: b.end.uid } }) } },
  { folder: 'ref-unknown-uid', codes: ['ref.unknown_uid'], description: 'A variant asks seen() of a line uid that does not exist.',
    build: b => { b.variant.when = `not seen(${b.uid('l')})` } },
  { folder: 'ref-unknown-entity', codes: ['ref.unknown_entity'], description: 'The dispatch entity "nobody" is neither an entity id nor an entity type.',
    build: b => { b.conv.dispatch = { entity: 'nobody', tags: ['talk'] } } },
  { folder: 'entity-unknown-variable', codes: ['entity.unknown_variable'], description: 'Entity ann overrides "mood", which Person does not declare per entity.',
    build: b => { ((b.files['entities/main.entities.json'].entities as Obj).ann as Obj).variables = { mood: 'calm' } } },
  { folder: 'entity-variable-type', codes: ['type.mismatch'], description: 'Entity ann starts rep at 3, but rep is a Rep.',
    build: b => { ((b.files['entities/main.entities.json'].entities as Obj).ann as Obj).variables = { rep: 3 } } },
  { folder: 'entity-bad-id', codes: ['entity.bad_id'], description: 'An authored entity is named "gen:ann"; ids with ":" belong to entities registered at runtime.',
    build: b => { ((b.files['entities/main.entities.json'].entities as Obj)['gen:ann'] = { type: 'Person', fields: { name: 'Ann again' } }) } },
  { folder: 'entity-player-count', codes: ['entity.player_count'], description: 'No entity is flagged as the player.',
    build: b => { delete ((b.files['entities/main.entities.json'].entities as Obj).hero as Obj).player } },

  // ── types ──
  { folder: 'type-mismatch', codes: ['type.mismatch'], description: 'A variant compares the int coins with a string.',
    build: b => { b.variant.when = "coins == 'lots'" } },
  { folder: 'type-not-bool', codes: ['type.not_bool'], description: 'A variant\'s when is an int expression.',
    build: b => { b.variant.when = 'coins + 1' } },
  { folder: 'type-unordered-compare', codes: ['type.unordered_compare'], description: 'A variant uses < on Mood, which is not ordered.',
    build: b => { b.variant.when = 'mood < Mood.cross' } },
  { folder: 'type-not-writable', codes: ['type.not_writable'], description: 'The Line sets stat, a game variable with read access.',
    build: b => { b.line.do = [{ set: 'stat', to: '2' }] } },
  { folder: 'type-bad-operator', codes: ['type.bad_operator'], description: 'The Line uses += on the bool flag.a.',
    build: b => { b.line.do = [{ set: 'flag.a', op: '+=', to: 'true' }] } },
  { folder: 'type-arity', codes: ['type.arity'], description: 'A variant calls has_item() with no argument.',
    build: b => { b.variant.when = 'has_item()' } },
  { folder: 'literal-out-of-range', codes: ['literal.out_of_range'], description: 'A variant compares coins with 9007199254740992, one past the int range ±(2^53 − 1).',
    build: b => { b.variant.when = 'coins < 9007199254740992' } },
  { folder: 'expr-syntax', codes: ['expr.syntax'], description: 'A variant\'s when ends after "and".',
    build: b => { b.variant.when = 'flag.a and' } },
  { folder: 'expr-assignment', codes: ['expr.assignment'], description: 'A variant\'s when assigns with = instead of comparing.',
    build: b => { b.variant.when = 'flag.a = true' } },
  { folder: 'binding-missing', codes: ['binding.missing'], description: 'The Line runs wave without its "who" argument.',
    build: b => { b.line.do = [{ cmd: 'wave' }] } },
  { folder: 'binding-unknown', codes: ['binding.unknown'], description: 'The Line passes ping an argument "loud" it does not declare.',
    build: b => { b.line.do = [{ cmd: 'ping', args: { loud: 'true' } }] } },

  // ── checks, actions, includes ──
  { folder: 'check-outcomes-mismatch', codes: ['check.outcomes_mismatch'], description: 'A Check on model coin wires only "heads".',
    build: b => { b.insertAfterLine({ uid: b.uid('n'), type: 'check', model: 'coin', input: 'stat', difficulty: '2', outcomes: { heads: b.end.uid } }) } },
  { folder: 'check-unknown-outcome', codes: ['check.unknown_outcome'], description: 'Model coin names "edge" as its pass outcome.',
    build: b => { b.schema.check_models.coin.pass = 'edge' } },
  { folder: 'check-bad-roll', codes: ['check.bad_roll'], description: 'Model coin rolls "d20", missing the dice count.',
    build: b => { b.schema.check_models.coin.roll = 'd20' } },
  { folder: 'action-kind', codes: ['action.kind'], description: 'One action both sets a variable and runs a command.',
    build: b => { b.line.do = [{ set: 'flag.a', to: 'true', cmd: 'ping' }] } },
  { folder: 'action-wait-ignored', codes: ['action.wait_ignored'], description: 'wait is given on ping, which is not blocking.',
    build: b => { b.line.do = [{ cmd: 'ping', wait: true }] } },
  { folder: 'include-not-choice', codes: ['include.not_choice'], description: 'A Choice includes "side", whose start is an End.',
    build: b => { b.addConversation('side', { kind: 'topic' }); b.insertAfterLine(choice(b, [{ uid: b.uid('k'), include: 'side' }, option(b)])) } },
  { folder: 'include-nested', codes: ['include.nested'], description: 'A Choice includes "side", whose start Choice itself includes "side2".',
    build: b => {
      const e2 = { uid: b.uid('n'), type: 'end' }
      b.addConversation('side2', { kind: 'topic' }, [choice(b, [{ uid: b.uid('l'), text: 'Two.', next: e2.uid }]), e2])
      const e1 = { uid: b.uid('n'), type: 'end' }
      b.addConversation('side', { kind: 'topic' }, [choice(b, [{ uid: b.uid('k'), include: 'side2' }, { uid: b.uid('l'), text: 'One.', next: e1.uid }]), e1])
      b.insertAfterLine(choice(b, [{ uid: b.uid('k'), include: 'side' }, option(b)]))
    } },
  { folder: 'include-unbindable', codes: ['include.unbindable'], description: 'A Choice includes "side", which declares a role an include cannot bind.',
    build: b => {
      const e1 = { uid: b.uid('n'), type: 'end' }
      b.addConversation('side', { kind: 'topic', roles: { buddy: 'ref:Person' } }, [choice(b, [{ uid: b.uid('l'), text: 'One.', next: e1.uid }]), e1])
      b.insertAfterLine(choice(b, [{ uid: b.uid('k'), include: 'side' }, option(b)]))
    } },
  { folder: 'include-not-topic', codes: ['include.not_topic'], description: 'A Choice includes "side", a scene (its start is a Choice, but only topics can be included).',
    build: b => {
      const e1 = { uid: b.uid('n'), type: 'end' }
      b.addConversation('side', {}, [choice(b, [{ uid: b.uid('l'), text: 'One.', next: e1.uid }]), e1])
      b.insertAfterLine(choice(b, [{ uid: b.uid('k'), include: 'side' }, option(b)]))
    } },

  // ── partner and dispatch ──
  { folder: 'partner-missing', codes: ['partner.missing'], description: 'The main conversation, which declares no partner, calls "side", which needs one.',
    build: b => { b.addConversation('side', { kind: 'topic', partner: 'ref:Person' }); b.insertAfterLine({ uid: b.uid('n'), type: 'call', target: 'side', next: b.end.uid }) } },
  { folder: 'partner-mismatch', codes: ['partner.mismatch'], description: 'The conversation\'s partner is a Person, but its dispatch entity is the Item "key".',
    build: b => { b.conv.partner = 'ref:Person'; b.conv.dispatch = { entity: 'key', tags: ['talk'] } } },
  { folder: 'dispatch-kind', codes: ['dispatch.kind'], description: 'A topic conversation has a dispatch block.',
    build: b => { b.conv.kind = 'topic'; b.conv.dispatch = { entity: 'ann', tags: ['talk'] } } },

  // ── logic graphs ──
  { folder: 'logic-content', codes: ['logic.content'], description: 'A logic conversation contains a Line.',
    build: b => { b.conv.kind = 'logic' } },
  { folder: 'logic-blocking', codes: ['logic.blocking'], description: 'A logic conversation runs wave, a blocking command, without wait: false.',
    build: b => {
      b.conv.kind = 'logic'
      b.conv.nodes.splice(0, 1, { uid: b.line.uid, type: 'do', do: [{ cmd: 'wave', args: { who: 'ann' } }], next: b.end.uid })
    } },
  { folder: 'logic-target', codes: ['logic.target'], description: 'A logic conversation calls "side", a topic.',
    build: b => {
      b.addConversation('side', { kind: 'topic' })
      b.conv.kind = 'logic'
      b.conv.nodes.splice(0, 1, { uid: b.line.uid, type: 'call', target: 'side', next: b.end.uid })
    } },

  // ── memory ──
  { folder: 'memory-needs-partner', codes: ['memory.needs_partner'], description: 'The conversation remembers per partner but declares no partner type.',
    build: b => { b.conv.memory = 'per_partner' } },
  { folder: 'memory-bad-key', codes: ['memory.bad_key'], description: 'A scenario marks the Line seen for ann (line@ann), but the conversation remembers globally.',
    build: b => { b.files['dialogue/main.layout.json'] = { ...HEADER, scenarios: [{ uid: b.uid('s'), seen: [`${b.line.uid as string}@ann`] }] } } },

  // ── flow ──
  { folder: 'flow-missing-next', codes: ['flow.missing_next'], description: 'The Line has no next (the End stays reachable through a second entry).',
    build: b => { delete b.line.next; b.conv.entries.alt = b.end.uid as string } },
  { folder: 'flow-gate-without-default', codes: ['flow.gate_without_default'], description: 'The End has a when, but an End has no output to continue through when skipped.',
    build: b => { b.end.when = 'flag.a' } },
  { folder: 'flow-soft-lock', codes: ['flow.soft_lock'], description: 'A Choice\'s only option is conditional and there is no otherwise.',
    build: b => { b.insertAfterLine(choice(b, [option(b, { when: 'flag.a' })])) } },
  { folder: 'flow-no-default-case', codes: ['flow.no_default_case'], description: 'A first-pick Select has only a conditional case.',
    build: b => { b.insertAfterLine({ uid: b.uid('n'), type: 'select', cases: [{ uid: b.uid('k'), when: 'flag.a', next: b.end.uid }] }) } },
  { folder: 'flow-unreachable', codes: ['flow.unreachable'], description: 'A second End node is never routed to.',
    build: b => { b.conv.nodes.push({ uid: b.uid('n'), type: 'end' }) } },
  { folder: 'flow-contentless-cycle', codes: ['flow.contentless_cycle'], description: 'A Do and a Select route to each other with no Line or Choice between.',
    build: b => {
      const sel = { uid: b.uid('n'), type: 'select', cases: [{ uid: b.uid('k'), when: 'flag.a', next: '' }, { uid: b.uid('k'), next: b.end.uid }] }
      const d = b.insertAfterLine({ uid: b.uid('n'), type: 'do', do: [{ set: 'flag.a', to: 'not flag.a' }], next: sel.uid })
      sel.cases[0].next = d.uid as string
      b.conv.nodes.splice(2, 0, sel)
    } },
  { folder: 'flow-empty-do', codes: ['flow.empty_do'], description: 'A Do node with an empty action list (as an editor creates one).',
    build: b => { b.insertAfterLine({ uid: b.uid('n'), type: 'do', do: [], next: b.end.uid }) } },
  { folder: 'flow-empty-when', codes: ['flow.empty_when'], description: 'A Select case with an empty condition (as an editor creates the first case of a new Select).',
    build: b => { b.insertAfterLine({ uid: b.uid('n'), type: 'select', cases: [{ uid: b.uid('k'), when: '', next: b.end.uid }, { uid: b.uid('k'), next: b.end.uid }] }) } },
  { folder: 'locale-unknown', codes: ['locale.unknown'], description: 'Translations into fr, a locale project.json does not list.',
    build: b => { b.files['locales/fr/main.strings.json'] = { ...HEADER, strings: { [b.variant.uid as string]: { text: 'Bonjour.', source_rev: sourceRev(b.variant.text as string) } } } } },
  { folder: 'locale-orphan-file', codes: ['locale.orphan_file'], description: 'A strings file for a conversation that does not exist.',
    build: b => { (b.files['project.json'] as Obj).locales = ['de']; b.files['locales/de/gone.strings.json'] = { ...HEADER, strings: {} } } },
  { folder: 'locale-orphan', codes: ['locale.orphan'], description: 'A translation of a uid that is not a line of its conversation.',
    build: b => { (b.files['project.json'] as Obj).locales = ['de']; b.files['locales/de/main.strings.json'] = { ...HEADER, strings: { [b.variant.uid as string]: { text: 'Hallo.', source_rev: sourceRev(b.variant.text as string) }, l_0000000000: { text: 'Weg.', source_rev: 'abcd1234' } } } } },
  { folder: 'locale-stale', codes: ['locale.stale'], description: 'A translation made from an older source text (its source_rev no longer matches).',
    build: b => { (b.files['project.json'] as Obj).locales = ['de']; b.files['locales/de/main.strings.json'] = { ...HEADER, strings: { [b.variant.uid as string]: { text: 'Hallo.', source_rev: sourceRev('an older text') } } } } },
  { folder: 'locale-missing', codes: ['locale.missing'], description: 'A started strings file that lacks one of its conversation\'s lines.',
    build: b => {
      (b.files['project.json'] as Obj).locales = ['de']
      b.insertAfterLine({ uid: b.uid('n'), type: 'line', speaker: 'ann', variants: [{ uid: b.uid('l'), text: 'Second.' }], next: b.end.uid })
      b.files['locales/de/main.strings.json'] = { ...HEADER, strings: { [b.variant.uid as string]: { text: 'Hallo.', source_rev: sourceRev(b.variant.text as string) } } }
    } },
  { folder: 'flow-weight-ignored', codes: ['flow.weight_ignored'], description: 'A case has a weight, but its Select picks first.',
    build: b => { b.insertAfterLine({ uid: b.uid('n'), type: 'select', cases: [{ uid: b.uid('k'), weight: 2, next: b.end.uid }] }) } },
  { folder: 'flow-choice-in-bark', codes: ['flow.choice_in_bark'], description: 'A bark conversation contains a Choice.',
    build: b => { b.conv.kind = 'bark'; b.insertAfterLine(choice(b, [option(b)])) } },
  { folder: 'flow-blocking-in-bark', codes: ['flow.blocking_in_bark'], description: 'A bark conversation runs wave, a blocking command, without wait: false.',
    build: b => { b.conv.kind = 'bark'; b.line.do = [{ cmd: 'wave', args: { who: 'ann' } }] } },
  { folder: 'option-redundant-once', codes: ['option.redundant_once'], description: 'A once option also gates on not seen() of itself.',
    build: b => {
      const o = option(b, { once: true })
      o.when = `not seen(${o.uid})`
      b.insertAfterLine(choice(b, [o, option(b)]))
    } },

  // ── text ──
  { folder: 'text-unbalanced', codes: ['text.unbalanced'], description: 'A variant\'s text opens { and never closes it.',
    build: b => { b.variant.text = 'Hello, {pc.name' } },
  { folder: 'text-placeholder-type', codes: ['type.mismatch'], description: 'A placeholder\'s expression adds a string to the int coins.',
    build: b => { b.variant.text = 'You have {coins + \' gold\'}.' } },
  { folder: 'text-syntax', codes: ['text.syntax'], description: 'A variant uses the unsupported ICU "number" form.',
    build: b => { b.variant.text = 'You have {coins, number}.' } },
  { folder: 'text-plural-not-numeric', codes: ['text.plural_not_numeric'], description: 'A plural is applied to the bool flag.a.',
    build: b => { b.variant.text = '{flag.a, plural, one {One.} other {Many.}}' } },
  { folder: 'text-select-bad-type', codes: ['text.select_bad_type'], description: 'A select is applied to the int coins.',
    build: b => { b.variant.text = '{coins, select, one {One.} other {Many.}}' } },
  { folder: 'text-missing-other', codes: ['text.missing_other'], description: 'A plural has no other case.',
    build: b => { b.variant.text = 'You have {coins, plural, one {# coin}}.' } },
  { folder: 'text-unknown-select-key', codes: ['text.unknown_select_key'], description: 'A select on Mood has a key "angry", which is not a member.',
    build: b => { b.variant.text = '{mood, select, calm {Fine.} angry {Grr.} other {Hm.}}' } },

  // ── interruptions ──
  { folder: 'interrupt-resume-ignored', codes: ['interrupt.resume_ignored'], description: 'The conversation names an on_resume entry but keeps the default interrupt policy (abandon), so it is never played.',
    build: b => { b.conv.entries.again = b.line.uid as string; b.conv.on_resume = 'again' } },

  // ── rules ──
  { folder: 'rule-recursive', codes: ['rule.recursive'], description: 'Two rules call each other, so evaluating either would never end.',
    build: b => {
      b.files['rules/main.rules.json'] = { ...HEADER, rules: {
        'odd': { params: [{ name: 'n', type: 'int' }], returns: 'bool', expr: 'n != 0 and even(n - 1)' },
        'even': { params: [{ name: 'n', type: 'int' }], returns: 'bool', expr: 'n == 0 or odd(n - 1)' },
      } }
    } },

  // ── tags ──
  { folder: 'tag-unknown', codes: ['tag.unknown'], description: 'The Line is tagged "kind" without its namespace (tone:kind), and the dispatch block names "greet", which the dispatch namespace does not declare.',
    build: b => { b.line.tags = ['kind']; b.conv.dispatch = { entity: 'ann', tags: ['greet'] } } },

  // ── layout ──
  { folder: 'layout-unknown-uid', codes: ['layout.unknown_uid'], description: 'The layout file positions a node uid the conversation does not have.',
    build: b => { b.files['dialogue/main.layout.json'] = { ...HEADER, positions: { [b.uid('n')]: { x: 0, y: 0 } } } } },
  { folder: 'layout-bad-color', codes: ['layout.bad_color'], description: 'A backdrop\'s color is a CSS colour ("#3b5b7a") instead of a swatch name.',
    build: b => { b.files['dialogue/main.layout.json'] = { ...HEADER, backdrops: [{ uid: b.uid('b'), x: 0, y: 0, w: 300, h: 200, color: '#3b5b7a' }] } } },
  { folder: 'scenario-no-partner', codes: ['scenario.no_partner'], description: 'The conversation is played with a Person partner, and its scenario names none.',
    build: b => { b.conv.partner = 'ref:Person'; b.files['dialogue/main.layout.json'] = { ...HEADER, scenarios: [{ uid: b.uid('s'), title: 'No one to talk to' }] } } },
]

/** The files of one case, as path → text. */
export function buildCase(c: NegativeCase): Record<string, string> {
  const b = base()
  c.build(b)
  for (const path of Object.keys(b.files)) if (!classifyPath(path)) throw new Error(`case ${c.folder}: unclassifiable path ${path}`)
  const out: Record<string, string> = formatFiles(b.files)
  Object.assign(out, b.raw)
  return out
}

/** The CASES.json document. */
export function casesDocument(): string {
  const doc = NEGATIVE_CASES.map(c => ({ folder: c.folder, codes: c.codes, description: c.description }))
  return JSON.stringify(doc, null, 2) + '\n'
}
