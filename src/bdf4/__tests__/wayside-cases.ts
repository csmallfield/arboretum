/*
 * wayside-cases.ts — which conformance cases examples/wayside.expected.json
 * holds, and the named setups that reach every runtime feature.
 *
 * The cases are generated, not hand-written (examples.test.ts runs them
 * through the reference runtime):
 *
 *   1. every conversation that can be started (not a topic: topics are
 *      reached through their callers) explored from the default state,
 *      started with the partner / roles in START_DEFAULTS;
 *   2. every scenario in Wayside's layout files, explored;
 *   3. every dispatch query an NPC can make: find(entity, "talk") explored,
 *      bark(entity, "bark") played;
 *   4. EXPLORES and CASES below: named setups and fixed playthroughs for the
 *      features the default state does not reach.
 */

import type { ConformanceCase, Input, Run, StartSpec } from '../conformance'
import { explore, runScript } from '../conformance'
import { scenarioStart, type Setup } from '../mock-host'
import type { Project } from '../model'
import type { Program } from '../program'

/** How each conversation is started at top level (who it is with, which roles are bound). Topics are never started. */
export const START_DEFAULTS: Record<string, Omit<StartSpec, 'conversation'>> = {
  'barks/marta_barks': { partner: 'marta' },
  'barks/patron_barks': { partner: 'dov' },
  'inn/cellar_dispute': { roles: { brawler: 'dov' } },
  'inn/marta_greeting': { partner: 'marta' },
  'inn/patron_greeting': { partner: 'oskar' },
  'road/bryn_farewell': { partner: 'bryn' },
  'road/bryn_pedlar': { partner: 'bryn' },
}

const start = (conversation: string, inputs: (number | string)[], over: Omit<StartSpec, 'conversation'> = {}): Run =>
  ({ start: { conversation, ...START_DEFAULTS[conversation], ...over }, inputs })

interface ExploreSpec { label: string; run: Run; setup?: Setup; prefix?: Input[]; maxDecisions?: number; maxPaths?: number }

/** Named setups explored like the defaults. */
export const EXPLORES: ExploreSpec[] = [
  { label: 'inn/marta_greeting (a regular with wits, stormy night)', setup: { variables: { 'stats.wits': 5, 'world.weather': 'storm', 'marta.rep': 'friend', 'marta.met': true } },
    run: start('inn/marta_greeting', []), maxDecisions: 2, maxPaths: 12 },
  { label: 'shared/barter from Marta\'s hub (a friend: the start entry, a discount)', setup: { variables: { 'marta.rep': 'friend' }, functions: { 'has_item(rope)': true } },
    run: start('inn/marta_greeting', []), prefix: [4], maxDecisions: 4 },
  { label: 'inn/room_for_night from Marta\'s hub (late, short of coin)', setup: { variables: { 'world.hour': 23, coins: 5 } },
    run: start('inn/marta_greeting', []), prefix: [0], maxDecisions: 4 },
]

/** Fixed playthroughs. Option indexes refer to the menu as shown at that point. */
export const CASES: Omit<ConformanceCase, 'transcript'>[] = [
  { name: 'both merchants through shared/barter', runs: [
    start('inn/marta_greeting', [4, 1, 7]),
    { find: { entity: 'bryn', tag: 'talk' }, inputs: [0, 0, 4] },
  ] },
  { name: 'after_change retry: a failure changes the input, so the check is tried again; then it is remembered', runs: [
    start('road/bryn_pedlar', [1, 'failure', 1, 'failure', 1, 'roll', 4]),
  ] },
  { name: 'a fumble sends Bryn packing: a jump to another conversation', runs: [
    start('road/bryn_pedlar', [1, 'fumble']),
  ] },
  { name: 'the deferred fight, then Marta hears about it', runs: [
    start('inn/cellar_dispute', [1]),
    start('inn/marta_greeting', [7], { entry: 'after_cellar' }),
  ] },
  { name: 'included topics run and return to the menu; the once topic disappears', runs: [
    start('inn/marta_greeting', [6, 5, 6]),
  ] },
  { name: 'Old Dov barks six times: a shuffle bag over the variants that pass', runs: [
    ...Array.from({ length: 6 }, (): Run => ({ bark: { entity: 'dov', tag: 'bark' } })),
  ] },
  { name: 'Marta busy: her own barks cycle while rounds are on', setup: { variables: { 'inn.rounds': 2 } }, runs: [
    ...Array.from({ length: 4 }, (): Run => ({ bark: { entity: 'marta', tag: 'bark' } })),
    { bark: { entity: 'oskar', tag: 'bark' } },
  ] },
  { name: 'save and restore inside a call and back at the hub', runs: [
    start('inn/marta_greeting', [4, 'reload', 1, 'reload', 7]),
  ] },
  { name: 'renting late with five coins: locked, haggled, refused', setup: { variables: { 'world.hour': 23, coins: 5 } }, runs: [
    start('inn/marta_greeting', [0, 1, 'success', 1, 7]),
  ] },
  { name: 'renting with a full purse: the room option is gone afterwards', setup: { variables: { coins: 20 } }, runs: [
    start('inn/marta_greeting', [0, 0, 6]),
  ] },
  { name: 'the ledger comes home', setup: { variables: { 'quest.ledger': 'offered' }, functions: { 'has_item(ledger)': true, 'item_count(ledger)': 1 } }, runs: [
    start('inn/marta_greeting', [2, 6]),
  ] },
  { name: 'the bottle under the counter: retry always, computed then imposed', setup: { variables: { 'stats.wits': 5 } }, runs: [
    start('inn/marta_greeting', [3, 'roll', 3, 'failure', 7]),
  ] },
  { name: 'a friendly patron, three times: the cycle carries over between conversations', setup: { variables: { 'oskar.rep': 'friend' } }, runs: [
    { find: { entity: 'oskar', tag: 'talk' } }, { find: { entity: 'oskar', tag: 'talk' } }, { find: { entity: 'oskar', tag: 'talk' } },
  ] },
  { name: 'retry never: the cellar check is remembered from one conversation to the next', setup: { seed: 11 }, runs: [
    start('inn/cellar_dispute', [0, 'roll']), start('inn/cellar_dispute', [0, 'roll']),
  ] },
  { name: 'per-partner memory: the once topic asked of Marta is still offered by Bryn, then gone for him too', runs: [
    start('inn/marta_greeting', [6, 6]),
    { find: { entity: 'bryn', tag: 'talk' }, inputs: [3, 3] },
  ] },
  { name: 'per-partner memory: a retry-never haggle in shared/barter is remembered per merchant', setup: { seed: 5 }, runs: [
    start('inn/marta_greeting', [4, 2, 'failure', 3, 7]),
    { find: { entity: 'bryn', tag: 'talk' }, inputs: [0, 2, 'roll', 3, 4] },
    start('inn/marta_greeting', [4, 2, 'roll', 3, 7]),
  ] },
  { name: 'abandoned by a new start(): the fight queued in the cellar is delivered before Marta speaks', runs: [
    start('inn/cellar_dispute', [1, 'leave']),
    start('inn/marta_greeting', [7]),
  ] },
  { name: 'a bark mid-dialogue sees the dialogue\'s run scope in its dispatch when only; stop() abandons with the fight delivered and run scope reset', runs: [
    start('inn/marta_greeting', [1, 'leave']),
    { bark: { entity: 'marta', tag: 'bark' } },
    start('inn/cellar_dispute', [1, 'stop']),
  ] },
  { name: 'ERROR PATH: start() refuses a topic, a missing partner and a partner of the wrong type', runs: [
    start('shared/common_topics', [], { partner: 'marta' }),
    start('inn/marta_greeting', [], { partner: undefined }),
    start('inn/marta_greeting', [], { partner: 'ale' }),
  ] },
]

/** Cases that exercise an error path on purpose; every other case must end with errors=0. */
export const isErrorPath = (c: Pick<ConformanceCase, 'name'>) => c.name.startsWith('ERROR PATH: ')

const ENTITIES = ['bryn', 'dov', 'marta', 'oskar']

export function waysideCases(project: Project, program: Program): ConformanceCase[] {
  const out: ConformanceCase[] = []
  const startable = project.conversations.filter(conv => conv.file.kind !== 'topic')
  for (const conv of startable) {
    out.push(...explore(program, start(conv.address, []), { label: conv.address, maxDecisions: 5, maxPaths: 24 }))
  }
  for (const conv of startable) {
    for (const s of conv.layout?.scenarios ?? []) {
      const { setup, start: st } = scenarioStart(s)
      out.push(...explore(program, start(conv.address, [], st), { label: `${conv.address} (${s.title ?? s.uid})`, setup, maxDecisions: 4, maxPaths: 16 }))
    }
  }
  for (const entity of ENTITIES) {
    out.push(...explore(program, { find: { entity, tag: 'talk' } }, { label: `find ${entity} talk`, maxDecisions: 2, maxPaths: 4 }))
    out.push({ name: `bark ${entity}`, runs: [{ bark: { entity, tag: 'bark' } }], transcript: runScript(program, { runs: [{ bark: { entity, tag: 'bark' } }] }).transcript })
  }
  for (const e of EXPLORES) out.push(...explore(program, e.run, { label: e.label, setup: e.setup, prefix: e.prefix, maxDecisions: e.maxDecisions ?? 4, maxPaths: e.maxPaths ?? 16 }))
  for (const c of CASES) out.push({ ...c, transcript: runScript(program, c).transcript })
  return out
}
