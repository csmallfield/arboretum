/*
 * examples/branchingSampler.ts — one small conversation per branching pattern.
 *
 * This is the source of `examples/branching_sampler.bundle.bdf.json`, which
 * opens in the editor and is what the Godot sample game plays. Each
 * conversation isolates one mechanic so a runtime port can be checked pattern
 * by pattern; `examples/branching_sampler.expected.json` holds every
 * permutation of player decisions through each of them, generated from the
 * reference interpreter (see lib/conformance.ts).
 *
 * Regenerate both files with `npm run examples`.
 */
import type { ProjectFiles, DialogueEntry, BdfLink, BdfCheck, Conversation } from '@/types/bdf'

/* ───────────── a compact authoring DSL ───────────── */

interface L { d: number; cond?: string; prio?: 'High' | 'Low'; branch?: 'default'; conv?: number }
interface E {
  id: number
  role?: DialogueEntry['role']
  /** speaker asset id (see CAST); choices default to the player character */
  who?: number
  text?: string
  cond?: string
  effect?: string
  vis?: 'hide' | 'locked'
  block?: boolean
  ends?: boolean
  policy?: 'first_true'
  variants?: string[]
  mode?: 'clamp' | 'cycle' | 'random'
  check?: Omit<BdfCheck, 'on_success' | 'on_failure'> & { success: number; failure: number }
  /** editor node kind (Jump / Set / Event / Check) so the graph reads well */
  kind?: string
  to?: (number | L)[]
}

const PLAYER = 1, KEEPER = 2, GUARD = 3, SCRIBE = 4, NARRATOR = 5

let nextLink = 9000
const kinds: Record<string, { kind: string }> = {}

function conv(id: number, title: string, entries: E[]): Conversation {
  return {
    id, title, root_entry_id: entries[0].id,
    entries: entries.map((e, i): DialogueEntry => {
      const role = e.role ?? 'say'
      const links: BdfLink[] = (e.to ?? []).map(t => {
        const l: L = typeof t === 'number' ? { d: t } : t
        return {
          id: nextLink++, origin_conversation_id: id, origin_entry_id: e.id,
          destination_conversation_id: l.conv ?? id, destination_entry_id: l.d,
          ...(l.prio ? { priority: l.prio } : {}),
          ...(l.cond ? { condition: l.cond } : {}),
          ...(l.branch ? { branch: l.branch } : {}),
        }
      })
      const kind = e.kind ?? (e.check ? 'skill_check' : undefined)
      if (kind) kinds[`sampler:${e.id}`] = { kind }
      const who = e.who ?? (role === 'choice' ? PLAYER : role === 'say' || role === 'hub' ? KEEPER : undefined)
      let check: BdfCheck | undefined
      if (e.check) {
        const { success, failure, ...rest } = e.check
        check = {
          ...rest,
          on_success: links.find(l => l.destination_entry_id === success)!.id,
          on_failure: links.find(l => l.destination_entry_id === failure)!.id,
        }
      }
      return {
        id: e.id, conversation_id: id, role,
        ...(who !== undefined ? { speaker_module: 'cast', speaker_ref: who } : {}),
        ...(e.vis ? { visibility: e.vis } : {}),
        fields: e.text !== undefined ? [{ title: 'Text', value: e.text, type: 'Text' }] : [],
        ...(e.cond ? { condition: e.cond } : {}),
        ...(e.effect ? { effect: e.effect } : {}),
        ...(check ? { check } : {}),
        ...(e.policy ? { link_policy: e.policy } : {}),
        ...(e.block ? { false_condition_action: 'Block' as const } : {}),
        ...(i === 0 ? { is_root: true } : {}),
        ...(e.ends ? { ends_conversation: true } : {}),
        ...(e.variants ? { menu_variants: e.variants } : {}),
        ...(e.mode ? { menu_mode: e.mode } : {}),
        outgoing_links: links,
      }
    }),
  }
}

/* ───────────── the conversations ───────────── */

const conversations: Conversation[] = [

  // 1 ─ the baseline: lines in a row, nothing to decide.
  conv(100, '01 Linear — lines in sequence', [
    { id: 101, text: 'The inn is quiet tonight.', to: [102] },
    { id: 102, who: NARRATOR, text: 'Rain taps at the shutters.', to: [103] },
    { id: 103, text: 'Sit wherever you like.', ends: true },
  ]),

  // 2 ─ a fork that sets state, rejoins at a bottleneck, then reacts to it.
  conv(200, '02 Fork and rejoin — choices that are remembered', [
    { id: 201, who: GUARD, text: 'State your business at the gate.', to: [202, 203, 204] },
    { id: 202, role: 'choice', text: 'Just passing through, friend.', effect: "mood = 'calm'", to: [205] },
    { id: 203, role: 'choice', text: 'Why do you ask?', effect: "mood = 'wary'", to: [206] },
    { id: 204, role: 'choice', text: 'None of yours.', effect: "mood = 'angry'", to: [207] },
    { id: 205, who: GUARD, text: 'Fair enough.', to: [208] },
    { id: 206, who: GUARD, text: 'Because it is my job to ask.', to: [208] },
    { id: 207, who: GUARD, text: 'Watch your tongue.', to: [208] },
    { id: 208, who: GUARD, text: 'Gate closes at dusk.', to: [209] },
    { id: 209, role: 'branch', to: [{ d: 210, cond: "mood == 'angry'" }, { d: 211, cond: "mood == 'wary'" }, { d: 212, branch: 'default' }] },
    { id: 210, who: GUARD, text: 'And I will remember your face.', ends: true },
    { id: 211, who: GUARD, text: 'No offence meant.', ends: true },
    { id: 212, who: GUARD, text: 'Safe travels.', ends: true },
  ]),

  // 3 ─ options gated by state: hidden, locked, item-gated, and one that spends.
  conv(300, '03 Gated options — hidden, locked, and paid', [
    { id: 301, text: 'What will it be? You have {gold} {gold == 1 ? \'coin\' : \'coins\'}.', to: [302, 303, 304, 305, 306] },
    { id: 302, role: 'choice', text: 'A bowl of stew. (5 coins)', cond: 'gold >= 5', vis: 'locked', effect: 'gold -= 5', to: [307] },
    { id: 303, role: 'choice', text: 'The private room. (50 coins)', cond: 'gold >= 50', vis: 'hide', effect: 'gold -= 50', to: [308] },
    { id: 304, role: 'choice', text: 'The usual, on my tab.', cond: "rep >= 'Known'", vis: 'locked', to: [309] },
    { id: 305, role: 'choice', text: 'I found this key in the yard.', cond: "has_item('brass_key')", vis: 'hide', effect: "rep = 'Trusted'", to: [310] },
    { id: 306, role: 'choice', text: 'Nothing, thanks.', to: [311] },
    { id: 307, text: 'Stew it is.', to: [301] },
    { id: 308, text: 'Up the stairs, last door.', ends: true },
    { id: 309, text: 'Of course. I will add it to the slate.', ends: true },
    { id: 310, text: 'The cellar key! I owe you one.', to: [301] },
    { id: 311, text: 'Suit yourself.', ends: true },
  ]),

  // 4 ─ hub and spoke: a menu you return to, topics that disappear once asked.
  conv(400, '04 Hub and spoke — a menu you come back to', [
    { id: 401, role: 'hub', text: 'What do you want to know?', mode: 'cycle',
      variants: ['What do you want to know?', 'Anything else?', 'Still here?'], to: [402, 403, 404, 405] },
    { id: 402, role: 'choice', text: 'Which road leads north?', cond: 'not topic.road', effect: 'topic.road = true', to: [406] },
    { id: 403, role: 'choice', text: 'Who owns this inn?', cond: 'not topic.inn', effect: 'topic.inn = true', to: [407] },
    { id: 404, role: 'choice', text: 'Heard any rumours?', to: [408] },
    { id: 405, role: 'choice', text: 'That is all.', to: [409] },
    { id: 406, text: 'Past the mill, then keep the river on your left.', to: [401] },
    { id: 407, text: 'I do. Twenty years this spring.', to: [401] },
    { id: 408, text: '{visit_count(408) == 1 ? \'They say the mill is haunted.\' : \'Same as before: the mill.\'}', to: [401] },
    { id: 409, text: '{topic.road and topic.inn: You ask good questions. | Come back if you think of more.}', ends: true },
  ]),

  // 5 ─ a silent Branch node routing on an enum; run it twice to see it move.
  conv(500, '05 Branch node — routing on quest stage', [
    { id: 501, role: 'branch', to: [
      { d: 502, cond: "quest.stage == 'offered'" }, { d: 503, cond: "quest.stage == 'active'" },
      { d: 504, cond: "quest.stage == 'done'" }, { d: 505, branch: 'default' }] },
    { id: 502, who: SCRIBE, text: 'Have you decided about the ledger?', to: [506, 507] },
    { id: 503, who: SCRIBE, text: 'Any sign of the ledger yet?', to: [508, 509] },
    { id: 504, who: SCRIBE, text: 'The guild thanks you again.', ends: true },
    { id: 505, who: SCRIBE, text: 'You look capable. Our ledger has gone missing.', effect: "quest.stage = 'offered'", to: [506, 507] },
    { id: 506, role: 'choice', text: 'I will find it.', effect: "quest.stage = 'active'", to: [510] },
    { id: 507, role: 'choice', text: 'Let me think about it.', to: [511] },
    { id: 508, role: 'choice', text: 'Here it is.', cond: "has_item('ledger')", vis: 'locked', effect: "quest.stage = 'done'", to: [512] },
    { id: 509, role: 'choice', text: 'Still looking.', to: [511] },
    { id: 510, who: SCRIBE, text: 'Start with the cellar.', ends: true },
    { id: 511, who: SCRIBE, text: 'Do not take too long.', ends: true },
    { id: 512, who: SCRIBE, text: 'Remarkable. Every page intact.', ends: true },
  ]),

  // 6 ─ checks: a dice roll you can retry, and a flat one-shot threshold.
  conv(600, '06 Checks — dice, thresholds, retry and one-shot', [
    { id: 601, who: GUARD, text: 'The door stays shut. Captain\'s orders.', to: [602, 603, 604, 605] },
    { id: 602, role: 'choice', text: '[Charm] Surely the captain meant other people.', to: [606, 607],
      check: { input: 'skill.charm', resolution: '2d6', difficulty: 9, persistence: 'retryable', success: 606, failure: 607 } },
    { id: 603, role: 'choice', text: '[Lockpick] Try the side door.', to: [608, 609],
      check: { input: 'skill.lockpick', resolution: 'flat', difficulty: 'door_difficulty - (flag.oiled ? 1 : 0)', persistence: 'one_shot', success: 608, failure: 609 } },
    { id: 604, role: 'choice', text: 'Oil the hinges first.', cond: 'not flag.oiled', effect: 'flag.oiled = true', to: [610] },
    { id: 605, role: 'choice', text: 'Give up.', to: [611] },
    { id: 606, who: GUARD, text: 'Ha. Go on, then. Quickly.', effect: 'flag.door_open = true', ends: true },
    { id: 607, who: GUARD, text: 'Nice try.', to: [601] },
    { id: 608, who: NARRATOR, text: 'The side door clicks open.', effect: 'flag.door_open = true', ends: true },
    { id: 609, who: NARRATOR, text: 'The pick snaps. That lock will not be tried again.', to: [601] },
    { id: 610, who: NARRATOR, text: 'The hinges take the oil without a sound.', to: [601] },
    { id: 611, who: GUARD, text: 'Wise.', ends: true },
  ]),

  // 7 ─ text that reacts: first meeting, visit counts, player descriptors.
  conv(700, '07 Reactive text — memory inside a line', [
    { id: 701, text: '{flag.met_keeper: Back again, {pc.Title} {pc.Name}. | A new face. Welcome.}', effect: 'flag.met_keeper = true; talk.turns += 1', to: [702] },
    { id: 702, text: 'That is {visit_count(701)} time{visit_count(701) == 1 ? \'\' : \'s\'} you have come to my counter.', to: [703, 704] },
    { id: 703, role: 'choice', text: 'Say that again?', effect: 'talk.turns += 1', to: [701] },
    { id: 704, role: 'choice', text: 'Good to know.', to: [705] },
    { id: 705, text: 'We spoke {talk.turns} turn{talk.turns == 1 ? \'\' : \'s\'} just now. Reputation: {rep}.', ends: true },
  ]),

  // 8 ─ silent machinery: Set, Event, a skipped line, a blocked line.
  conv(800, '08 Silent steps — set, event, pass through, block', [
    { id: 801, who: NARRATOR, text: 'You drop a coin in the shrine bowl.', to: [802] },
    { id: 802, role: 'silent', kind: 'set', effect: 'gold -= 1; luck += 2', to: [803] },
    { id: 803, role: 'silent', kind: 'event', text: 'play_chime', to: [804] },
    { id: 804, who: NARRATOR, text: 'This line only shows at night.', cond: 'world.night', to: [805, 806] },
    { id: 805, who: NARRATOR, text: 'A blocked line: you never see this by day.', cond: 'world.night', block: true, ends: true },
    { id: 806, who: NARRATOR, text: 'The bowl rings softly. Luck is now {luck}.', ends: true },
  ]),

  // 9 ─ which link wins: priority, link conditions, and first_true.
  conv(900, '09 Link order — priority, conditions, first match', [
    { id: 901, who: GUARD, text: 'Halt.', to: [{ d: 902, prio: 'Low' }, { d: 903, cond: "rep == 'Trusted'", prio: 'High' }, { d: 904 }] },
    { id: 902, who: GUARD, text: '(low priority) You should never hear this.', ends: true },
    { id: 903, who: GUARD, text: 'Oh, it is you. Go right in.', ends: true },
    { id: 904, who: GUARD, text: 'Papers.', policy: 'first_true', to: [{ d: 905, prio: 'Low' }, { d: 906, prio: 'High' }, 907] },
    { id: 905, role: 'choice', text: 'Run.', to: [908] },
    { id: 906, role: 'choice', text: 'Show the forged pass.', cond: "has_item('forged_pass')", to: [909] },
    { id: 907, role: 'choice', text: 'Show your real papers.', to: [910] },
    { id: 908, who: GUARD, text: 'Stop that one!', ends: true },
    { id: 909, who: GUARD, text: 'Hm. Looks in order.', ends: true },
    { id: 910, who: GUARD, text: 'Fine. Move along.', ends: true },
  ]),

  // 10 ─ leaving one conversation for another by link.
  conv(1000, '10 Jump — into another conversation', [
    { id: 1001, text: 'The scribe has been asking for you.', to: [1002, 1003] },
    { id: 1002, role: 'choice', text: 'Take me to them.', to: [1004] },
    { id: 1003, role: 'choice', text: 'Later.', to: [1005] },
    { id: 1004, role: 'silent', kind: 'goto', to: [{ d: 501, conv: 500 }] },
    { id: 1005, text: 'As you like.', ends: true },
  ]),

  // 11 ─ a conversation the player opens, and a single option offered alone.
  conv(1100, '11 Player opens — a choice as the root', [
    { id: 1101, role: 'choice', text: 'Excuse me. Is this seat taken?', to: [1102] },
    { id: 1102, who: SCRIBE, text: 'It is now.', to: [1103] },
    { id: 1103, role: 'choice', text: 'Thank you.', to: [1104] },
    { id: 1104, who: SCRIBE, text: 'Mind the ink.', ends: true },
  ]),
]

/* ───────────── the project ───────────── */

const asset = (id: number, external_id: string, name: string, extra: Record<string, string> = {}, is_pc = false) => ({
  id, type: 'Character', external_id, ...(is_pc ? { is_pc: true } : {}),
  fields: [{ title: 'Name', value: name, type: 'Text' as const },
    ...Object.entries(extra).map(([title, value]) => ({ title, value, type: 'Text' as const }))],
})
const item = (id: number, external_id: string, name: string) => ({
  id, type: 'Item', external_id, fields: [{ title: 'Name', value: name, type: 'Text' as const }],
})

export function buildBranchingSampler(): ProjectFiles {
  return {
    manifest: {
      kind: 'manifest', format: 'bdf', version: '0.3', project: 'Branching Sampler',
      template: 'template/types.bdf.json', libraries: ['library/cast.bdf.json'],
      content: [{ module_id: 'sampler', path: 'content/sampler.bdf.json', load_mode: 'eager' }],
      collision_policy: 'error', locales: ['en'],
      'x-editor': { entryMeta: kinds },
    },
    template: {
      path: 'template/types.bdf.json',
      doc: { kind: 'template', format: 'bdf', version: '0.3', module: 'core_template', asset_types: { Character: {}, Item: {} } },
    },
    libraries: [{
      path: 'library/cast.bdf.json',
      doc: {
        kind: 'library', format: 'bdf', version: '0.3', module: 'cast',
        assets: [
          asset(PLAYER, 'pc', 'Wren', { Title: 'Courier' }, true),
          asset(KEEPER, 'keeper', 'Innkeeper'),
          asset(GUARD, 'guard', 'Gate Guard'),
          asset(SCRIBE, 'scribe', 'Guild Scribe'),
          asset(NARRATOR, 'narrator', 'Narrator'),
          item(10, 'brass_key', 'Brass key'),
          item(11, 'ledger', 'Guild ledger'),
          item(12, 'forged_pass', 'Forged pass'),
        ],
        variables: [
          { name: 'gold', type: 'int', scope: 'global', default: 12, hint: 'Coins the player carries.' },
          { name: 'luck', type: 'int', scope: 'global', default: 0 },
          { name: 'rep', type: 'enum', scope: 'global', members: ['Stranger', 'Known', 'Trusted'], default: 'Stranger', hint: 'Standing at the inn; ordered.' },
          { name: 'mood', type: 'enum', scope: 'conversation', members: ['calm', 'wary', 'angry'], default: 'calm', hint: 'How the gate exchange went; resets each conversation.' },
          { name: 'quest.stage', type: 'enum', scope: 'global', members: ['none', 'offered', 'active', 'done'], default: 'none' },
          { name: 'topic.road', type: 'bool', scope: 'conversation', default: false },
          { name: 'topic.inn', type: 'bool', scope: 'conversation', default: false },
          { name: 'talk.turns', type: 'int', scope: 'conversation', default: 0 },
          { name: 'flag.met_keeper', type: 'bool', scope: 'global', default: false },
          { name: 'flag.oiled', type: 'bool', scope: 'global', default: false },
          { name: 'flag.door_open', type: 'bool', scope: 'global', default: false },
          { name: 'skill.charm', type: 'int', scope: 'global', default: 3 },
          { name: 'skill.lockpick', type: 'int', scope: 'global', default: 2 },
          { name: 'door_difficulty', type: 'int', scope: 'global', default: 3 },
          { name: 'world.night', type: 'bool', scope: 'global', default: false },
        ],
        computed_variables: [],
        resolution_models: [
          { name: '2d6', roll_fn: '2d6', auto_success: 'double-6', auto_fail: 'double-1', label: 'Two dice plus skill' },
          { name: 'flat', roll_fn: 'none', label: 'Skill meets difficulty, no roll' },
        ],
      },
    }],
    contents: [{
      module_id: 'sampler', path: 'content/sampler.bdf.json',
      doc: { kind: 'content', format: 'bdf', version: '0.3', module: 'sampler', base_id: 1, conversations },
    }],
  }
}

/** Starting states worth exploring beyond the defaults, per conversation id. */
export const SAMPLER_SETUPS: Record<number, { label: string; variables?: Record<string, number | string | boolean>; inventory?: Record<string, number> }[]> = {
  300: [{ label: 'rich, known, has key', variables: { gold: 60, rep: 'Known' }, inventory: { brass_key: 1 } }],
  500: [
    { label: 'quest offered', variables: { 'quest.stage': 'offered' } },
    { label: 'quest active, has ledger', variables: { 'quest.stage': 'active' }, inventory: { ledger: 1 } },
    { label: 'quest done', variables: { 'quest.stage': 'done' } },
  ],
  600: [{ label: 'skilled', variables: { 'skill.charm': 8, 'skill.lockpick': 3 } }],
  700: [{ label: 'already met', variables: { 'flag.met_keeper': true, rep: 'Trusted' } }],
  800: [{ label: 'at night', variables: { 'world.night': true } }],
  900: [
    { label: 'trusted', variables: { rep: 'Trusted' } },
    { label: 'has forged pass', inventory: { forged_pass: 1 } },
  ],
}
