# Common Dialogue State Checks — a conceptual starting kit

A grab-bag of the variables and tests that recur across branching-dialogue
systems. **None of this is standardized** — these are conventions, and every
name here only means something once your engine wires it up. Treat it as
vocabulary for *thinking* about dialogue mechanics, not an API.

The naming follows the convention already in your BDF examples: a lowercase
**namespace prefix** (`flag.`, `faction.`, `attr.`, …) keeps variables grouped
and readable in conditions, e.g. `flag.has_met_borin and faction.guild >= 'Accepted'`.

---

## The namespaces at a glance

| Prefix | Holds | Example |
|---|---|---|
| `flag.` | one-way booleans that latch true | `flag.met_greta` |
| `topic.` | "have we discussed X" booleans | `topic.asked_about_war` |
| `quest.` | quest stage / status | `quest.rescue == 'active'` |
| `faction.` | reputation standing (ordered enum) | `faction.guild >= 'Accepted'` |
| `attr.` | character attributes (for checks) | `attr.strength` |
| `skill.` / `social.` | competencies (for checks) | `social.diplomatic` |
| `mod.` | transient modifiers | `mod.drunk` |
| `world.` | global/world state | `world.day`, `world.is_night` |
| `pc.` | player identity / descriptors | `pc.Title`, `pc.class` |
| `npc.` | per-NPC relationship state | `npc.greta.trust` |

---

## 1. Acquaintance & relationship

The bread and butter — "do we know this person, and how do they feel."

- `flag.met_<npc>` — first-meeting latch. Set true the first time you talk.
  Gate the greeting on it: `{flag.met_greta: Back again. | Don't think we've met.}`
- `flag.greeted` — greeted *this session/visit* (resets per conversation entry).
  Distinct from `met_` which is permanent.
- `npc.<name>.trust` / `.affinity` / `.rapport` — a number that rises/falls with
  choices. Gate options: `npc.greta.trust >= 3`.
- `npc.<name>.is_ally` / `.is_hostile` — relationship booleans for big forks.
- `flag.owes_favor` / `flag.insulted_<npc>` — specific relational history.

## 2. Knowledge & topics ("have we talked about…")

Stops the player re-asking and lets NPCs reference prior talk.

- `topic.asked_about_<x>` — latch when a topic is chosen; then `hide` that choice
  with `condition: not topic.asked_about_war`.
- `flag.knows_<fact>` — the player has *learned* something (drives new options
  elsewhere): `flag.knows_traitor_identity`.
- `flag.told_<npc>_about_<x>` — you informed someone; they react differently.

## 3. Quest & progression

- `quest.<name>` as an **ordered enum**: `'unknown' → 'offered' → 'active' →
  'done' → 'failed'`. Test with `quest.rescue == 'active'`.
- `flag.<quest>_complete` — simple boolean alternative when stages are overkill.
- `world.act` / `world.chapter` — coarse story gating for whole branches.

## 4. Inventory & economy (engine builtins)

Your format already reserves builtins for these:

- `has_item('<id>')` — possession test: `has_item('guild_seal')`.
- `item_count('<id>') >= n` — quantity: `item_count('gold') >= 5`.
- `flag.can_afford` style — or just inline the count test on the choice.
- `flag.gave_<item>` — you handed something over (one-way).

## 5. Faction & reputation

- `faction.<name>` as an **ordered enum**
  (`Exiled < Hostile < Neutral < Accepted < Honored`) so comparisons work:
  `faction.mages_guild >= 'Accepted'`.
- `faction_rank('<name>')` — builtin numeric form if you prefer thresholds.

## 6. Stats, skills, attributes (the inputs to *checks*)

These feed a `check` node's **Input** rather than gating directly.

- `attr.strength`, `attr.agility`, `attr.charisma` — core attributes.
- `social.diplomatic`, `social.aggressive`, `skill.lockpick` — competencies.
- Derived/computed values (e.g. `social.diplomatic_effective` = base + mods) are
  good as a check Input so modifiers fold in automatically.

## 7. Visits & repetition (hub / re-entry control)

Directly relevant to hub loops. Your format reserves two builtins:

- `visited('<entry>')` — has this node been seen before (boolean).
- `visit_count('<entry>')` — how many times (number); branch a preamble on it:
  `visit_count('hub_tavern') == 0` → first-time line, else "Anything else?".
- Manual equivalent: a `flag.greeted` you set on first entry (what the Tavern
  example uses, for clarity). The builtins are cleaner once you trust them.
- **Once-only option** idiom: `condition: not flag.heard_rumor` + an
  `effect: flag.heard_rumor = true` on the same choice — it serves once then
  drops out of the menu.

## 8. World & time

- `world.is_night` / `world.time_of_day` (enum `dawn/day/dusk/night`).
- `world.day` (counter) for "come back tomorrow" gating.
- `world.weather`, `world.location` — ambient gating for flavor lines.

## 9. Transient modifiers & status

- `mod.drunk`, `mod.poisoned`, `mod.disguised` — temporary states that shift
  checks or unlock lines: `difficulty: 12 + (mod.drunk ? 2 : 0)`.
- `mod.in_combat`, `mod.intimidated` — situational gates.

## 10. Player identity & descriptors

- `pc.name`, `pc.Title`, `pc.LastName` — interpolated into text:
  `You must be {pc.Title} {pc.LastName}.`
- `pc.class`, `pc.race`, `pc.gender`, `pc.alignment` — branch on build/origin:
  `condition: pc.class == 'Mage'`.
- `pc.level` — gate advanced content.

---

## Patterns these enable (quick recipes)

- **Varying greeting:** `{flag.greeted: Anything else? | Welcome!}` + set
  `flag.greeted = true`.
- **Disappearing option:** choice `condition: not topic.asked_about_x`, effect
  `topic.asked_about_x = true`.
- **Locked-but-visible option:** `visibility: locked` +
  `condition: faction.guild >= 'Accepted'` (shows greyed when you don't qualify).
- **Skill-gated success:** a `check` with Input `social.diplomatic_effective`,
  routing `on_success` / `on_failure`.
- **Reputation fork:** `condition: faction.guild == 'Exiled'` for a hostile
  variant of the same hub.

---

### A note on naming discipline

Pick one convention and hold it: `flag.met_<npc>` (snake_case, verb-first reads
well as a question — "met greta?"). Keep permanent latches (`met_`) separate from
per-visit state (`greeted`). Use ordered enums for anything with degrees
(reputation, quest stage) so `>=` comparisons stay meaningful, and reserve plain
`flag.` booleans for true/false facts. Your engine's interpreter is the source of
truth — this kit just gives the truths consistent names.
