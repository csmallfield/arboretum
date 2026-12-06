# BDF 0.4 — design draft

**Status: accepted direction, in implementation.** 0.3 files are disposable,
so this is a clean break: no migration, no compatibility shims.

The five shaping decisions were ruled on 2026-12-05, five further rulings
and the remaining recommendations on 2026-12-06, and seven format changes
that running the format exposed were accepted the same day, as were the
seven game-integration recommendations (entities, runtime registration,
interruptions, rules, logic graphs, tags, game time) and five porting fixes
that the Godot port exposed (float printing, order without key order,
resting-point saves, the int range, uncounted host reads) and a sixth
(after_change compares printed values); all are recorded
in [§14](#14-decisions). [§19](#19-what-a-port-must-implement) lists what an
engine port must implement.

---

## 1. Goals

1. **Atomic elements.** Break branching dialogue into the smallest set of
   parts that compose, so graphs stay small and the usual exponential
   explosion is fought with state, reuse and local variation rather than more
   nodes.
2. **A complete engine contract.** A game integrates BDF by implementing a
   small, fixed interface. Everything else is data the format owns.
3. **Instant testing.** Any point in any conversation can be played in the
   editor, from a defined starting state, with no game running.
4. **Fallout 4 scale.** On the order of a hundred thousand voiced, localized
   lines across thousands of conversations, written by a team, shipped in a
   game that saves at any moment.

### Scale targets the design is held to

| Dimension | Target |
|---|---|
| Lines | 150,000 |
| Conversations | 10,000 |
| Variables | 20,000 |
| Writers working at once | 20, on git |
| Locales | 12 |
| Editor: open a project / open a conversation | under 3 s / under 200 ms |
| Runtime: memory | only the conversations in play are loaded |

### Non-goals

- Rendering, camera, animation, audio, UI layout. BDF names them through
  commands; the engine does them.
- Quest logic and world simulation. BDF reads and writes game state through
  declared variables and functions; it does not own a quest system. It does
  let the game's systems share its conditions and decision graphs (rules,
  §9.3; logic graphs, §7.1), evaluated by the same runtime.
- A general scripting language. Expressions are side-effect-free; effects are
  assignments and commands, nothing more.

---

## 2. Principles

1. **The format owns what happens and in what order. The engine owns how it
   looks and sounds, and where game state lives.** If a writer needs to see or
   change it, it is in the format. If two games would do it differently, it is
   in the engine.
2. **Content and flow are separate atoms.** A node either says something or
   routes; never both.
3. **One way to do each thing.** One gate (`when`), one ordering rule (port
   order), one variation mechanism (variants), one reuse mechanism (call).
4. **State over structure.** A reusable node with a condition beats two
   copies of a branch.
5. **Everything is declared.** Variables, functions, commands, speakers,
   enums: declared once, validated everywhere, autocompleted in the editor,
   mockable in Playtest.
6. **Everything has a stable identity.** Nodes, lines, options, conversations
   carry permanent ids that survive edits, reordering and merges. Save games,
   translations and voice files hang off those ids.
7. **Files are for git.** Many small files, canonical formatting, no derived
   data stored, so two writers rarely touch the same file and diffs read
   cleanly.

---

## 3. What changes from 0.3

| 0.3 | 0.4 |
|---|---|
| Five roles: say, choice, hub, branch, silent | Eight node types in two groups (§5) |
| A choice is a node per option | A **Choice** node holds its options as rows, one output each |
| Conditions on entries *and* links; `false_condition_action`; `visibility`; `link_policy`; `priority` | One `when` per node or row; outputs are tried in port order |
| Hub + `menu_variants` + `menu_mode` | A Choice you loop back to; Line **variants** |
| `{cond: a \| b}` logic inside text | Variants; text keeps only `{value}` substitution |
| Silent entry with text = event name | Declared **commands** with typed arguments |
| Hardcoded builtin functions | Declared **functions**, implemented by the game |
| Check attached to a choice | **Check** node with named outcomes |
| Jump only | **Call** with return, and parameters |
| Sequential integer ids, link ids | Permanent short uids; links are just `next` references |
| One bundle file | A project directory, one file per conversation |
| Lenient expressions (bare words, loose equality) | Typed, strict |
| No line identity | Every line has an id; string tables and VO keyed on it |
| No save contract | Defined save state (§10.4) |

---

## 4. Project layout

```
my_game.bdf/
  project.json               name, format version, locales, source locale
  schema/                    declarations (§6) — any number of files, merged
    core.schema.json
    quests.schema.json
  entities/                  speakers, items, events, factions… (§6.6)
    commonwealth.entities.json
  rules/                     named, typed expressions shared with the game (§9.3)
    world.rules.json
  dialogue/                  one file per conversation, any folder depth
    diamond_city/
      piper_intro.conv.json
      market/arturo_shop.conv.json
    shared/
      barter.conv.json
  locales/                   translations, mirroring dialogue/ (§11)
    de/diamond_city/piper_intro.strings.json
  tests/                     scenarios and recorded playthroughs (§12)
    diamond_city/piper_intro.test.json
```

- **One conversation per file.** Its path is its address:
  `diamond_city/piper_intro`. Renames are tracked by the conversation's `uid`,
  so moving a file breaks nothing.
- **Editor data lives beside content, not in it.** Node positions, backdrops
  and collapsed state go in a sibling `piper_intro.layout.json`. Content diffs
  stay about content, and a build ignores layout files entirely.
- **Canonical JSON.** Fixed key order, two-space indent, one array element per
  line, trailing newline. The editor and a `bdf fmt` command produce identical
  bytes for identical content.
- **Order never comes from JSON key order (decided 2026-12-06, §14 #31).**
  Any tool may rewrite a JSON object with its keys in another order — many
  serializers sort them — so no meaning may hang on it. Whatever is ordered
  is an array: the `args` of functions and commands and the `params` of
  rules are lists of `{ "name", "type" }`. Every other object whose keys
  are user names (variables, entries, roles, params, a call's `args`, …) is
  a **map** and semantically unordered. The canonical writer orders a map's
  keys by declaration order where its keys name the members of an ordered
  declaration — a `cmd` action's `args` by the command's declared args, a
  Check's `outcomes` and a model's `auto` by the model's `outcomes` — and
  every other map in ascending code-point order of its keys. (Canonical form
  therefore does not keep an author's order for maps; reference:
  `format.ts`.)
- **Nothing derived is stored.** Indexes (who references what, where a
  variable is used) are built on load and may be cached in a git-ignored
  `.bdfcache/`.

**Decided — source and build are different things.** JSON files are the
source of truth: the only thing anyone edits, commits or reviews. A build
compiles them one way into what a game loads (§10.3). The relationship is
`.usda` to `.usdc`: one readable and diffable for authoring, one fast for
consumption, the same data. SQLite is the intended build and editor-index
format once content is large enough to need it; it is never a source, because
a binary file cannot be merged or reviewed in git. A hand-writable text syntax
was considered and set aside in favour of a script view in the editor that
reads and writes the same nodes.

### Identity

Every addressable thing carries a `uid`: 10 characters of base32, generated
once, never reused, never derived from content or position.

| Thing | Example | Used by |
|---|---|---|
| Conversation | `c_7h2k9m4q1x` | calls, dispatch, save state |
| Node | `n_3f8w0p5d2a` | `next` references, save state, visit counts |
| Line (a variant of a Line node, an option's text) | `l_9b4t6y1r8e` | string tables, VO files, `seen()` |
| Row (a Select case, a Choice include row) | `k_4d7f2m9q0x` | the editor: selection, wires and diagnostics that follow a reordered row |
| Board item (a layout backdrop or note) | `b_8t1w5c3n6h` | the editor: selection and moves |
| Scenario | `s_1a2b3c4d5e` | Playtest |

Rows and board items are editor identities: a build never copies them into
the pack, and no runtime reads them (§16 #99).

Random uids are what make twenty writers on git workable: two people adding
nodes to the same file never collide, and nothing renumbers.

---

## 5. The atoms

Eight node types. Three carry content, five route.

| Group | Node | Does |
|---|---|---|
| Content | **Line** | A speaker says one of its variants. |
| | **Choice** | The player picks one option. |
| | **Do** | Runs actions: assignments and commands. |
| Flow | **Select** | Takes one output by condition, at random, or in sequence. |
| | **Check** | Resolves a test and takes the output for its outcome. |
| | **Call** | Runs another conversation, then continues. |
| | **Jump** | Goes to another node or conversation; does not come back. |
| | **End** | Ends the conversation (or returns from a call). |

Common to every node:

```jsonc
{
  "uid": "n_3f8w0p5d2a",
  "type": "line",
  "when": "quest.ledger.stage >= Stage.active",   // optional gate
  "do":   [ /* actions run when the node is entered and passes its gate */ ],
  "tags": ["beat:greeting"],                       // declared <namespace>:<tag> (§6.7), for engine and search
  "note": "Writer's note; never shipped."
}
```

### 5.1 The gate rule

There is exactly one gate: `when`.

- A node whose `when` is false is **skipped**: no content, no actions, and
  flow continues through its default output as if it were not there. This is
  what makes an optional line cheap — no Select node needed.
- An **option** (a row of a Choice) whose `when` is false is not offered, or
  is offered locked, per its `if_unavailable`.
- Edges never carry conditions. To route on a condition, use Select.

### 5.2 Line

```jsonc
{
  "uid": "n_3f8w0p5d2a", "type": "line",
  "speaker": "piper",                 // an entity id, a role, partner or pc (§7)
  "pick": "first",                    // first | sequence | cycle | shuffle | random
  "variants": [
    { "uid": "l_9b4t6y1r8e", "when": "not seen(l_9b4t6y1r8e)",
      "text": "Blue! You made it to the city.",
      "direction": "relieved, a little breathless" },
    { "uid": "l_2c7n5v0k3j", "when": "piper.rep >= Rep.friend",
      "text": "Back again? Can't stay away, huh." },
    { "uid": "l_6m1x8q4z7h",
      "text": "What do you need, {pc.name}?" }
  ],
  "next": "n_5d2a3f8w0p"
}
```

- `pick` chooses among the variants whose `when` passes:
  `first` (top-most), `sequence` (each in turn, then stay on the last),
  `cycle`, `shuffle` (each once in random order, then reshuffle), `random`.
- A Line with one unconditioned variant is the common case and stays one
  short object.
- Variants replace 0.3's in-text logic and hub prompt variants, and are how
  barks are written (a single Line with `pick: shuffle`).
- If no variant passes, the Line is skipped like a failed gate.

### 5.3 Choice

```jsonc
{
  "uid": "n_5d2a3f8w0p", "type": "choice",
  "options": [
    { "uid": "l_4z7h6m1x8q", "text": "Tell me about the paper.",
      "once": true, "next": "n_aa11bb22cc" },
    { "uid": "l_0k3j2c7n5v", "text": "[Charisma] You could print my side of it.",
      "when": "special.charisma >= 4", "if_unavailable": "lock",
      "next": "n_dd33ee44ff" },
    { "uid": "l_8e9b4t6y1r", "text": "Goodbye.", "next": "n_end0000001" }
  ],
  "otherwise": "n_end0000001"
}
```

- One node, one output per option. A four-way fork is one node and four
  wires instead of five nodes.
- `once: true` removes the option after it has been picked (the
  "disappearing topic" of a hub). It is sugar for `when: not seen(<its uid>)`
  — so in a `per_partner` conversation it disappears for that partner only.
- `if_unavailable`: `hide` (default) or `lock` (shown, not selectable).
- `otherwise` is taken when no option is open, so a menu can never soft-lock.
  The validator requires it unless at least one option has no `when` and no
  `once`.
- A **hub** is a Choice whose branches lead back to it. No special node.
- Options may carry `do` actions and `tags` (for example a wheel slot or a
  tone: `"tags": ["tone:sarcastic"]`).

**Shared option sets (decided, §14).** At Fallout scale, NPCs share topics
("Any work?", "Let's trade."). An option row may be
`{ "uid": "k_…", "include": "shared/common_topics" }`, splicing in the options of the
Choice at that conversation's `start` entry, so shared and local options mix
in one menu.

- **Target.** An include may only target a conversation of `kind: "topic"`
  whose `start` entry is a Choice — a **topic set**. Because its options are
  meant to be mixed into other menus, the soft-lock rule above is waived for
  the Choice at a topic's `start` entry: it may have no `otherwise` and no
  always-open option. (Called rather than included, such a Choice that has
  nothing open and no `otherwise` returns to the caller with `result` `''`
  — see §7.)
- **Scope.** An included option's `when`, text and actions are evaluated in
  the *included* conversation's scope — its params at their defaults, no
  roles — with `partner` inherited from the including conversation (which
  must therefore declare a compatible partner if the topic declares one,
  §7). The include row's own `when` gates the whole set and is evaluated in
  the including conversation's scope.
- **Picking one runs the included conversation**, like a Call: from that
  option's `next`, inside the included conversation. When it ends (an End,
  whatever its `result`), control returns to the including Choice node,
  which is entered again exactly as if a wire led back to it (its `when`,
  `do` and count apply again) and so presents the menu again.
- Includes do not nest, and an include cannot target a conversation with
  roles or with params that lack defaults (an include binds nothing).

### 5.4 Do

```jsonc
{
  "uid": "n_aa11bb22cc", "type": "do",
  "do": [
    { "set": "flag.met_piper", "to": "true" },
    { "set": "caps", "op": "-=", "to": "50" },
    { "cmd": "play_anim", "args": { "actor": "piper", "clip": "hand_over_paper" } },
    { "cmd": "give_item", "args": { "item": "publick_occurrences", "count": "1" }, "wait": false }
  ],
  "next": "n_5d2a3f8w0p"
}
```

- Two kinds of action. **`set`** assigns a variable (`=`, `+=`, `-=`, `*=`,
  `/=`); `to` is an expression. **`cmd`** runs a declared command (§6.4);
  each argument is an expression.
- Actions run in order. A command the schema marks as blocking is awaited
  before the next action unless `wait: false`.
- **Deferred commands.** `"at": "end"` queues a command to run when the
  dialogue closes, whichever way it closes (§10.1 — its final End, or
  abandonment by a new `start()`, by `stop()` or by `interrupt()`):
  `{ "cmd": "start_combat", "args": { "with": "partner" }, "at": "end" }`.
  Insult an NPC mid-conversation and they attack when it is over, even if
  the game cuts the conversation short. Deferred commands run in the order
  they were queued and are part of save state. A **blocking** deferred
  command (a `fade` to black) is awaited when the dialogue reaches its End,
  before the dialogue's `end` step; an abandonment never waits (§10.1). A
  suspended dialogue's queue waits with it (§10.11). Assignments are never
  deferred: state changes apply as nodes run and stick even if the player
  walks away.
- Every node type accepts a `do` list, run on entry. The Do node exists for
  actions that stand alone.

### 5.5 Select

```jsonc
{
  "uid": "n_dd33ee44ff", "type": "select",
  "pick": "first",
  "cases": [
    { "uid": "k_1f4m8q2w6d", "when": "quest.ledger.stage == Stage.done",   "next": "n_..." },
    { "uid": "k_7c3x9b5n0h", "when": "quest.ledger.stage == Stage.active", "next": "n_..." },
    { "uid": "k_2z6t0r4y8e", "next": "n_..." }
  ]
}
```

- `pick: first` is if / else-if / else: the first case whose `when` passes.
  A case with no `when` is the default. A case whose `when` is empty (`""`,
  as an editor creates the first case of a new Select) is never taken and
  is the warning `flow.empty_when` until a condition is written (§16 #104).
- `random` (optionally weighted with `"weight": 3`), `sequence`, `cycle` and
  `shuffle` choose among the passing cases, as for Line variants.
- Replaces 0.3's branch node, link conditions, link priority and link policy.

### 5.6 Check

```jsonc
{
  "uid": "n_gg55hh66jj", "type": "check",
  "model": "d20_skill",
  "input": "skill.speech",
  "difficulty": "12 + (target.suspicious ? 3 : 0)",
  "retry": "never",                     // never | always | after_change
  "outcomes": { "success": "n_...", "failure": "n_..." }
}
```

- A node of its own, so any path can lead into a check, not only a choice.
- The model (declared in the schema, §6.5) names its outcomes. Two-outcome
  models are the norm; a model may declare more
  (`critical`, `success`, `failure`, `fumble`), and the node then has one
  output per outcome.
- `retry: never` remembers the first result for this node for the rest of the
  save — per partner in a `per_partner` conversation (§7, §10.7). `after_change` allows a retry once `input` or `difficulty` evaluates
  differently. **"Differently" means "prints differently"** (decided
  2026-12-06, §14 #35): the remembered values and the current ones are
  compared as the value printer prints them (§10.6, as floats — the model's
  type for both, §16 #19), and the save stores them as that text (§10.4).
  A float that comes back from a JSON round trip an ulp or a digit away
  therefore does not re-roll; a value the printer refuses prints as `?` and
  never counts as unchanged.
- The engine may resolve a check itself (to show a dice animation, to apply
  perks). See the contract, §10.

### 5.7 Call, Jump, End

```jsonc
{ "uid": "n_...", "type": "call", "target": "shared/barter",
  "entry": "open", "args": { "merchant": "arturo", "discount": "rep.arturo >= Rep.friend ? 10 : 0" },
  "next": "n_..." }

{ "uid": "n_...", "type": "call", "target": "shared/introduce", "partner": "danny",
  "next": "n_..." }

{ "uid": "n_...", "type": "jump", "target": "diamond_city/piper_office" }
{ "uid": "n_...", "type": "jump", "target": "#n_5d2a3f8w0p" }

{ "uid": "n_...", "type": "end", "result": "accepted" }
```

- **Call** runs another conversation and continues at `next` when it ends.
  Calls nest. This is the main weapon against duplication: a barter menu, a
  "who are you" exchange, a companion's standard reactions are written once.
- **Parameters.** A conversation may declare parameters (§7); the caller binds
  them with expressions. Inside, they read like local variables and can fill
  speaker roles.
- **Partner.** The callee's `partner` is the caller's, unless the Call (or a
  Jump to a conversation) hands over another entity with `"partner": "<entity
  expression>"`, type-checked against the callee's declared partner type
  (§7). An include always passes its own partner on and takes no `partner`
  member.
- **Jump** transfers without returning. `#uid` targets a node in the same
  file and exists to keep long wires off the canvas.
- **End** ends the current conversation. Inside a call it returns to the
  caller; `result` is then readable by the caller as `result` in its next
  node. At the top level it ends the dialogue and `result` is reported to the
  engine.
- A node with no `next` is an error, not an implicit end. Endings are always
  explicit, so a forgotten wire is always caught.

### 5.8 Editor-only nodes

Stored in the layout file, never built: **Scenario** (§12), **Note** and
**Backdrop**.

---

## 6. Declarations (the schema)

Everything a conversation may refer to is declared in `schema/`. The editor
uses the schema to validate, autocomplete and mock; a build embeds only what
the runtime needs.

### 6.1 Types

`bool`, `int`, `float`, `string`, named **enums**, and **refs** to
entities (`ref:<EntityType>`). An `int` is a signed integer in
**±(2^53 − 1)** and a `float` an IEEE-754 double that is never NaN or
infinite; anything that would leave that range is a failure (§10.6).

```jsonc
"enums": {
  "Rep":   { "members": ["hostile", "wary", "neutral", "friend", "ally"], "ordered": true },
  "Stage": { "members": ["none", "offered", "active", "done"], "ordered": true },
  "Tone":  { "members": ["kind", "sarcastic", "aggressive"] }
}
```

An enum is declared once and shared by any number of variables. Only an
`ordered` enum may be compared with `<` and `>`; the order is the member order.

### 6.2 Variables

```jsonc
"variables": {
  "flag.met_piper":      { "type": "bool", "default": false, "scope": "save" },
  "caps":                { "type": "int",  "owner": "game", "access": "read_write" },
  "special.charisma":    { "type": "int",  "owner": "game", "access": "read" },
  "quest.ledger.stage":  { "type": "Stage", "default": "none", "scope": "save" },
  "talk.turns":          { "type": "int",  "default": 0, "scope": "run" }
}
```

- **`owner`**: `dialogue` (default — BDF stores it and includes it in save
  state) or `game` (the engine stores it; BDF asks for it through the
  contract). This is the answer to "format side or engine side" for state:
  the format declares the name and type either way, and `owner` says who
  keeps the value.
- **`scope`** for dialogue-owned variables: `save` (persists, the default)
  or `run` (lives for one run). A **run** is one dialogue session: it begins
  when `start()` starts a conversation at top level and lasts until that
  dialogue closes (§10.1) — through every Call, Jump and include it makes,
  so one run spans them all. Run-scope variables are reset to their starting
  values when a run begins and again when it closes. A `bark()` and a
  `run()` of a logic graph (§10.12) get a fresh, private run scope of their
  own, discarded when they end, and leave a running or suspended dialogue's
  run variables untouched; a suspended dialogue keeps its run scope until it
  resumes (§10.11). (There is no
  per-conversation scope: state that must outlive a call belongs to the run,
  state that must survive the dialogue is `save`.)
- **`access`** for game-owned variables: `read` (the default) or
  `read_write`. A game-owned variable is read-only to dialogue unless it says
  otherwise.
- **Per-entity variables.** Declared on an entity type and addressed
  through an entity: `rep` on `Character` is read as `piper.rep`, or
  `partner.rep`, or through a role, `merchant.rep`, or a ref-typed param,
  `seller.rep`. Without this, ten thousand variables named `rep.<npc>` are
  needed and generic conversations cannot be written. Any entity type may
  declare them (§6.6), dialogue-owned or game-owned like any variable: a
  game-owned one (`raid.stage` on an `Event`) is read and written through
  the host by entity id and name (§10). Each entity starts a dialogue-owned
  one at the declared `default` unless the entity overrides it (§6.6).
- **`partner`** is the reserved name for the entity the conversation is with
  (supplied at start, by dispatch, and passed on by Call, Jump and include).
  It reads like any entity: `partner.rep`, `partner.name` — in a conversation
  that declares its type (§7); elsewhere it is an unknown name.

**Game time belongs to the game (decided, §14 #29).** There is no scope
that lasts "for tonight" or "until the caravan leaves", because the format
would have to know what a day is. Expose time as a game-owned variable and
compare it with a value dialogue stores:

```jsonc
"world.day":       { "type": "int", "owner": "game" },                       // the game advances it
"Character": { "variables": { "last_served_day": { "type": "int", "default": 0 } } }
```

```jsonc
{ "set": "marta.last_served_day", "to": "world.day" }                       // when she serves you
{ "when": "marta.last_served_day == world.day", "text": "Back already?" }  // later the same day
```

### 6.3 Functions

```jsonc
"functions": {
  "has_item":   { "args": [ { "name": "item", "type": "ref:Item" } ], "returns": "bool" },
  "item_count": { "args": [ { "name": "item", "type": "ref:Item" } ], "returns": "int" },
  "has_perk":   { "args": [ { "name": "perk", "type": "string" } ],   "returns": "bool" },
  "distance":   { "args": [ { "name": "to", "type": "ref:Character" } ], "returns": "float",
                  "mock": "5.0" }
}
```

`args` is a list, in order: calls are positional (`distance(piper)`) and
bind by it (§4: order never comes from JSON key order). An argument may
carry a `doc`.

Functions are implemented by the game and must be free of side effects. BDF
itself provides only what it alone can know: `seen(uid)`, `count(uid)`,
`random()`, `random(min, max)`.

### 6.4 Commands

```jsonc
"commands": {
  "play_anim": { "args": [ { "name": "actor", "type": "ref:Character" }, { "name": "clip", "type": "string" } ],
                 "blocking": true, "doc": "Play a one-shot animation and wait for it." },
  "camera":    { "args": [ { "name": "shot", "type": "string" } ], "blocking": false },
  "give_item": { "args": [ { "name": "item", "type": "ref:Item" }, { "name": "count", "type": "int" } ] },
  "fade":      { "args": [ { "name": "to", "type": "float" }, { "name": "seconds", "type": "float" } ], "blocking": true }
}
```

A `cmd` action names its arguments (`"args": { "item": "lantern", "count":
"1" }`, a map, unordered); the declared list fixes the one order they are
evaluated, delivered to the host, printed in transcripts and saved in.

A command is the format's hook into the engine. Declaring it gives the editor
argument checking and autocomplete, gives Playtest a stub to log, and gives
the engine a fixed name to register a handler for. `blocking` says whether
dialogue waits by default.

### 6.5 Check models

```jsonc
"check_models": {
  "d20_skill": { "roll": "1d20", "compare": "roll + input >= difficulty",
                 "outcomes": ["success", "failure"],
                 "auto": { "success": "roll == 20", "failure": "roll == 1" } },
  "threshold": { "compare": "input >= difficulty", "outcomes": ["success", "failure"] },
  "d20_crit":  { "roll": "1d20", "compare": "roll + input >= difficulty",
                 "outcomes": ["critical", "success", "failure", "fumble"],
                 "pass": "success", "fail": "failure",
                 "auto": { "critical": "roll == 20", "fumble": "roll == 1" } }
}
```

An outcome is found by trying `auto` in outcome order, then `compare`: true
takes `pass`, false takes `fail`. With two outcomes they default to the first
and the last; a model with more outcomes must name them.

### 6.6 Entities

Everything dialogue names that is not a value — speakers, items, events,
factions, shops, locations — is an **entity**: an id, a type and field
values. Types are declared in the schema; any type may carry **per-entity
variables** (§6.2), dialogue-owned or game-owned, so `piper.rep`,
`raid.stage` and `minutemen.standing` are one mechanism: typed,
autocompleted, one declaration per *type* rather than per thing.

```jsonc
"types": {
  "Character": { "speaks": true, "fields": { "name": "string", "voice": "string" },
                 "variables": { "rep": { "type": "Rep", "default": "neutral" } } },
  "Item":      { "fields": { "name": "string" } },
  "Event":     { "variables": { "stage": { "type": "EventStage", "owner": "game", "mock": "quiet" } } },
  "Faction":   { "variables": { "standing": { "type": "int", "default": 0 } } }
}
```

- `"speaks": true` marks a type whose entities may be Line speakers.
- A game-owned per-entity variable is the game's state about that entity
  (an event system keeps its own stages); dialogue reads it, and writes it
  when `access` is `read_write`, through the host by entity id and name
  (§10).

Authored entities live in `entities/**/*.entities.json`. Each gives every
declared field of its type; exactly one is flagged as the player (`pc`).
Authored ids are identifiers and never contain `:` (`entity.bad_id`): that
namespace belongs to entities the game registers while it runs (§10.10),
such as a generated vendor `gen:vendor_4821`, which dialogue reaches only
through `partner`, roles and ref-typed params, never by name. An entity may
give its own starting values for the per-entity variables of its type:

```jsonc
"dov": { "type": "Character", "fields": { "name": "Old Dov", "voice": "dov" },
         "variables": { "rep": "wary" } }
```

Each name must be a dialogue-owned per-entity variable of the entity's type
(`entity.unknown_variable` otherwise; a game-owned one is
`struct.misplaced_member`, since the game supplies it) and each value a
literal of its type. The override replaces the declared `default` for that
entity only.

### 6.7 Tags

Tags are declared, in namespaces, so that dispatch tags and engine tags
cannot collide and a typo is an error:

```jsonc
"tags": { "dispatch": ["talk", "bark", "greeting"], "tone": ["kind", "sarcastic"], "beat": ["greeting"] }
```

**The rule:** a conversation's `dispatch.tags` hold bare tags of the
`dispatch` namespace — the only place dispatch reads tags, and what
`find(entity, tag)` takes. Every other tag (a node's, a variant's, an
option's) is written `<namespace>:<tag>`. An undeclared namespace or tag,
a bare tag outside `dispatch.tags`, or a namespaced one inside it is
`tag.unknown`. World state is never a tag: it is a game-owned variable or a
per-entity variable, so it is typed and usable in `when`.

---

## 7. Conversations

```jsonc
{
  "format": "bdf", "version": "0.4",
  "uid": "c_7h2k9m4q1x",
  "title": "Piper — first meeting at the gate",
  "kind": "scene",                          // scene | topic | bark | logic
  "partner": "ref:Character",               // who `partner` is; required to use it
  "memory": "global",                       // global | per_partner (§10.7)
  "interrupt": "suspend",                   // abandon (default) | suspend | never (§10.11)
  "on_resume": "after_interruption",        // an entry played when a suspended dialogue resumes
  "roles": { "guard": "ref:Character" },    // filled by the engine or a caller
  "params": { "discount": { "type": "int", "default": 0 } },
  "dispatch": {                             // optional, see §8
    "entity": "piper", "tags": ["greeting"],
    "when": "not flag.met_piper", "priority": 50
  },
  "entries": { "start": "n_3f8w0p5d2a", "after_fight": "n_..." },
  "nodes": [ /* … */ ]
}
```

- **Entries.** Named starting nodes. The engine starts a conversation at an
  entry (`start` by default); calls may name one.
- **Roles.** Named speaker slots. A Line's `speaker` may be an entity id, a
  role, a ref-typed param, `partner` or `pc`. Roles are what let one conversation serve many NPCs — every settler,
  every merchant, every guard — which at this scale is most of the game.
- **Params.** Typed values a caller passes in. A param of a `ref:<EntityType>`
  type is an entity head like a role (`seller.rep`, `seller.name`).
- **Kind.** `scene` (a normal conversation), `topic` (called or included,
  never started at top level), `bark` (one-shot ambient lines; the engine
  does not enter dialogue mode), `logic` (a decision graph with no content,
  §7.1).
  - A **topic** cannot have a `dispatch` block (`dispatch.kind`) and
    `start()` refuses it (runtime error `start.refused`). It is reached by a
    Call, a Jump or an include. When the Choice at a topic's `start` entry
    is entered (on a Call, or looped back to) and has no open option and no
    `otherwise`, the topic ends as at an End with no result: the caller
    continues with `result` `''`, and no error is reported — a topic set
    that has run dry simply returns.
- **Partner.** `"partner": "ref:<EntityType>"` declares the type of the entity
  the conversation is with. A conversation that uses `partner` anywhere — an
  expression, a text, a Line's `speaker`, a command argument — or has
  `memory: per_partner` must declare it; without the declaration `partner`
  is an unknown name there. There is no inference.
  - A `dispatch.entity` must be of the declared type (an entity id of that type,
    or the type itself) — `partner.mismatch`.
  - `start()` of a conversation that declares a partner requires a partner
    of that type; otherwise it is refused (`start.refused`) and nothing
    runs.
  - A Call, Jump or include from A into B, where B declares a partner,
    passes A's partner on: A must declare a partner (`partner.missing`) of
    B's type (`partner.mismatch`) — unless the Call or Jump hands over
    another entity with its own `partner` member (§5.7). A conversation with
    no declaration can still be called from one with a partner; the partner
    then simply passes through it unused.
- **Memory.** `"memory": "per_partner"` makes the conversation remember
  everything about its own nodes and lines — counts (`seen`/`count`),
  `once`, check results and pick state — separately for each partner, so a
  shared topic asked of one NPC is still offered by the next. The default,
  `global`, remembers once for everyone. A `per_partner` conversation must
  declare `partner` (`memory.needs_partner`). Defined in §10.7.
- **Interruptions.** `interrupt` says what `interrupt()` does while this is
  the *outermost* conversation of the running dialogue: `abandon` (default),
  `suspend` or `never`; `on_resume` names an entry played as a call when a
  suspended dialogue resumes ("Where were we?"). It must name an entry
  (`ref.unknown_entry`); without `interrupt: suspend` it is never played
  (`interrupt.resume_ignored`, a warning). Defined in §10.11.

### 7.1 Logic graphs

An event system's decisions are condition-gated graphs too — Select, Check
and Do with no speech — so they are conversations of `kind: "logic"`, made
in the same editor, validated by the same validator, run by the same
runtime:

```jsonc
{ "uid": "c_…", "title": "How the innkeeper takes the raid news", "kind": "logic", "partner": "ref:Character",
  "entries": { "start": "n_…" },
  "nodes": [
    { "uid": "n_sel", "type": "select", "cases": [
      { "when": "raid.stage == EventStage.at_gates", "next": "n_bar" },
      { "when": "partner.rep >= Rep.friend", "next": "n_steady" },
      { "next": "n_chk" } ] },
    { "uid": "n_bar", "type": "do", "do": [ { "cmd": "play_sound", "args": { "cue": "'alarm_bell'" } } ], "next": "n_end_bar" },
    { "uid": "n_chk", "type": "check", "model": "threshold", "input": "stats.grit", "difficulty": "3",
      "outcomes": { "success": "n_steady", "failure": "n_worried" } },
    { "uid": "n_end_bar", "type": "end", "result": "bar_the_door" }, … ] }
```

- Only Select, Check, Do, Call, Jump and End: a Line or Choice is
  `logic.content`. A blocking command needs `wait: false` (`logic.blocking`;
  a deferred one is allowed — it is awaited only if the graph was called
  from a dialogue that reaches its End).
- It may declare params, roles and a partner, like any conversation. It is
  never dispatched (`dispatch.kind`) or started (`start.refused`). Its
  calls and jumps may only enter other logic graphs (`logic.target`).
- A conversation may **Call** a logic graph and branch on its `result`;
  inside a dialogue it runs like any callee (its Checks rest on check
  steps). The host runs one directly with `run()` (§10.12), which resolves
  its Checks itself and returns its result and commands.

---

## 8. Dispatch: which conversation plays?

A Fallout-style game rarely starts a conversation by name. It asks "the
player talked to this NPC — what do they say?" and "this NPC wants to bark —
which line?". With ten thousand conversations that question must be answered
by the format, not hand-coded per NPC.

A conversation with a `dispatch` block registers itself as a candidate:

```jsonc
"dispatch": { "entity": "piper", "tags": ["greeting"], "when": "not flag.met_piper", "priority": 50 }
```

The runtime offers one query:

```
find(entity, tag) → the candidate with the highest priority whose `when` passes
```

`entity` may be a specific entity id, an entity type, or omitted (any entity) —
registered entities (§10.10) match by type like authored ones — so a
generic "settler greeting" and a specific "Piper after the trial" coexist and
the specific one wins on priority. A conversation that declares a partner
type (§7) may only name an entity of that type; the matched entity becomes its
partner. Topics and logic graphs are never dispatched. `tag` and
`dispatch.tags` are bare tags of the `dispatch` namespace (§6.7). Ties break on the more specific entity, then
on path order. The build emits a dispatch index so the query touches no
conversation files.

**⚖ Decision 3 — dispatch in the format.** Recommended as above. The
alternative is to leave selection entirely to the game, which keeps the format
smaller but means every project reinvents it and Playtest cannot answer "what
would this NPC say right now?".

---

## 9. Expressions and text

### 9.1 Expressions

Unchanged in shape from 0.3, tightened in meaning.

- Operators, lowest to highest: `c ? a : b`, `or`, `and`, `not`, comparisons
  `== != < <= > >=`, `+ -`, `* / %`, unary `-`.
- Literals: numbers, `'text'`, `true`, `false`, and enum members written
  `Enum.member` (`Stage.active`).
- **Strictly typed.** Every name must be declared. No bare words. No coercion
  between types: comparing an `int` with a `string` is an error at edit time,
  not a surprise at run time. `+` on strings concatenates; on numbers adds;
  mixed is an error.
- **No side effects.** Assignments exist only in `set` actions.
- Because types are known, the editor can type-check every `when`, every
  argument and every `to`, and the build compiles each expression once into
  a resolved, typed form (§10.3.1), so an engine port evaluates that and
  never parses.

### 9.2 Text

Text is prose plus substitution. No branching: what is said is chosen by
variants, never inside a text.

- `{expression}` inserts a value: `{pc.name}`, `{caps}`, `{merchant.name}`,
  `{price_of(lantern) - discount}`. The placeholder holds a full expression
  (§9.1), with the same names, types and failure rule (§10.5: a failed
  placeholder renders as `''`) as any other.
- Plurals and other grammar that depends on a value use ICU MessageFormat's
  plural and select forms, which translators and localization tools already
  understand:
  `You have {caps, plural, one {# cap} other {# caps}}.`,
  `{caps * 2, plural, one {# cap} other {# caps}}`.
- **Splitting.** A placeholder's expression ends at the first `,` or `}`
  that is *top-level* — outside parentheses and outside string literals —
  so `{larger(a, b), plural, …}` and `{name + ', ' + title}` both work. What
  follows a comma is `plural` or `select` and its cases.
- **Types.** A value part takes any type (all print, §10.6); a plural's
  expression must be a number; a select's an enum (keys must be members) or
  a string; both need an `other` case.
- Anything that changes *what is said* is a variant (§5.2), so each
  alternative is its own line with its own id, translation and recording.

**ICU plural/select in text (decided, §14).** The alternative, substitution
only, would push every plural into variants: simpler to implement and worse
for translators (languages with several plural forms would need variants the
source language does not have).

### 9.3 Rules

A game's own systems — events, an economy — gate their decisions on the same
state dialogue does. **Rules** let a condition be written once, in the
expression language, and used by both: `rules/**/*.rules.json` holds named,
typed expressions with optional typed params.

```jsonc
{ "format": "bdf", "version": "0.4",
  "rules": {
    "raid_news":    { "returns": "bool", "expr": "raid.stage >= EventStage.rumoured" },
    "haggle_bonus": { "params": [ { "name": "seller", "type": "ref:Character" } ], "returns": "int",
                      "expr": "seller.rep >= Rep.friend ? 2 : 0" },
    "vendor.price": { "params": [ { "name": "item", "type": "ref:Item" }, { "name": "seller", "type": "ref:Character" } ],
                      "returns": "int", "expr": "price_of(item) - haggle_bonus(seller)" }
  } }
```

- **Names** are dotted identifiers in the **function namespace**: a rule is
  called from any expression like a function, `vendor.price(lantern,
  partner)`, args positional in the order of its `params` list. A rule named like a
  declared function is `decl.duplicate`; like a builtin (`seen`, `count`,
  `random`) or a reserved word (`pc`, `partner`, `result`), `name.reserved`.
- **Scope.** A rule's expression sees schema variables, entities (`pc`
  included) and its own params — a ref-typed param is an entity head
  (`seller.rep`) — and nothing of a conversation: no `partner`, no roles, no
  `result`. `seen()`/`count()` may only name uids of `memory: global`
  conversations (`memory.needs_partner` otherwise), because per-partner
  memory is read with the current partner and a rule has none.
- **Types.** The expression is type-checked like any other and must fit
  `returns` (`type.mismatch`); calls to a rule are checked against its
  params like a function call.
- **No recursion.** A rule that calls itself, directly or through other
  rules, is `rule.recursive`, so evaluating a rule always ends.
- **Compiled** into the pack index (§10.3), each expression in the rule
  scope; a call compiles to the node kind `rule` (§10.3.1).
- **At run time** a rule is evaluated by the runtime with its params bound
  to the arguments. A failure inside a rule fails the expression that
  called it, with that site's fallback (§10.5): a failing rule in a `when`
  makes the gate false. The host evaluates rules directly with
  `evaluate()` (§10.12).
- Rules are authored in the project. The runtime contains no parser
  (§10.3.1), so an engine cannot evaluate a condition it invents at run
  time; that is the price of ports that only evaluate.

---

## 10. The engine contract

An integration implements a **host** with five responsibilities. Nothing else
in BDF requires engine code.

| # | The runtime asks the host to… | The host answers… |
|---|---|---|
| 1 | **present a line** — uid, speaker, rendered text, tags, direction | when it has finished (text shown, audio played, player advanced) |
| 2 | **present options** — each with uid, rendered text, locked flag, tags | which option was picked |
| 3 | **run a command** — name, evaluated arguments | for a blocking command, when it has finished |
| 4 | **read or write a game-owned variable** — a global one by name, a per-entity one by entity id and name; **call a function** | the value |
| 5 | **resolve a check** (optional) — model, input, difficulty | an outcome name; if not implemented the runtime rolls |

The reference implementation is `src/bdf4/runtime.ts` (a facade over one
module per concern, §19), with the contract as
types in `src/bdf4/host.ts`.

Plus what the host calls: **start**, **stop** and **find** (§10.1),
**save** and **restore** (§10.4), **register** and **unregister** (entities
created while the game runs, §10.10), **interrupt** and **resume**
(§10.11), and **evaluate** (a rule) and **run** (a logic graph) (§10.12). A
host may also implement the optional **ended**, told of every close of a
dialogue (§10.1).

### 10.1 Shape

The runtime is a pull state machine, as in 0.3. After each call it rests on
one **step**; the host handles it and calls back:

```
line      → advance()
options   → choose(index)                (a locked option cannot be chosen)
command   → command_done()               (only blocking commands become steps)
check     → check_done()                 accept the proposed outcome
            check_done(outcome)          impose one of the model's outcomes
end       → closed (result, or abandoned)
suspended → parked by interrupt() (§10.11); nothing runs until start() or resume()
```

A pull machine suits every engine: Godot awaits a signal between steps, Unity
runs it from a coroutine, a test harness loops over it.

- Every Check (outside a bark or a `run()`) rests on a `check` step carrying model, input, difficulty, the
  proposed outcome, and — when the runtime rolled — `roll` and each die. A
  host that does not care calls `check_done()` at once; a UI can show the
  dice; Playtest can impose any outcome. If the host implements
  `resolve_check`, its answer is the proposed outcome and nothing is rolled.
  A remembered result (§5.6 `retry`) is proposed with `remembered` set.
- A call that does not fit the current step (`advance()` on options, a
  locked or missing index, an outcome the model lacks) is refused with a
  runtime error and the runtime stays on the same step.
- `start(conversation, entry | node, partner, roles, args)` begins a dialogue
  at top level. A dialogue already running is **closed first, as
  abandoned** (below), then the new one starts — unless the running
  dialogue's outermost conversation is `interrupt: never`: then `start()`
  is refused and the running dialogue goes on (§10.11). A dialogue already
  past its End, awaiting deferred commands, has that wait cut short
  instead (below). A parked dialogue is not touched. `start()` refuses
  (runtime error `start.refused`, resting on `end`) a topic, a logic graph,
  and a conversation that declares a partner type when no partner of that
  type is given. `find(entity, tag)` answers dispatch (§8).
- **Closing.** A dialogue *closes* when it reaches its final End (or a dead
  end with no caller, §10.5) — a normal close — or when it is
  **abandoned**: by `start()` while it runs, by `stop()`, which abandons
  the running dialogue and rests on an `end` step marked `abandoned` (with
  nothing running, `stop()` does nothing), or by `interrupt()` under
  `interrupt: abandon` (§10.11). On every close, by any route and in this
  order: the deferred queue is delivered in queue order (§10.2); the run
  scope is reset (§6.2); the host is told the dialogue ended (`ended`,
  optional in the host contract: the End's `result` on a normal close,
  `abandoned` otherwise); the runtime rests on `end`.
  - On a **normal close**, each **blocking** deferred command is delivered
    with `wait` true and yielded as a `command` step; `command_done()`
    continues with the rest of the queue, and the dialogue's `end` step
    comes after the last one. Meanwhile the dialogue is *closing*: still
    running (the host has not been told it ended), its stack empty. `stop()`,
    `start()` or `interrupt()` while it is closing cut the wait short: the
    rest of the queue is delivered with `wait` false and the dialogue closes
    with its End's `result` (it did reach its End; only the waiting is cut).
  - On an **abandonment** nothing is waited for: a blocking deferred command
    is handed over with `wait` false and the host may still run it to
    completion on its own.
  - `restore()` does not close the dialogue it replaces (loading a save is
    not playing one: nothing is delivered).
- `bark(entity, tag)` plays a bark conversation without entering dialogue
  mode and returns its lines. It leaves a running dialogue untouched,
  including its run-scope variables: the bark runs in a fresh, private run
  scope, discarded when it ends (`find()`, and so the bark's dispatch
  `when`, sees the current state before that). A bark plays Lines and
  non-blocking commands. A Check in a bark is resolved by the runtime
  without yielding a step (remembered result, the host's `resolve_check`, or
  a roll — the proposal is taken). The first Choice or blocking command
  (blocking in the schema, not `wait: false`, not deferred) ends the bark
  there with runtime error `bark.stopped`; the blocking command is not
  delivered. The validator warns about both (`flow.choice_in_bark`,
  `flow.blocking_in_bark`); a Check in a bark is not warned about, since it
  is well defined. Deferred commands a bark queues are delivered when it
  ends, never waited for; the host is not told a bark ended (it is not a
  dialogue). Each Check a bark resolves is traced (a `% auto` line in a
  transcript, §17). A bark reports its End's `result`. `bark()` and `run()`
  swap the runtime's state while they play, so they are refused
  (`input.invalid`) when called from inside a host callback while the
  runtime is running; `evaluate()` may be called from anywhere.

### 10.2 Commands

- **Delivery.** Every command is handed to the host's `command(call)` at the
  moment it runs, in order, with its evaluated arguments — a list of
  `{ name, value }` in the command's declaration order — and two flags:
  `wait` and `deferred`. A blocking command
  (blocking in the schema and not `wait: false`) additionally makes the
  runtime rest on a `command` step until `command_done()`: the host starts
  it in `command`, the step is where dialogue waits for it. Non-blocking
  commands never become steps, so flow continues in the same pull — a host
  that needs to sequence them drains its own queue.
- Deferred commands (`at: "end"`) are evaluated when queued (so a role still
  names its entity) and handed to `command` with `deferred` set, in queue
  order, when the dialogue closes — at its End or when it is abandoned
  (§10.1). A blocking one keeps `wait` true and is awaited as a `command`
  step at a normal End; at an abandonment, in a bark and in a `run()` it is
  delivered with `wait` false.
- The runtime checks the name and argument types against the schema before
  delivering; an unknown command or an argument that fails is skipped with a
  runtime error (it can only come from a stale build).
- A host that has no handler for a declared command logs it and continues.
  Dialogue never hangs on a missing handler.
- Commands return nothing. `result` exists only in the node a Call
  continues to (§5.7).

### 10.3 Loading

A **build** (`bdf build`) compiles the project directory, one way, into what
the game loads. The build is deterministic, and Playtest runs through the same
compile step in memory, so what is tested is what ships. Two targets:

- **JSON pack** (first, and the fallback for engines without SQLite):

```
game.bdfpack/
  index.json            schema (runtime subset), entities, address → uid,
                        dispatch index, node/line uid → conversation uid, rules
  chunks/c_7h2k9m4q1x.json     one compiled conversation each
  strings/en/c_7h2k9m4q1x.json
```

  The index (`"format": "bdf-pack"`, `"version": 4`) keeps the schema minus
  docs and tags (variable and function `mock`s stay, so Playtest runs from
  the very pack a game ships), the authored entities minus notes, dispatch
  candidates pre-sorted per tag (priority, specificity, address) and the
  rules (params, `returns`, the expression compiled in the rule scope). A
  chunk is the conversation's nodes as in the source minus notes, text and
  translator context, plus its address, kind, roles, params, entries, the
  declared entity type of `partner`, its memory mode and its `interrupt`
  policy and `on_resume` entry (each present only when not the default). **Every expression is
  compiled** (§10.3.1): each `when`, `to`, argument, Check input and
  difficulty, dispatch `when`, check-model condition and function mock is a
  compiled node; a Line's `speaker` and a set target are compiled entity and
  target nodes; a compound assignment (`+=` …) is spelled out as a plain one
  (`x = x + e`), so a pack has no `op`; a command's `wait` is present
  (`true`) exactly when it blocks (blocking in the schema, not `wait:
  false` — a deferred one included, §10.2). Line text, compiled, is in the string
  table of each built locale (the source locale, and each locale
  `project.json` lists with its translations, §11): line uid →
  `{ "parts": [ … ] }`. **Order is never a map's key order** (§4): what is
  ordered is an array in the order that matters — the `args` of functions
  and commands and the `params` of rules as lists of `{ name, type }`, a
  `cmd` action's arguments as a list of `{ name, value }` in the command's
  declaration order, a Call's or Jump's `args` as such a list in ascending
  name order (the order they are evaluated in), the dispatch candidates,
  nodes, variants, options and cases — and **every map is written with its
  keys in ascending code-point order** and is only ever looked up, so a
  port never iterates a map to get an order. Every file is JSON built in a
  fixed order, so the same project — whatever the key order of its source
  files — gives byte-identical files (a test builds Wayside with every
  object's keys shuffled); a project with error diagnostics is refused. `buildPack(project, { debug: true })` adds each
  root expression's and text's source as `src` (Playtest shows it);
  shipped packs leave it out and **ports must ignore it**. Reference:
  `src/bdf4/build.ts`, `src/bdf4/pack.ts`; `examples/wayside.bdfpack/` is a
  built example.

- **SQLite pack** (added with the scale work, §15 step 7): one file with
  tables for conversations, nodes, lines, strings per locale and the dispatch
  index. Dispatch becomes an indexed query, text search is built in, and the
  runtime reads only the rows it needs. The editor uses the same database as
  its local index for search and references, rebuilt from the source files
  and git-ignored.

Either way the runtime loads the index at start and a conversation when it is
first entered, so memory follows what is in play, not the size of the game.
Layout, notes and tests are not built.

#### 10.3.1 Compiled expressions (the porting contract)

A pack never holds expression source a runtime must read. The build parses,
resolves and type-checks every expression and text (with the rules of §9
and §16 #6) and writes the result as a tree of JSON objects, one per node,
each tagged by `k`. A runtime evaluates these trees and nothing else: it has
no parser, no name resolution order and no type inference. Reference:
`src/bdf4/compiled.ts` (the types), `src/bdf4/compile.ts` (the compiler),
`src/bdf4/eval.ts` (the evaluator).

| `k` | Members | Evaluates to |
|---|---|---|
| `int` / `float` | `v` (a JSON number) | an int / a float value — `{"k":"float","v":5}` is 5.0 |
| `bool` / `str` | `v` | a bool / a string |
| `enum` | `enum`, `member`, `index` | the member; `index` is its position in the declaration |
| `entity` | `id` | a ref to that entity id (an entity-id literal) |
| `role` | `name` | a ref to the entity bound to that role of the current conversation |
| `partner` | — | a ref to the current partner |
| `pc` | — | a ref to the entity flagged as the player |
| `param` (as an entity head) | `name` | a ref-typed param of the current conversation or rule: the entity it is bound to |
| `var` | `name` | a dialogue-owned global variable |
| `game` | `name` | a game-owned global variable, through the host |
| `entity_var` | `of` (an entity node), `name` | a dialogue-owned per-entity variable of that entity |
| `entity_game` | `of`, `name` | a game-owned per-entity variable, through the host (`getEntityVariable(entity id, name)`) |
| `field` | `of`, `name` | that entity's field |
| `param` | `name` | a param of the current conversation (its default when unbound) or rule |
| `result` | — | `result` after a Call (§5.7) |
| `local` | `name`: `roll`, `input`, `difficulty` | a check model's own names |
| `seen` / `count` | `uid`, `memory` (`global` / `per_partner`) | count > 0 / the count, under the owning conversation's memory mode (§10.7) |
| `random` | — | a float in [0, 1): one draw |
| `random_int` | `min`, `max` | an int in [min, max]: one draw; fails if max < min or the span max − min + 1 is outside the int range |
| `call` | `fn`, `args` (a list, in declaration order) | the host's answer for that declared function |
| `rule` | `name`, `args` (a list, in declaration order) | the rule's expression (index `rules`), evaluated by the runtime with its params bound to the args, no partner, no roles; its value converted to `returns` (int widens to float); a failure inside fails the calling expression |
| `not` | `a` | logical not |
| `neg` | `type`, `a` | negation in `type` |
| `add` `sub` `mul` `div` `mod` | `type` (`int` / `float`), `a`, `b` | arithmetic in `type`: `int` needs two ints, truncates toward zero, `%` takes the dividend's sign; `float` converts both sides; `/` and `%` by zero fail, and so does a result outside the value range (§10.6) |
| `concat` | `a`, `b` | two strings joined |
| `eq` / `ne` | `a`, `b` | numbers numerically across int and float; other values by kind and value |
| `lt` `le` `gt` `ge` | `type` (`number` / `enum`), `a`, `b` | two numbers, or two members of one enum by their declaration index |
| `and` / `or` | `a`, `b` | short-circuit |
| `cond` | `test`, `then`, `else` | only the branch taken is evaluated |

- Every decision that depends on static types is made at build time and
  written into the node: int or float arithmetic (`type`), string `+`
  (`concat`), number or enum ordering (`type`). A `float` variable holding
  3 still divides as float, and `(c ? 1 : 2.5) / 2` is `0.5` either way.
- Every name is resolved to its kind: there is no lookup order at run time.
  An entity head is `role`, `entity`, `pc`, `partner` or a ref-typed
  `param`, tried at build time in that order (§16 #6).
- **The kind is the routing.** `var` / `entity_var` read and write
  dialogue-owned storage, `game` / `entity_game` go through the host; a
  runtime routes by `k`, never by looking the name up in the schema. A node
  whose kind disagrees with the declaration (a stale pack) fails
  (`eval.unresolved`). Conformance can tell (§17: the host interaction log).
- A **root** — the value of an expression member — may carry `src`, the
  source it was compiled from, in debug packs only. Ports ignore it.
- Failures (§10.5) are unchanged: a failure anywhere in a tree fails the
  whole expression and the site takes its fallback.
- **Texts** compile to `{ "parts": [ … ] }` with parts `{ "k": "lit", "v" }`
  (a literal run), `{ "k": "value", "e" }` (an expression, printed per
  §10.6), `{ "k": "hash" }` (`#`, the innermost plural's number) and
  `{ "k": "plural" | "select", "e", "cases" }`, where `cases` maps each key
  (`=N` normalised to `=` plus the printed integer, a plural category, an
  enum member or a string, and always `other`) to a list of parts. A
  plural tries `=` + the printed number, then the locale rule's category,
  then `other`; a select tries the member name or string, then `other`.
- **Actions** are `{ "set": <var | game | entity_var | entity_game>, "to":
  <root> }` (always a plain assignment) or `{ "cmd", "args"?: [ { "name",
  "value": <root> } … ], "wait"?: true, "at"?: "end" }`, args in the
  command's declaration order. A Call's or Jump's `args` are `[ { "name",
  "value": <root> } … ]` in ascending name order.

Worked example — Wayside's barter option `"when": "coins >= price_of(lantern) - discount"`,
where `coins` is a game-owned int, `price_of` returns an int, `lantern` is a
entity id and `discount` an int param:

```json
{ "k": "ge", "type": "number",
  "a": { "k": "game", "name": "coins" },
  "b": { "k": "sub", "type": "int",
         "a": { "k": "call", "fn": "price_of", "args": [ { "k": "entity", "id": "lantern" } ] },
         "b": { "k": "param", "name": "discount" } } }
```

and its text `"The lantern, {price_of(lantern) - discount, plural, one {# coin} other {# coins}}."`:

```json
{ "parts": [
  { "k": "lit", "v": "The lantern, " },
  { "k": "plural", "e": { "k": "sub", "type": "int", "a": { "k": "call", "fn": "price_of", "args": [ { "k": "entity", "id": "lantern" } ] }, "b": { "k": "param", "name": "discount" } },
    "cases": { "one": [ { "k": "hash" }, { "k": "lit", "v": " coin" } ], "other": [ { "k": "hash" }, { "k": "lit", "v": " coins" } ] } },
  { "k": "lit", "v": "." } ] }
```

### 10.4 Save state

```jsonc
{
  "format": "bdf-save", "version": 4,
  "content": "sha256 of the pack index",
  "entities": [ { "id": "gen:vendor_4821", "type": "Character", "fields": { "name": "Ansel" },
                  "variables": { "sells": true } } ],
  "variables": { "flag.met_piper": true, "piper.rep": "friend", "gen:vendor_4821.rep": "friend" },
  "seen":   { "l_9b4t6y1r8e": 1, "n_5d2a3f8w0p": 3, "l_4z7h6m1x8q@piper": 1 },
  "checks": { "n_gg55hh66jj": { "outcome": "failure", "input": "3", "difficulty": "12" } },
  "picks":  { "n_3f8w0p5d2a": { "cursor": 2, "order": [1, 0, 2] } },
  "random": 1015568748,
  "deferred": [ { "cmd": "start_combat", "args": [ { "name": "with", "value": "piper" } ], "node": "n_aa11bb22cc" },
                { "cmd": "fade", "args": [ { "name": "seconds", "value": 2.5 } ], "wait": true, "node": "n_aa11bb22cc" } ],
  "stack":  [ { "conversation": "c_7h2k9m4q1x", "node": "n_2k9m4q1x7h", "partner": "piper", "roles": {}, "params": {} },
              { "conversation": "c_9m4q1x7h2k", "node": "n_5d2a3f8w0p", "partner": "piper", "roles": {}, "params": {},
                "rest": { "kind": "options",
                          "options": [ { "uid": "l_4z7h6m1x8q", "conversation": "c_9m4q1x7h2k", "locked": false } ] } } ],
  "parked":  { "stack": [ … ], "deferred": [ … ], "variables": { "talk.turns": 2 } },   // a suspended dialogue (§10.11)
  "closing": { "result": "left", "waiting": { "cmd": "fade", "args": [ … ], "node": "n_…" } }
}
```

- Only dialogue-owned state is here; game-owned variables are the game's to
  save. `parked` is present while a dialogue is suspended; `closing` while
  a dialogue that reached its End waits on a blocking deferred command
  (`waiting`; `deferred` then holds what is left of its queue).
- **A save describes resting points only (decided 2026-12-06, §14 #32).**
  A runtime can be saved only while it **rests** — on a step, between
  calls; `save()` from inside a host callback (a command, a variable read,
  `ended`, a bark's line) is refused (`save.refused`) and saves nothing. A
  saved **frame** is where one conversation is and with whom:
  `conversation` and `node` (uids), `partner`, `roles`, `params` (the bound
  ones, as JSON scalars), `result` (the string a Call returned, present only
  while `node` is the node that Call continues to), and `resume: true` on
  the `on_resume` call of a resumed dialogue (§10.11). The **top** frame of
  a stack — and the frame an `on_resume` call sits on, the parked step it
  returns to — carries `rest`, one of a **closed set of resting
  descriptors**:

  | `rest.kind` | Members | Resting on |
  |---|---|---|
  | `line` | `variant` | a line step: the variant picked when the Line was entered |
  | `options` | `options`: `[ { uid, conversation, locked } ]` | the menu **as offered** (`conversation`: the included conversation for an included option) |
  | `check` | `input`, `difficulty`, `roll`?, `dice`?, `outcome`, `remembered` | a check step: its proposal (the model is the node's) |
  | `command` | `in`: `node` \| `option`, `option`?, `index`, `variant`?, `cmd`, `args` | a blocking command being waited for: the action at `index` of the node's `do` list, or of the option's (`option`: its line uid; for an included option the frame is the included conversation's, at its start Choice); `variant`, on a Line, is the variant its text shows once the remaining actions have run; `cmd` and `args` as delivered |

  Every other frame **waits for its callee**, and its node says how: a
  Call node waits for a call, a Choice for an include. Being *parked* and
  *closing* are the blob's `parked` and `closing`. Nothing else — no
  execution phase, no index into anything but the waited command's list —
  is saved, so the blob is the same whatever runtime wrote it; restore
  rebuilds whatever internal state an implementation needs from these
  descriptors and presents the same step again (a line's text is rendered
  now; a menu is presented as offered, not re-evaluated; a check proposes
  its saved outcome; a waited command is not delivered again). Both
  implementations write identical blobs and restore each other's
  (`examples/wayside.saves.json`, §16 #97).
- **Registered entities** (§10.10): `entities` holds the persistent ones
  (id, type, fields, variable overrides), sorted by id. Ephemeral ones are
  the host's, like game-owned variables: they are not saved, and neither is
  anything **keyed** to them — their per-entity variables, memory keys
  `uid@<their id>`. A value that merely **names** one (a ref-typed variable,
  a frame's partner, role or param, a command argument) is saved and, on
  restore, kept only if that entity exists then — so a host that registers
  its ephemeral entities again before restoring keeps a conversation with
  one alive.
- Everything is keyed by uid, so editing or moving content does not
  invalidate a save. A uid that no longer exists is dropped on restore.
- `seen`, `checks` and `picks` are keyed by **memory key** (§10.7): the uid
  itself, or `uid@<entity id>` for a uid of a `per_partner` conversation —
  one flat map, so a per-partner entry is visible at a glance and sorts next
  to its siblings. On restore a key whose entity id is no longer an entity,
  or that no longer fits its conversation's memory mode (a `@` key for a now
  global conversation, a bare key for a now per-partner one), is dropped and
  reported (`save.bad_key`); an unknown uid is `save.unknown_uid`.
- `stack` allows saving mid-conversation, including inside nested calls.
- `random` is the generator's state, so a reload does not let the player
  re-roll.
- `variables` holds only values play has set; an unset variable reads as its
  starting value, so a content update can change defaults under a save.
- A `check` remembers the input and difficulty it was resolved with, which
  `retry: after_change` compares against — as **strings**, the value
  printer's text of each (§5.6, §10.6), so how a JSON library writes and
  reads floats cannot make a reload re-roll.
- Maps are written with their keys in ascending order and read in that
  order, and command arguments are lists, so nothing depends on how a JSON
  library orders keys (§4); how it writes a float is its own business —
  nothing a transcript compares depends on it (§10.6).
- **Restore order.** Persistent registered entities are restored first,
  replacing the runtime's persistent registrations (ephemeral registrations
  stay: they are the host's), so everything else can name them; a saved
  entity whose type is gone, whose fields or overrides no longer fit, or
  whose id is already registered is dropped (`save.bad_entity`).
- **Restore tolerates stale content.** A different `content` hash is
  reported, not refused. Unknown uids, undeclared or no longer
  dialogue-owned variables, values that no longer fit their type (a ref to
  an entity that does not exist included), and deferred commands no longer
  declared or whose arguments no longer fit are dropped and reported. The
  lowest frame that points at content that no longer exists (conversation,
  node, variant, option, role, command — including a waited command whose
  action at `index` is no longer that command —, check model or outcome,
  entity) is dropped with everything above it; the frame below continues
  as if its callee had ended with no result, and if none remains the
  dialogue ends as at an End. The parked dialogue's frames are unwound the
  same way; if none remains it is closed as abandoned. A dialogue that was
  waiting on a deferred command waits on it again (it is not delivered
  again). A blob that is not `bdf-save` version 4 restores nothing.
- A save made after the dialogue ended restores to an `end` step without the
  result: the host has already had it — or to `suspended` if a dialogue is
  parked.

**Decided — saving mid-conversation is supported.** It costs little, since
Call needs the same stack. A game that prefers to disable saving during
dialogue simply never calls save while a conversation is running.

### 10.5 Runtime failures

The runtime never throws and never hangs. The validator rules out almost
every failure, but the runtime must still survive a stale or hand-edited
pack, a misbehaving host and a stale save. Every failure is recorded as a
**runtime error** with a stable code (catalog: `src/bdf4/runtime-errors.ts`)
and the runtime takes a defined fallback.

A failure anywhere inside an expression — division or `%` by zero (int or
float), a result outside the value range (§10.6), `random(min, max)` with
`max < min`, a host value missing or of the
wrong type, an unbound role or partner, a ref with no entity, a name a stale
pack cannot resolve — fails the **whole** expression, is reported once, and
the site falls back:

| Site | Fallback |
|---|---|
| any `when` (node, variant, option, case, include row, dispatch), a check model's `auto` | false |
| a check model's `compare` | false — the model's `fail` outcome |
| a Check's `input` or `difficulty` | the Check proposes its `fail` outcome without rolling |
| `set … to` (or reading the target for `+=` etc.) | the action is skipped |
| a command argument | the command is skipped |
| a Call / Jump argument | the param's default, else its type's zero value; a role stays unbound |
| a Call / Jump `partner` | the callee's partner stays unbound |
| a text placeholder (including a float the printer refuses, §10.6) | the placeholder renders as the empty string |
| a Line's speaker | the line is presented with no speaker (`null`) |
| inside a rule (§9.3) | the rule fails, and so does the expression that called it: that site's fallback applies |

Flow failures: a route, entry or start that names a missing node or
conversation, a Select with no passing case, or a Choice with no open option
and no `otherwise` is a dead end — the current conversation ends as if it
reached an End with no result (a caller continues). An unknown command or
check model is skipped or dead-ends likewise.

### 10.6 Values

The runtime keeps int and float apart exactly as declared types say (int /
int truncates toward zero; `%` takes the sign of the dividend; int and float
mix to float; int widens to float when stored).

**The value range (decided 2026-12-06, §14 #33).** An `int` is a signed
integer in **±(2^53 − 1)** — the range every mainstream language represents
exactly, JavaScript's doubles and GDScript's 64-bit ints included. Any
operation whose exact int result falls outside it is a **failure**
(`eval.out_of_range`, §10.5), never wraparound or silent precision loss:
arithmetic (`+ - * /`, `%`, unary `-`), a value written by a `set` (it is
an expression's result), a value from the host, a save or a setup (refused
like any value that does not fit its type), the span `max − min + 1` of
`random(min, max)`, and an int literal in a pack. A float result that is
NaN or infinite is a failure in the same way. Integer division truncates
toward zero, `%` takes the sign of the dividend, and division or `%` by
zero fails, for ints and floats alike. In source, an int literal outside
the range (in an expression, a JSON value such as a default, or an integer
member such as a dispatch `priority`) and a number literal that is not
finite are errors (`literal.out_of_range`). Each implementation checks the
range in one place (reference: `eval.ts` `checked()`; values entering from
outside: `value.ts` `fromJson`); shared boundary vectors are in
`__tests__/eval.test.ts` and `godot/tests/unit_checks.gd`. Enums are member names, refs
entity ids. Across the host boundary, in saves and in setups, values are JSON
scalars checked against the declared type. A ref-typed variable with no
default has no value until set, and reading it fails. In text, an entity
prints as its entity's `name` field when its type declares a string field
`name`, else as its id.

**Printing values (decided 2026-12-06, §14 #30).** Wherever the runtime turns
a value into text — rendered text, conformance transcripts, function call
keys, memory keys, messages — it uses one printer: an int prints as a plain
decimal integer (`-7`, `20`); a bool as `true` / `false`; an enum as its
member name; a ref as its entity id (text shows the `name` field, above); a
string as it is; and a **float in fixed point with at most four fractional
digits**, rounded half away from zero, trailing zeros and a trailing point
removed, never in exponent form, negative zero as `0`. The float rule is
exactly these IEEE-754 double operations, which every mainstream language
performs identically (no fused multiply-add):

```
if not (|x| < 2^53 / 10000): refuse             (NaN and ±infinity included)
n     = floor(|x| * 10000 + 0.5)                 one rounded multiply, one rounded add, floor
frac  = n mod 10000                              exact (n is a whole number below 2^53)
whole = (n - frac) / 10000                       exact
text  = decimal(whole) + (frac > 0 ? "." + 4 digits of frac, zero-padded, trailing zeros dropped : "")
sign  = "-" if x < 0 and n > 0, else none        (-0 and -0.00004 print "0")
```

So `2.5` prints `2.5`, a float `2.0` prints `2`, `1/3` prints `0.3333`,
`2/3` prints `0.6667`, `0.00005` prints `0.0001`. The printer is exact for
`|x| < 2^53 / 10000` (about 9.007 · 10^11); outside that range, and for NaN
and infinities (which §10.5 already rules out as results), printing is a
**runtime failure** (`eval.out_of_range`) with its site's fallback (§10.5):
a text placeholder renders `''`, a call key cannot be formed. A transcript
prints a refused float as `?` (§17). Saves and packs are JSON, so how a
float is written there is the JSON library's business; nothing a transcript
compares depends on it. Reference: `value.ts` `formatValue` / `formatFloat`
/ `formatInt`; shared test vectors in `__tests__/eval.test.ts` and
`godot/tests/unit_checks.gd`.

### 10.7 Order of evaluation, counts and picks

Entering a node: (1) its `when`; a false gate skips it through its default
route with no actions and no count. (2) For a Line, every variant's `when` in
declared order, then the pick (below); with none passing the Line is skipped
like a failed gate. (3) The node's count goes up. (4) Its `do` actions run in
order. (5) Its own work: a Line's variant line count goes up and the line is
presented (text rendered now, after the actions — so a node can set state its
own text shows, while its variants were chosen before its actions ran); a
Choice builds its menu; a Select evaluates every case's `when` in order, then
picks; a Check evaluates input, then difficulty, then resolves.

- **Counts** (`seen` is count > 0): a node counts when it takes effect (step
  3); a Line variant's line uid counts when presented; an option's line uid
  counts when picked, before its actions run. Skipped nodes and options that
  are merely shown do not count. Re-entering a Choice (a hub, or the return
  from an include) counts again.
- **Menus**: rows in order; an option already picked under `once` is hidden
  without evaluating its `when`; an include row's `when` (including scope)
  gates the whole set, then each included option is evaluated in the
  included conversation's scope.
- **Memory keys.** Every piece of memory belongs to the conversation that
  owns the uid: a node's count, a line's count (and so `once`), a Check's
  remembered result, a Line's or Select's pick state. All of it is read and
  written through one **memory key**: the uid if the owning conversation's
  `memory` is `global`, `uid@<partner entity id>` if it is `per_partner`,
  where the partner is the one current in the frame doing the reading or
  writing — for an included option, the including frame's partner, which
  the included conversation inherits. `seen(uid)` and `count(uid)`,
  evaluated anywhere, use the memory mode of the conversation that owns the
  uid (the compiled node carries it, §10.3.1) and the partner current at
  evaluation time; the validator requires a declared partner of the owner's
  type wherever a per-partner uid is read (`memory.needs_partner`,
  `partner.mismatch`). If at run time there is no partner anyway (a stale
  pack), the global key is used and `memory.no_partner` is reported.
- **Picks** among the passing candidates P (declared order): `first` takes
  P[0]; `random` takes P[⌊value·|P|⌋], or with weights (Select; default 1,
  ≤ 0 never) the first p whose running weight total exceeds value·total;
  `sequence` takes the first p ≥ cursor, else the last of P; `cycle` the
  first p ≥ cursor, else P[0]; both set cursor = p + 1. `shuffle` keeps a
  permutation of all n candidates and a cursor: it takes the first passing
  entry at or after the cursor (entries skipped as not passing are used up
  for that round) and, when none is left, reshuffles and takes the first
  passing from the start. Pick state is per node (per memory key) and saved.
- **Expressions** evaluate left to right; `and`/`or` short-circuit; `?:`
  evaluates only the branch taken.
- A **Call** evaluates its `args` in ascending code-point order of their
  names (a map has no other order, §4), in the caller's
  scope; the callee gets the caller's `partner`. **End** in a callee returns
  `result` (empty string if the End has none) to the node the Call
  continues to, readable there only. A **Jump** to a conversation replaces
  the current frame, so an End there returns to the original caller.
- **Scopes**: `start()` resets `run`-scope variables before the first node;
  closing the dialogue (§10.1) resets them again after delivering deferred
  commands. `bark()` and `run()` swap in an empty, private run scope and
  restore the dialogue's run values afterwards; `find()` (and so a bark's
  dispatch `when`) evaluates in the current state, before that swap.
  `interrupt()` under `suspend` takes the dialogue's run values with it and
  `resume()` puts them back. A rule (§9.3) reads run-scope variables as the
  current state has them.
- **Host reads (decided 2026-12-06, §14 #34).** A `game` or `entity_game`
  node reads through the host and a `call` node calls it, in evaluation
  order. A port may **cache or re-evaluate freely**, provided every read
  observes the host's state at the moment of evaluation: a value obtained
  from the host may be reused only within one *stretch of evaluation* —
  the evaluation between two **host-visible points**, which are the runtime
  returning to the host (resting on a step, or returning from any call the
  host made: `start()`, `advance()`, `evaluate()`, …) and the runtime
  calling the host for anything other than a read (`command`, `setVariable`
  / `setEntityVariable`, `resolveCheck`, `ended`, a bark's line callback).
  Across such a point it must ask again — so a read after a write through
  the host sees the write, and nothing read before a step is reused after
  it. Conformance records *which* values were read and called, not how
  often (§17), so caching and re-rendering on restore are invisible to it.

### 10.8 Randomness

One generator per runtime, its state saved: the 32-bit LCG
`s = (s · 1664525 + 1013904223) mod 2^32`, value `s / 2^32`, seeded with
the initial state. Nothing else draws, and each operation consumes exactly:

| Operation | Draws |
|---|---|
| `random()` | 1 — the value |
| `random(a, b)` | 1 — `a + ⌊value · (b − a + 1)⌋` (none if it fails) |
| a `random` pick (Line or Select) with at least one passing candidate | 1 |
| a `shuffle` pick that (re)shuffles a bag of n | n − 1: Fisher–Yates from the top, `for i = n−1 … 1: j = ⌊value · (i + 1)⌋; swap(a[i], a[j])` starting from `[0 … n−1]` |
| a check model's `roll` NdM±K | N — one per die, `1 + ⌊value · M⌋`, in order |
| `first`, `sequence`, `cycle`, remembered checks, host-resolved checks | 0 |

Draws happen in evaluation order (§10.7): a check's input and difficulty
(which may call `random`) before its dice; variant `when`s before the pick.

### 10.9 Safety limits

At most 10,000 nodes may be entered without presenting a step; past that the
dialogue ends with `flow.loop_guard`. Calls nest at most 64 deep; a deeper
Call is skipped (`flow.stack_overflow`) as if it returned with no result.
The same limits hold in a bark and in a `run()`. Rules nest at most 64 deep
(only a stale pack can recurse; the validator forbids it): a deeper rule
call fails with `flow.stack_overflow`.

### 10.10 Entities registered at runtime

A generated vendor has no hand-authored entry, yet generic conversations
address NPCs by type — through `partner`, roles and ref-typed params — so
it needs only to *exist* as an entity. The host registers it:

```
register(id, type, fields, variables?, { ephemeral? }) → ok | error
unregister(id)                                         → ok | error
```

- **Ids.** A runtime id is identifiers joined by `:` — `gen:vendor_4821` —
  and must contain one; authored ids never do (`entity.bad_id`), so the two
  namespaces cannot collide and an authored conversation can never name a
  runtime entity (which is correct: it cannot know it).
- **Registration** checks the id (shape, not already an entity), the type
  (declared), the fields (every declared field given, none unknown, each of
  its type — a ref may name any entity, registered ones included) and the
  variable overrides (dialogue-owned per-entity variables of the type, each
  of its type). A bad registration is refused whole (`register.refused`)
  and changes nothing.
- A registered entity is an entity like an authored one wherever an entity
  is used: a partner (`start()`, `find()` dispatches it by its type), a
  role, a Call or Jump `partner`, a Line speaker, a ref argument the host
  passes to `start()`, `run()` or `evaluate()`; text prints its `name`
  field; per-partner memory is keyed `uid@<its id>`; its dialogue-owned
  per-entity variables are stored as `<its id>.<name>` and its game-owned
  ones are asked of the host by its id.
- **Persistent** (the default) entities are save state (§10.4): id, type,
  fields, overrides, and so their per-entity variables and per-partner
  memory survive a reload. **Ephemeral** ones are the host's: never saved,
  nor anything keyed to them. A host that regenerates minor NPCs on arrival
  registers them ephemeral and save files do not grow with every settler
  ever generated.
- **Unregistering** drops everything keyed to the entity (its per-entity
  variables, its memory keys) and every stored variable (save or run scope,
  the parked dialogue's included) whose value names it. It is refused
  (`unregister.refused`), changing nothing, for an id that is not
  registered (an authored id, an unknown one) and while the entity is **in
  use** by the dialogue in play — running, closing or parked: the partner,
  a role or a param of any frame, an argument of a queued or waited-for
  command. End or abandon that dialogue first.

### 10.11 Interruptions

A raid arrives mid-conversation. Whether the game may cut in, and whether
the conversation comes back, is the conversation's to say (`interrupt`,
§7). The host calls:

```
interrupt()          → the policy of the running dialogue's OUTERMOST conversation decides
resume()             → the parked dialogue continues
stop('parked')       → the parked dialogue is abandoned
```

| `interrupt` | `interrupt()` |
|---|---|
| `abandon` (default) | The dialogue closes as abandoned (§10.1), as by `stop()`. |
| `suspend` | The dialogue is **parked**: its stack (and so every frame's pending check, menu, waited command and pick state), its run scope and its deferred queue are kept; nothing is delivered and the host is not told it ended. The runtime rests on a `suspended` step. |
| `never` | Refused (`interrupt.refused`); the dialogue goes on. For scenes that must not be cut. |

- **Outermost.** The policy is read from the bottom frame's conversation
  at the moment of the call; nested Calls do not change it, a top-level
  Jump does (it replaces the bottom frame).
- **One parked dialogue.** While one is parked, `interrupt()` of a
  `suspend` dialogue is refused (`interrupt.refused`); `abandon` and
  `never` behave as always. (Nested parking does not fall out of the save
  format or the host story for free; one level covers "a raid interrupts a
  conversation".)
- **While parked,** any other dialogue may be started and run to its end,
  barks play, `run()` and `evaluate()` work; the parked dialogue is not
  touched. `start()` does not abandon it.
- **`resume()`** is refused (`resume.refused`) when nothing is parked or a
  dialogue is running. It puts back the stack, the deferred queue and the
  run scope; then, if the outermost conversation declares `on_resume`, that
  entry plays **as a call** (a frame on top of the parked stack, with the
  outermost frame's partner, roles and params; its End returns to the
  parked step, its `result` is discarded); then the step the dialogue was
  resting on is presented again:
  - a **line** is presented again (its text rendered now);
  - **options** are evaluated again, as on re-entering the Choice but
    without its gate, actions or count: the menu is rebuilt from the
    current state, and with nothing open the Choice takes `otherwise` (or a
    topic set returns, or it is a dead end);
  - a **blocking command** it was waiting for is waited for again and is
    **not** delivered again (the host still has it);
  - a **check** proposes the same outcome again (rolled once, before the
    interruption).
- **`stop('parked')`** abandons the parked dialogue: its deferred queue is
  delivered (never waited for), its run scope dropped, the host told it was
  abandoned (`ended`). Whatever is running is not touched.
- `stop()` always abandons the *running* dialogue, whatever its policy: it
  is the host's own decision (the player quit, the NPC died). `interrupt()`
  is the game's event asking. A dialogue past its End (closing, §10.1)
  cannot be suspended; `interrupt()` cuts its wait short like `stop()`.
- The parked dialogue is save state (§10.4).

### 10.12 Rules and logic graphs from the host

```
evaluate(rule, args)                          → { ok: true, value } | { ok: false, error }
run(logic, { entry?, args?, roles?, partner? }) → { result?, commands, errors }
```

- **`evaluate()`** evaluates a rule (§9.3) with no dialogue running or while
  one runs or is parked, without touching dialogue state (a rule that calls
  `random()` draws from the generator). `args` bind the params by name,
  as JSON scalars checked against the param types (refs must name an
  entity, registered ones included); an unknown rule, or a missing, unknown
  or ill-typed argument, refuses the call (`rule.refused`). A failure while
  evaluating is reported like any expression failure and returned as
  `error`.
- **`run()`** plays a logic graph (§7.1) to its End synchronously and
  returns its `result` (absent if its End has none or it did not reach
  one), the commands it ran and the errors it raised. It is started like
  `start()` (entry, args, roles, partner; `run.refused` for a conversation
  that is not a logic graph or a missing or mistyped partner) and played
  like a bark: a private stack, deferred queue and run scope, so a running
  or parked dialogue is not disturbed; Checks are resolved without yielding
  (remembered, the host's `resolve_check`, or rolled — the proposal is
  taken), each traced. **Commands are returned, not delivered**: in the
  order they ran, the deferred ones (`at: "end"`) after the others, none
  waited for; the host decides what to do with them. A Line, a Choice or a
  blocking command — ruled out by the validator — ends the run there
  (`run.stopped`). `seen`/`count`, check memory, picks and the loop guard
  work as in a dialogue.

---

## 11. Lines, localization and voice

- Every piece of player-visible text is a **line** with a uid: each Line
  variant, each option.
- **Source text stays inline** in the conversation file, so a writer's diff
  shows the words. Translations live in `locales/<locale>/…strings.json`,
  mirroring the dialogue tree:

  ```jsonc
  { "l_9b4t6y1r8e": { "text": "Blue! Du hast es in die Stadt geschafft.", "source_rev": "a41c" } }
  ```

  A strings file has the usual header and one map, `strings`: line uid →
  `{ "text", "source_rev", "note"? }`. Its path mirrors the conversation's
  address (`locales/de/inn/marta_greeting.strings.json`), so a conversation
  that moves takes its translations with it. A translation's text has the
  same placeholders and plural / select forms as the source and is checked
  in the line's scope.

- **`source_rev`** is a short hash of the source text at translation time:
  the first 8 lowercase hex digits of the SHA-256 of the source text's
  UTF-8 bytes (`sourceRev`, `src/bdf4/locales.ts`), so every tool computes
  the same value. When the source changes, the translation and any
  recording are flagged stale rather than silently mismatched. A line's
  status in a locale is **missing** (no entry), **stale** (`source_rev`
  differs) or **ok**. Marking a translation reviewed sets its `source_rev`
  to the current source's.
- **Diagnostics.** `locale.unknown` (a folder for a locale `project.json`
  does not list), `locale.orphan_file` (no such conversation),
  `locale.orphan` (not a line of the conversation) are warnings;
  `locale.stale` and `locale.missing` are info. `locale.missing` is reported
  once per started strings file with the count of lines it lacks; a
  conversation with no strings file in a locale is simply untranslated and
  not reported (the line sheet shows every line's status).
- **Build.** Each locale `project.json` lists (other than the source) gets
  a string table per conversation (empty when nothing is translated, so a
  port never reads a missing file), and `index.locales` lists them; a
  runtime renders a line from the current locale's table and falls back to
  the source locale's per line. Runtimes offer `setLocale` / `set_locale`.
  The pack format is unchanged (version 4).
- **Voice.** The audio file for a line is `<locale>/<line uid>.<ext>`. No
  mapping table to maintain.
- **Line metadata** travels with the line: `direction` (for the actor),
  `context` (for the translator), `tags`.
- **Exports.** `bdf export lines` produces a sheet per speaker or per
  conversation — uid, speaker, text, direction, context, status, word count —
  for recording sessions and translation vendors, and `bdf import strings`
  reads translations back.

---

## 12. Testing

### 12.1 Scenarios

A **Scenario** is a starting state for a play-through:

```jsonc
{
  "uid": "s_1a2b3c4d5e",
  "title": "Charisma 6, already met, has the paper",
  "start": "n_5d2a3f8w0p",                     // any node; default is an entry
  "roles":     { "guard": "danny" },
  "variables": { "flag.met_piper": true, "special.charisma": 6, "piper.rep": "friend" },
  "functions": { "has_item(publick_occurrences)": true },
  "seen":      ["l_9b4t6y1r8e"],
  "seed": 7,
  "entities":  [ { "id": "gen:vendor_7", "type": "Character", "fields": { "name": "Ansel", "voice": "m2" } } ]
}
```

- In the editor it is a node on the canvas, wired to the node it starts at.
  Its inspector edits the state with the same typed controls as Playtest's
  State tab. Press play on it and the conversation starts there, in that
  state.
- Game-owned variables and functions are mocked from the scenario, falling
  back to the schema's `mock` and then the type's default. Commands are
  logged in the transcript as stubs. **No game is needed to test dialogue.**
- A conversation can have any number of scenarios; they are saved in the
  layout file and in `tests/`.
- **Runtime entities.** `entities` lists entities the game would register
  while it runs (§10.10: a runtime id with `:`, a declared type, every
  field, per-entity variable overrides, `ephemeral`). They are registered
  before anything else is applied, so the scenario's `partner`, `roles`,
  per-entity `variables` (`gen:vendor_7.rep`) and `seen` keys may name
  them. A scenario of a conversation that declares a partner but names
  none is `scenario.no_partner` (a warning: Playtest then asks for one).

### 12.2 Recorded playthroughs

A scenario plus a list of inputs plus the expected transcript is a regression
test, in the transcript format 0.3 already uses for conformance. `bdf test`
replays them all; the editor shows which pass.

### 12.3 Static and bounded analysis

- **Static:** unknown names, type errors, unreachable nodes, missing `next`,
  a Choice that can soft-lock, calls to missing conversations, cycles with no
  content.
- **Bounded exploration:** the 0.3 permutation explorer, run per scenario,
  reports state-dependent dead ends and lines no explored path reaches.

### 12.4 Conformance

A runtime in any engine is correct when it reproduces the reference
transcripts, exactly as the Godot port is verified (§19). The 0.4 transcript
format is defined in §17; `examples/wayside.expected.json` holds the
reference cases for `examples/wayside.bdfpack/`.

---

## 13. What this asks of the editor

Not format, but the format is designed for it.

- **Project on disk.** Open a directory (File System Access), load files
  lazily, write only what changed.
- **Index, not full load.** A background index of uids, references and
  variable usage; validation is incremental per conversation.
- **Choice and Select as multi-port nodes**, Line variants edited in place.
- **Script view.** The same nodes as indented text, for writing at speed
  (ties to Decision 1).
- **Line sheet.** A spreadsheet view across conversations: text, speaker,
  direction, translation and recording status.
- **Search and references.** Find text, find every use of a variable,
  command, speaker or conversation.
- **Playtest** gains scenarios, command stubs, role binding, "what would this
  NPC say?" (dispatch), and call-stack display.

---

## 14. Decisions

Ruled 2026-12-05:

| # | Question | Ruling |
|---|---|---|
| 1 | File syntax and storage | JSON source files, one per conversation. SQLite as a later build target and editor index, never a source. Script view in the editor instead of a text syntax. |
| 5 | Saving mid-conversation | Supported; plus `at: end` deferred commands. |
| 7 | Options as rows of a Choice node | Yes. |
| 3 | Dispatch in the format | Yes. |
| 9 | Strict typing, no bare words, no coercion | Yes. |

Ruled by the owner 2026-12-06:

| # | Question | Ruling |
|---|---|---|
| 11 | `include` semantics | As proposed: picking an included option runs the included conversation from that option's `next`, like a Call; when it ends, control returns to the including Choice, which is presented again. Includes do not nest; no roles or required params on the target. Included options are evaluated in the included conversation's scope, `partner` inherited (§5.3). |
| 12 | The reserved name for "the entity this conversation is with" | `partner` (was `speaker`). A Line's `speaker` member keeps its name; `speaker` is no longer reserved. |
| 13 | Command return values | Dropped. Commands return nothing; `result` exists only after a Call (§10.2). |
| 14 | Per-entity variable defaults per entity | An entity may override them with `variables` (§6.6). |
| 15 | Default `access` of game-owned variables | `read` (§6.2). |

Decided — proceeding on recommendation, 2026-12-06:

| # | Question | Decision |
|---|---|---|
| 2 | Shared option sets via `include`? | Yes (semantics: ruling 11) |
| 4 | ICU plural/select inside text? | Yes |
| 6 | Per-entity variables (`piper.rep`)? | Yes — generic conversations depend on it |
| 8 | Check as its own node with named outcomes? | Yes |
| 10 | Layout in a sibling file rather than inside the conversation? | Yes |
| — | Check models gain `pass`/`fail` rules (§6.5, §16 #19) | Yes |
| — | Jump accepts `entry`/`args` like a Call (§16 #21) | Yes |

Decided 2026-12-06 — seven format changes accepted after running the format
(the porting contract is now fixed before the editor and the Godot port are
built on it):

| # | Change | Decision |
|---|---|---|
| 16 | Per-partner memory | A conversation may declare `"memory": "per_partner"`; every count, `once`, check result and pick state of its uids is then kept per partner under one memory key, `uid@<entity id>` (§7, §10.4, §10.7). |
| 17 | Compiled expressions in the pack | The build emits resolved, typed expression trees (§10.3.1); runtimes evaluate only those and never parse. Pack version 2; sources only in debug packs. |
| 18 | Two variable scopes | `save` and `run`; `conversation` is gone. A run spans one dialogue with all its calls, jumps and includes; a bark has a private run scope (§6.2). |
| 19 | Declared partner type | `"partner": "ref:<EntityType>"` is required to use `partner`; no inference. Dispatch, `start()`, Call, Jump and include are checked against it; Call and Jump may hand over another partner (§5.7, §7). |
| 20 | Includes target topic sets | An include targets a `topic` whose start is a Choice; the soft-lock rule is waived there; topics are never dispatched or started; a called topic that has run dry returns `''` (§5.3, §7). |
| 21 | Expressions in text placeholders | `{…}` holds a full expression, split from its plural/select form at the first top-level comma (§9.2). |
| 22 | Deferred commands always run at close | A dialogue closes at its End or when abandoned by `start()` or `stop()`; every close delivers the deferred queue, resets run scope and tells the host (§10.1). |

Decided 2026-12-06 — game integration, accepted on recommendation (proposed
as §18 and moved into the body):

| # | Question | Decision |
|---|---|---|
| 23 | Generalise the cast to typed entities with per-entity variables | Yes: `entities/`, any type may declare per-entity variables, game-owned ones through the host by entity id (§6.2, §6.6). |
| 24 | Entities registered at runtime, persistent or ephemeral | Yes: `register()` / `unregister()`; runtime ids contain `:`, authored ids never do (§10.10). |
| 25 | Interrupt policy with `on_resume` | Yes: `abandon` / `suspend` / `never`, the outermost conversation's governing; one parked dialogue (§7, §10.11). |
| 26 | Rules, callable from dialogue and from the game | Yes: `rules/` files, the function namespace, no recursion, `evaluate()` (§9.3, §10.12). |
| 27 | A `logic` kind for decision graphs | Yes, runtime now (`run()`), editor later (§7.1, §10.12). |
| 28 | Declared, namespaced tags | Yes: bare dispatch tags in `dispatch.tags`, `<namespace>:<tag>` elsewhere (§6.7). |
| 29 | Leave game time to the game | Yes: a game-owned variable compared with a stored one (§6.2). |

Decided 2026-12-06 — five porting fixes, accepted after porting the runtime
to Godot exposed them as expensive or fragile for any port (applied before
an editor is built on the format; sub-decisions §16 #85 onward) — and #35,
a sixth found the same way just after:

| # | Change | Decision |
|---|---|---|
| 30 | A simple canonical text form for floats | Fixed point, at most four fractional digits, half away from zero, specified as IEEE-754 double operations; exact below 2^53 / 10000, a runtime failure outside it; ints plain (§10.6). Replaces JavaScript's shortest round-trip printing. |
| 31 | Order never comes from JSON key order | Function and command `args` and rule `params` are lists of `{ name, type }`; positional calls bind by that order. A `cmd` action's args, a Call/Jump's args, role bindings and conversation params stay maps and are unordered: the canonical writer orders a map by declaration order where its keys name an ordered declaration (command args; a model's outcomes), otherwise ascending. In the pack anything ordered is an array (command args in declaration order as `{ name, value }`), maps are ascending and only looked up. Transcripts, the host's command callback, the host log and saved commands use declaration order (§4, §6.3, §6.4, §9.3, §10.2, §10.3). Pack version 4. |
| 32 | Save state describes resting points only | A saved frame records its conversation and node, partner, roles, params, result and `resume`; the top frame (and the frame an `on_resume` call sits on) carries one of a closed set of resting descriptors — `line`, `options`, `check`, `command` (in the node's or an option's `do` list, at an index) — and the blob's `parked` / `closing`; every other frame waits for its callee. `save()` while the runtime is not resting is refused (`save.refused`). Restore rebuilds internal state from the descriptors. Both implementations write the same blob and restore each other's (§10.4). Save format version 3. |
| 33 | A defined integer range | `int` is a signed integer in ±(2^53 − 1); any result outside it (arithmetic, a host, save or setup value, a `random` span, a pack literal) is a runtime failure (`eval.out_of_range`), never wraparound; a float result that is NaN or infinite likewise; an out-of-range int literal or a non-finite number in source is `literal.out_of_range` (§6.1, §10.6). |
| 34 | Conformance does not count host reads | The final `read` and `call` lines list each name and call key read or called at least once, sorted; ports may cache or re-evaluate provided every read observes the host's state at the moment of evaluation (no reuse across a step or a host callback) (§10.7, §17). Transcript format version 6. |
| 35 | `retry: after_change` compares printed values | A Check's remembered input and difficulty are compared with the current ones through the value printer (§10.6; as floats): unchanged means "prints identically". The save keeps them as that text (`checks` entries hold strings). Exact comparison let a float that went through a JSON round trip — Godot's writer keeps 15 significant digits — come back an ulp away and re-roll after a reload (§5.6, §10.4). Save format version 4. |

**Versions after these changes**, in one place: the source format stays
`"version": "0.4"`; the **pack** is `bdf-pack` version **4** (was 3: ordered
lists instead of key order, #31); the **save** is `bdf-save` version **4**
(was 3: a check's remembered values as printed text, #35; 3 had argument
lists, #31, and resting-point frames, #32); the
**conformance** file is `bdf-conformance` version **6** (was 5: the
fixed-point printer, #30, typed scalars, declaration-order arguments, #31,
and read / call sets, #34). The cross-implementation save fixture
`examples/wayside.saves.json` is `bdf-save-cases` version 1.

Open questions with no recommendation yet:

- **Interruptions — closed by decision 25** (§10.11). What remains open:
  whether more than one dialogue may be parked at once (refused for now;
  nothing in the format prevents a stack of parked dialogues later), and
  whether a bark should be able to interrupt (barks never enter dialogue
  mode, so they play beside a dialogue instead).
- **Simultaneous speech and timed choices.** Both can be expressed as tags
  the engine interprets; whether either deserves a first-class field is
  unclear until a real scene needs it.
- **Conversation-level `when` beyond dispatch.** Whether an entry may refuse
  to start.

---

## 15. Build order

Each step leaves something usable and tested.

1. **Schema and model.** Types for the project directory, schema and eight
   nodes; loader; canonical writer; static validation.
2. **Reference runtime** in TypeScript against the new model, with the engine
   contract, commands, calls, save state; conformance transcripts regenerated
   from a new sampler. *(Done: `src/bdf4/`, §10.5–§10.9, §17.)*
3. **Editor core** on the new model: multi-port Choice and Select, variants,
   Do actions with command autocomplete, project-on-disk.
4. **Playtest**: scenarios, mocks, command stubs.
5. **Godot runtime** ported to 0.4 and verified by conformance; a host
   implementation showing commands, dispatch and save/restore in a small
   scene. *(Done: `godot/`, §19.)*
6. **Lines**: string tables, `source_rev`, exports, line sheet.
7. **Scale work**: index, lazy loading, build packs, search; measured against
   a generated 150,000-line project.

---

## 16. Clarifications made during implementation

Recorded while building step 1 (`src/bdf4/`). Each entry says where the spec
was silent or ambiguous and what the implementation does. **Corrections**
mark places where the text above was wrong and has been fixed in place.

### Files and identity

1. **File headers.** Every source file — `project.json`, schema, entities, rules,
   conversation and layout files — starts with `"format": "bdf", "version":
   "0.4"`. `project.json` holds `name`, `source_locale`, optional `locales`
   and `note`. Entities files hold their entries under `entities`.
2. **Uid alphabet.** Crockford-style lowercase base32: digits and letters
   without `i l o u`. Scenarios use the prefix `s_`. **Correction:** the
   Check example in §5.6 and the save example in §10.4 used `n_gg55hh66ii`,
   which contains `i`; now `n_gg55hh66jj`.
3. **Duplicate JSON keys are errors.** A merge that leaves a key twice would
   otherwise silently lose one value.
4. **Every conversation needs a `start` entry.**
5. **Layout file shape.** `positions` (node and scenario uid → `{x, y}`),
   `collapsed` (node uids), `backdrops` (`uid, title, x, y, w, h, color`),
   `notes` (`uid, text, x, y`) and `scenarios`. Stale uids are a warning.
   *Since 2026-12-06 (§16 #99–#100)* backdrops and notes carry a `b_` uid
   and a backdrop's `color` is a swatch name (`layout.bad_color`).

### Names and expressions

6. **Name resolution.** A dotted name resolves in this order: `Enum.member`;
   an exactly declared variable (`quest.ledger.stage`); an entity reference —
   an entity id, a role, `partner` or `pc` — alone (a ref value), or followed by
   a per-entity variable (writable) or an entity field (read-only); a param;
   `result`. Check models also see `roll`, `input`, `difficulty`. A
   declaration that makes a name readable two ways is an error
   (`name.ambiguous`): a variable that also reads as an entity, per-entity
   variable, field, enum member or param; a role or param named like an entity
   id or enum; an entity type named like an entity id; a field and per-entity
   variable of one type with the same name.
7. **Reserved names.** `pc`, `partner` and `result` cannot be entity ids,
   roles, params, enums, entity types or variable heads; `seen`, `count` and
   `random` cannot be declared functions. Names are identifiers
   (`[A-Za-z_][A-Za-z0-9_]*`, not `and or not true false`); variable names
   are dotted identifiers.
8. **`pc`** is the entity flagged as the player.
9. **`partner`** (renamed from `speaker` by ruling 12) is the entity the
   conversation is with: supplied by the engine at start, by dispatch for
   the matched entity, and passed on by a Call, a Jump and an include.
   *Superseded 2026-12-06:* its static type is the conversation's own
   `"partner": "ref:<EntityType>"` declaration (§7) — the old inference from
   the dispatch entity or the project's only speaking entity type is gone, so a
   writer can always see what `partner` is. A Line's `speaker` may be an entity
   id, a role, `partner` or `pc`.
10. **Refs are values.** A bare entity reference is an expression of type
    `ref:<EntityType>`; `==`/`!=` compare refs of the same entity type. As a
    JSON literal (default, field, scenario), a ref is the entity id string.
11. **Operators.** int and float mix (float if either side is); int widens
    to float on assignment; int `/` int and int `%` int stay int, truncating
    toward zero. `<` `<=` `>` `>=` take numbers or members of one ordered
    enum only — never strings or bools. Comparisons do not chain. Strings
    are single-quoted with `\'` and `\\` as the only escapes. `&&`, `||`, `!`
    and double quotes are syntax errors (one way to write each thing).
12. **`result`** is readable only in the node a Call's `next` points to, and
    is a string: an End's `result` is a plain name, not an expression.
    Commands return nothing (ruling 13).

### Text

13. **Placeholders hold expressions** (*since 2026-12-06*; they held names
    only before), split from their form at the first top-level comma (§9.2);
    any type prints. A syntax error inside one is `expr.syntax`, with its
    span inside the text. `plural` takes a number (keys `=N` or `zero one two few many other`, `#`
    is the number); `select` takes an enum (keys must be members) or a
    string; both need `other`; forms nest.
14. **Escapes are backslashes**: `\{ \} \# \\`. ICU's apostrophe quoting is
    not used because it collides with ordinary apostrophes in prose.

### Declarations

15. **Literal values** (defaults, mocks of variables, param defaults, entity
    fields, scenario values) are JSON: bool, integer, number, string, enum
    member name as a string, entity id for a ref.
16. **Variables.** `owner` defaults to `dialogue`. `access` (default `read`,
    now stated in §6.2) is only for game-owned variables, `scope` (default `save`) and `default`
    only for dialogue-owned ones, `mock` only for game-owned ones; anything
    else is an error. Per-entity variables use the same declaration.
17. **Function `mock`** is a constant expression (as in §6.3's `"5.0"`);
    variable `mock` is a JSON literal. Function args are positional in
    declaration order. *Superseded 2026-12-06 (§14 #31):* that order is no
    longer a map's key order — `args` is a list of `{ name, type }`.
18. **Commands.** `blocking` defaults to false. `wait` is only meaningful on
    a blocking command; on a non-blocking one it is a warning (the author
    expects a wait that will not happen, or the command stopped being
    blocking under them). `at` takes only `"end"` and only on commands.
19. **Check models.** `pass` and `fail` name the outcomes `compare` leads to
    (see §6.5, now amended); required with more than two outcomes. `roll` is
    dice notation `NdM` or `NdM±K`. In the model, `input` and `difficulty`
    are floats and `roll` an int. A Check's `retry` defaults to `never`.
20. **Entity types.** `"speaks": true` marks a type whose entries may speak.
    Every declared field must be given on each entry. Exactly one entry is
    the player. An entry's `variables` overrides per-entity defaults (§6.6).

### Conversations and flow

21. **Roles** have type `ref:<EntityType>`. A Call's `args` bind params and
    roles by name; every role and every param without a default must be
    bound. A Jump to a conversation takes the same `entry` and `args` (it is
    a call that does not return); a `#uid` jump takes neither.
22. **Includes.** **Correction:** §5.3 said an include splices in "that
    conversation's first Choice", which depends on node order; it now reads
    the Choice at its `start` entry. Includes do not nest; the target may
    not have roles or params without defaults (an include cannot bind them);
    an include row may carry a `when` that gates the whole set. The runtime
    semantics were ruled on 2026-12-06 and are stated in §5.3. Since
    2026-12-06 the target must also be a `topic` (`include.not_topic`).
23. **The gate needs a default output.** Skipping a node continues through
    `next` (Line, Do, Call), `otherwise` (Choice) or the case without a
    `when` (Select). Check, Jump and End have none, so a `when` on them —
    or on a Choice without `otherwise`, or a Select without a default case —
    is an error.
24. **Content-free cycles.** A cycle must pass through a Line, a Choice or a
    Call (a Call runs another conversation, so it counts as content).
25. **Dispatch.** `tags` is required and non-empty; `priority` is an integer,
    default 0; specificity is entity id, then entity type, then any entity; the
    `when` sees no roles or params.
26. **`kind`** defaults to `scene`. A Choice inside a `bark` is a warning; a
    weight on a case of a non-random Select is a warning; a `once` option
    that also gates on `seen()` of itself is reported as redundant (info).
27. **Correction:** the §5.2 example gated on `rep.piper` — the 0.3-style
    name §6.2 argues against — now `piper.rep`.

### Scenarios

28. Scenario values are literals as in 15. A scenario may name its
    `partner` (an entity id of the conversation's declared partner type), so a
    partnered conversation can be played from it. `variables` may set any variable,
    global or per-entity, including read-only game variables — that is what
    mocking is. `functions` are keyed by a call written as source, whose
    arguments are checked like any expression. `roles` bind entity ids.

### Canonical form and loading

29. **Canonical key order** for every object kind: identity (`format`,
    `version`, `uid`, `type`, `include`), gate (`when`, `once`,
    `if_unavailable`), content, actions (`do`), routing (`next`,
    `otherwise`, `cases`, `outcomes`, a jump's `target`), notes last
    (`tags`, `note`, `doc`). User-keyed maps: *superseded 2026-12-06*
    (§14 #31, §4) — declaration order where the keys name an ordered
    declaration, else ascending; they no longer keep author order. Unknown
    members are kept after known ones, ascending (formatting never loses data). Empty
    optional collections are omitted. Nothing is folded onto one line.
    Values are never normalised (an explicit `"op": "="` stays). The orders
    are defined once, in `src/bdf4/shapes.ts`.
30. **Partial loading.** A member with the wrong JSON type is dropped from
    its object; an object missing a required member is dropped from its
    parent; bad uids and bad names are reported but kept, so one typo does
    not cascade. Reachability and cycle checks are skipped for a file with
    structural errors.
31. **Diagnostics** have stable codes, listed with severities in
    `src/bdf4/diagnostics.ts`; `examples/negative/` has a project for each.

### The runtime (recorded while building step 2)

32. **Pack contents** (§10.3). Mocks stay in the index so Playtest runs from
    the shipped pack (a shipping build may strip them later). Text lives only
    in string tables; a chunk keeps `direction` (the host presents it) but
    not `context`. Call, Jump and include targets stay addresses and are
    resolved through the index at run time, while everything saved uses
    conversation uids, so renaming a file does not break saves. The chunk
    stores the declared entity type of `partner`, which `start()` and a Call's
    handed partner are checked against.
33. **Determinism without key sorting.** *Superseded 2026-12-06 (§14 #31):*
    this relied on every JSON reader and writer keeping key order, and
    Godot's `JSON.stringify` sorts keys by default. Now nothing does: order
    that matters is an array, and every map a pack holds is written in
    ascending key order and only looked up (§10.3).
34. **Expressions are compiled in the pack** (*since 2026-12-06*, pack
    version 2; before, they stayed as source and every runtime re-implemented
    the parser and the name-resolution order). The compiled form is §10.3.1;
    the reference runtime's modules cannot import the parser, the resolver
    or the type checker — a test follows the import graph from the runtime's
    entry points and fails on any authoring module.
35. **Runtime values are tagged** int / float / bool / string / enum / ref
    (§10.6), because int / int must truncate whatever value a float-typed
    variable happens to hold.
36. **Failure fallbacks** are stated once in §10.5 and implemented once
    (`eval.ts` `evalGate` / `evalValue`; `render.ts` for placeholders).
    Division by zero is a failure for floats too, so ports never see
    infinities.
37. **When counts go up** (§10.7): on taking effect, not on being reached;
    a line on presentation, an option on being picked.
38. **Variants are chosen before the node's actions; text renders after.**
    Wayside's Marta greeting depends on the first half (it marks Marta met
    in the same node that greets her for the first time).
39. **Command delivery** (§10.2): one host callback for every command, plus
    a `command` step for blocking ones. Commands do not appear in the step
    union otherwise, so non-blocking ones never cost a pull, and
    conformance transcripts still show every command in order.
40. **Every Check is a step** proposing an outcome (§10.1). The host's
    `resolve_check` is consulted before rolling and its answer proposed;
    `check_done(outcome)` imposes. A remembered result (`retry: never`, or
    `after_change` with input and difficulty unchanged) is proposed with
    `remembered` set and nothing is rolled. Check state saves the input and
    difficulty with the outcome; the imposed outcome is what is remembered.
41. **Includes at run time.** Picking an included option counts its line,
    pushes a frame for the included conversation (partner inherited, params
    at defaults, no roles), runs the option's `do` there and goes to its
    `next`. The included conversation's start Choice is not entered or
    counted when its options are offered. When the included conversation
    ends, the including Choice is entered again exactly as through a wire
    (its gate, `do` and count apply again).
42. **All candidate `when`s are evaluated** (every variant, every case, in
    order) whatever the pick mode — including `first` — so draws made by
    `random()` inside a condition do not depend on the mode (§10.8).
43. **Shuffle** is a bag over all candidates, not only the passing ones, so
    its state survives conditions changing; skipped entries are used up for
    the round. There is no guard against the same entry ending one bag and
    starting the next.
44. **Scopes** (§6.2, §10.7). *Superseded 2026-12-06:* there are two
    scopes, `save` and `run`; `conversation` is gone (`"scope":
    "conversation"` is now `struct.wrong_type`). The old leak — a bark
    writing a run variable into the next dialogue — is closed: a bark runs
    in a private run scope.
45. **`bark()`** exists in the reference runtime (§10.1); it touches no
    running dialogue, which is why it can be called while one runs.
46. **`start()` does not default `partner`** from a conversation's dispatch
    entity; the engine passes it (or uses `find`, which does). Since
    2026-12-06 it refuses a conversation that declares a partner type when
    none (or one of another type) is given, and refuses topics.
47. **A ref-typed variable with no default has no value** until set (refs
    have no zero value); reading it fails.
48. **End without a result** returns the empty string as `result`.
49. **Dead ends end the conversation, not the dialogue** (§10.5): a broken
    topic returns to its caller.
50. **Saves** (§10.4): frames are the runtime's frames (*superseded
    2026-12-06, §14 #32: a frame records only a resting point, §16 #96*); `content` is the
    SHA-256 of `index.json`'s text; a save after the end restores to an end
    step without its result. Restore is tolerant as listed in §10.4.
51. **Host input that does not fit is refused** with `input.invalid`; the
    runtime stays on its step.
52. **Included Choices are validated as standalone menus.** *Superseded
    2026-12-06:* an include targets a topic, a topic cannot be started, and
    the soft-lock rule is waived for a topic's start Choice (§5.3, §7), so
    a shared topic set no longer carries an `otherwise` it never uses.

### Applying the 2026-12-06 format changes

Recorded while applying decisions 16–22. Each is a sub-decision the
rulings left open.

53. **Memory keys are flat strings**, `uid@<entity id>`, in `seen`, `checks`
    and `picks` alike (not a nested map): one shape for save state,
    setups, scenarios and transcript dumps, and `@` cannot occur in a uid
    or an entity id. A setup or scenario `seen` entry is a memory key too; a
    bare uid of a per-partner conversation is an error there
    (`memory.bad_key`), never silently global.
54. **Where per-partner memory is read, a partner must be declared.**
    `seen()`/`count()` of a per-partner uid in a conversation without a
    partner is `memory.needs_partner`, and with a partner of another entity
    type `partner.mismatch` — the same rule that makes a per_partner
    conversation declare one. Check-model conditions and function mocks
    (global scope) are not checked; at run time they read with the
    partner of the frame they run in.
55. **A handed partner that fails to evaluate leaves the callee's partner
    unbound** (like a role), rather than falling back to the caller's —
    which might not even be of the callee's type.
56. **`start()` closes a running dialogue before anything else**, even when
    the new start is then refused or names no conversation: the host has
    decided to leave the old dialogue, so its deferred commands are
    delivered either way.
57. **A topic's start Choice that has run dry returns** whenever it is
    entered — on the Call, or when the topic loops back to it — not only on
    the first entry, so a topic set used as its own hub ends naturally.
58. **Compiled forms.** Compound assignments are spelled out at build time
    (`x -= e` → `x = x - e`, typed), so a pack has only `=`; a command's
    effective blocking is precomputed into `wait`; exact plural keys are
    normalised (`=01` → `=1`). `src` is kept only on roots (a member's whole
    expression, a text), never on sub-nodes. Function arguments are handed
    to the host as their values (an int literal passed to a float parameter
    arrives as a JSON number either way).
59. **The runtime / authoring boundary is enforced by a test**, not by
    folders: `__tests__/boundary.test.ts` follows the import statements from
    the runtime's entry points (`runtime`, `program`, `save`, `pack`,
    `eval`, `render`) and fails if any authoring module — parser, resolver,
    type checker, compiler, loader, validator, build, tooling — is reachable,
    type-only imports included. Value types moved to `ty.ts` for this.
60. **Run scope and setups.** A run-scope variable set by a setup or
    scenario before the dialogue starts is reset by that start; a setup
    value is meaningful for a run variable only when read before any start
    (by `find()`, for instance). `find()` and a bark's dispatch `when`
    evaluate in the current state — a running dialogue's run scope
    included — before the bark's private scope begins, which is how a bark
    can react to a dialogue in progress.
61. **A Check in a bark is not warned about**: it is resolved like any
    other (remembered, host, roll) without a step, so nothing is lost. A
    blocking command with `at: "end"` in a bark is not warned about either:
    deferred commands never wait.
62. **Scenarios may name a `partner`** (§16 #28), needed now that a
    partnered conversation refuses to start without one.


### Applying the game-integration rulings (23–29)

Recorded while implementing decisions 23–29 (2026-12-06). Each is a
sub-decision the rulings left open.

63. **Entities everywhere.** `cast/` is `entities/` (`*.entities.json`, its
    entries under `entities`); "cast id" is "entity id", per-actor is
    per-entity, `dispatch.actor` is `dispatch.entity`, `find(actor, tag)` is
    `find(entity, tag)`. Compiled kinds `actor`, `actor_var`, `actor_game`
    are `entity`, `entity_var`, `entity_game`. Diagnostics renamed:
    `cast.player_count` → `entity.player_count`, `cast.unknown_variable` →
    `entity.unknown_variable`, `ref.unknown_actor` → `ref.unknown_entity`,
    `dispatch.topic` → `dispatch.kind`; runtime error `state.unknown_actor`
    → `state.unknown_entity`.
64. **The host contract gains `getEntityVariable(entity, name)` and
    `setEntityVariable(entity, name, value)`**; `getVariable` /
    `setVariable` are for globals only. A port never builds or parses an
    `<id>.<name>` key to talk to its host.
65. **A ref-typed param is an entity head** (`seller.rep`), in rules and in
    conversations alike — rules have no roles, so without it a rule could
    not read anything about the entity it is given. It compiles to
    `{ "k": "param" }` as the `of` of `entity_var` / `entity_game` /
    `field`, and may be a Line speaker. Roles and params with the same name
    stay ambiguous.
66. **Runtime ids** are `[A-Za-z_][A-Za-z0-9_]*(:[A-Za-z0-9_]+)+`: identifier
    segments joined by `:`, so a runtime id never contains `.` (variable
    keys) or `@` (memory keys). Authored ids with a `:` are `entity.bad_id`
    (other bad characters stay `decl.bad_name`).
67. **Registration is per runtime.** The pack (a `Program`) stays shared
    and stateless; each runtime holds an entity registry, authored plus
    registered, that every entity lookup goes through.
68. **Keyed vs. named (save).** Nothing *keyed* to an ephemeral entity is
    saved (per-entity variables, memory keys); a value that *names* one is
    saved and kept on restore only if the entity exists then. Restore
    keeps ephemeral registrations (host state, like game-owned variables)
    and replaces persistent ones with the save's. This is what lets a host
    register its ephemeral entities, then restore, and keep a conversation
    with one alive — the conformance runner does exactly that on `reload`.
69. **Unregister refuses while in use** by the running, closing or parked
    dialogue (a frame's partner, role or param; a queued or waited-for
    command argument), rather than tearing the dialogue down: the host
    ends or abandons it first. Stored variables naming the entity are
    reset, not left dangling.
70. **Interrupt policy is read from the bottom frame** when `interrupt()`
    is called, so a top-level Jump into another conversation changes it.
71. **One parked dialogue.** A second suspension is refused. A refused
    `resume()` changes nothing.
72. **`on_resume` plays as a call** with the outermost frame's partner,
    roles and params, on top of the whole parked stack; its End returns to
    the parked step (its `result` is discarded) and a Jump inside it keeps
    that role. A missing entry (stale pack) is reported and the step is
    presented without it.
73. **Re-presenting after a resume** rebuilds a menu from the current state
    (gate, actions and count are not run again; with nothing open the
    Choice takes `otherwise`); a line's text is rendered again; a waited
    command is not delivered again; a check keeps its proposal. A restore
    by contrast presents the saved menu as it was offered (§10.4).
74. **`stop()` always works**; `interrupt: never` refuses `interrupt()` and
    `start()` over the dialogue, not the host's explicit `stop()`.
75. **A new `suspended` step** is what `interrupt()` returns under
    `suspend`, so a pull loop can tell "parked" from "ended"; the host is
    not told anything else (`ended` is for closes only).
76. **Blocking deferred commands are awaited at a normal End only**: the
    dialogue is *closing* (running, stack empty) while it waits. `stop()`,
    `start()` and `interrupt()` while closing cut the wait short and the
    dialogue closes with its End's result (not `abandoned`: it did reach its
    End). A save can rest there (`closing`); restore waits again without
    delivering again.
77. **Rule scope and memory.** Rules read only global memory, statically
    (`memory.needs_partner`), since per-partner memory needs a partner. A
    rule name may be dotted; it shares the function namespace (a clash with
    a declared function is `decl.duplicate`).
78. **`evaluate()` takes args by name** (like `start()`'s args), checked
    against the param types; an expression calls a rule with positional
    args (like a function).
79. **`run()` returns commands instead of delivering them**, deferred ones
    last, none waited for: the caller (an event system) decides what a
    command means outside a conversation. Inside a dialogue a called logic
    graph's commands are delivered as usual and its Checks are steps — one
    rule for everything in a dialogue.
80. **`bark()` and `run()` are refused from inside a host callback** while
    the runtime runs (they swap its state); `evaluate()` is not.
81. **Barks report their End's `result`** (it was silently dropped).
82. **Tags: one rule.** Dispatch reads bare tags of the `dispatch`
    namespace in `dispatch.tags`; everything else is `<namespace>:<tag>`;
    the pack keeps tags as written and drops the schema's tag declarations
    (a runtime never checks them).
83. **The compiled kind is the routing** (§10.3.1): the reference runtime
    routes every variable read and write by `k`, and fails a node whose
    kind disagrees with the declaration, so a port that routes by name is
    not "equivalent" — the conformance host log (§17) shows the difference.
84. **A check's `% <outcome>` line is printed before** what the outcome
    leads to (it was printed after the runtime had moved on, so a `- return`
    could precede it).

### Applying the porting fixes (30–34)

Recorded while applying decisions 30–34 (2026-12-06). Each is a
sub-decision the rulings left open.

85. **One printer, typed.** JSON cannot tell an int from a float, so a
    transcript prints a JSON scalar (a command argument, a host write, a
    start or evaluate argument or result) as a value of its *declared*
    type; only a value with no declaration (a misrouted write) falls back
    to "an integer within the int range prints as an int". A float the
    printer refuses prints as `?` in a transcript.
86. **Refusing to print is `eval.out_of_range`**, the code integer range
    failures use too (§10.6, decision 33). A plural whose number cannot be
    printed fails its whole placeholder (its `=N` key needs the printed
    number); a call key with such an argument is not formed (the mock host
    counts it under `name(?)`).
87. **Wayside exercises the printer**: the haggle in `inn/room_for_night`
    divides the tab by 3 (it halved it) and one explored setup starts with
    a tab of 1, so `var inn.tab=0.3333` is in the reference transcripts.
88. **Where the int range is checked.** The evaluator checks every int and
    float it produces (literals included, so a hand-edited pack cannot
    smuggle one in), in one helper per implementation; values entering
    from outside — the host, a save, a setup, `start()` and `evaluate()`
    arguments — are refused where they are converted against their type,
    as any value that does not fit. JavaScript computes ints in doubles: a
    double result inside the range is exact and an exact result outside
    rounds outside, so one comparison after the operation suffices; a
    64-bit port tests a product in doubles before multiplying, so it never
    overflows. Integer members of source files (`priority`, a case
    `weight`) are range-checked like literals.
89. **The boundary of a cached host read** is any host-visible point: the
    runtime returning to the host, or calling it for anything but a read
    (`command`, a write, `resolveCheck`, `ended`, a bark's line callback).
    A read itself is not a boundary (a host that changed its state *during*
    a read is misbehaving). The reference reads every time; its mock host
    records a set.
90. **Which maps follow a declaration.** Only keys that name the members
    of an *ordered* declaration: a `cmd` action's `args` (the command's
    `args` list), a Check's `outcomes` and a model's `auto` (the model's
    `outcomes` list); keys the declaration lacks follow, ascending. Every
    other map — schema sections, entity fields and overrides, roles,
    params, entries, a Call's `args`, scenario values, layout positions —
    is ascending, so canonical schema files list declarations
    alphabetically rather than in an author's grouping (grouping belongs
    in file names). Unknown members of a known kind are kept, ascending.
91. **A Call's or Jump's args are evaluated in ascending name order**: its
    declarations, the target's roles and params, are maps with no order of
    their own, and arguments can draw `random()`. The pack lists them in
    that order.
92. **Argument lists** are `{ name, type, doc? }`; a name given twice is
    `decl.duplicate`, a bad name `decl.bad_name`, and diagnostics point at
    the list index (`commands.fade.args[1].type`).
93. **Formatting a conversation needs its schema**, since command args and
    check outcomes follow declarations there: `formatFile(shape, value,
    formatContext(schema files))`, or `formatFiles({ path: value })` for a
    whole project; without a context those maps are ascending. The loader
    checks canonical form after reading every schema file.
94. **Host maps are read in ascending key order** wherever their order could
    show (`start()`'s and `run()`'s roles and args, `evaluate()`'s args,
    restored save maps), so the errors a runtime reports never depend on a
    host's or a JSON writer's key order.
95. **The host's command callback gets args as a list** `[{ name, value }]`
    in declaration order (`BdfHost.arg(call, name)` reads one in Godot);
    saved commands use the same list. Save format version 3.
96. **Which frames carry a descriptor.** The top frame of the stack (and
    of the parked stack), and the frame directly under an `on_resume` call
    — after a resume that frame is the parked step the call returns to,
    resting rather than waiting. A frame without one waits; its node must
    be a Call (a call) or a Choice (an include), else it is stale. A
    `command` descriptor names its list by `in` and keeps the index and
    the delivered command, which must still match the action there; a
    Line's `variant` rides along because the variant is picked before the
    node's actions and its text renders after them. `result` is kept only
    for the node it belongs to, as a plain string. `closing` always has
    its `waiting` command at a resting point (a closing dialogue with
    nothing left to wait for has already closed).
97. **The cross-implementation check.** `examples/wayside.saves.json`
    (copied to `godot/data/`) holds a sample of the reference's restore
    points — the first two of every kind of resting state and every 25th
    besides, 110 in all — as (case, step, from, blob): run the case's
    runner `step` ticks, restore `blob` into a fresh runtime over that game
    state and finish, and the transcript is the case's (the lines from
    index `from` on are the restored runtime's). The Godot save-property
    test requires its own blob at each point to equal the reference's (as
    JSON values, floats to what a JSON round trip keeps) and the
    reference's blob to continue the case there, and writes its blobs to
    `godot/.godot/wayside.saves.godot.json`, which the reference's tests
    restore in turn when present (they run after the Godot test; skipped
    otherwise).
98. **"Resting" is enforced by counting calls**, not by inspecting
    phases: every public call increments a counter while it runs, so in
    any host callback the counter is non-zero and `save()` is refused.
    `restore()` counts too.

### Editing (recorded while building the editor's phase 2)

99. **Rows and board items have uids.** Select cases and include rows carry
    a required `k_` uid, layout backdrops and notes a required `b_` uid, so
    an editor can select, wire and report them by identity rather than by
    position (which shifts on every reorder). Missing is
    `struct.missing_member`, repeated `uid.duplicate`. They are editor
    identities only: the pack does not carry them (pack version unchanged,
    4), runtimes never see them, and `seen()` cannot name them.
100. **Backdrop colours are swatch names** (`src/bdf4/swatches.ts`: amber,
    sage, sky, … wine), never CSS colours; anything else is
    `layout.bad_color`. Each editor theme maps a name to its own colours.
101. **Scenarios register runtime entities** (`entities`, §12.1), applied
    through the same registration path as a conformance `register` run
    (`registerEntity`, mock-host.ts); scenario `variables` keys may be
    `<runtime id>.<variable>`. `scenario.no_partner` warns when a partnered
    conversation's scenario names no partner.
102. **Refactorings rewrite by span.** Renaming a conversation, an entry, a
    role or a param, deleting or copying nodes (`src/bdf4/refactor.ts`,
    `clone.ts`) rewrite names inside expressions and texts on the parsed
    source at the exact spans of the name nodes (`rewrite.ts`), never by
    searching text, so literals and similar names are left alone.
103. **A Do node's `do` may be empty.** An editor creates a Do before its
    first action is written, and a list the loader rejected would make
    that state unrepresentable; an empty one is the warning
    `flow.empty_do` (the node only passes flow on), not a structural
    error. Pack version unchanged: a Do with no actions compiles to a node
    that goes to `next`.

104. **An empty `when` on a Select case is a warning, not a syntax error**
    (`flow.empty_when`): the case is never taken (it compiles to `false`).
    An editor can then start a new Select with its first case's condition
    empty and focused instead of a placeholder `true`. Pack unchanged.
105. **Translations are files** (§11): `locales/<locale>/<address>.strings.json`,
    header plus `strings`. They are loaded with the project and checked with
    their conversation (the workspace re-checks only that conversation when
    one changes).
106. **`source_rev` is specified**: SHA-256 over the source text's UTF-8
    bytes, first 8 hex digits. (The example in §11 used 4 digits; any
    length was allowed before.)
107. **Missing translations are counted per started file** (§11), not per
    line and not for conversations no one has begun translating — a project
    with a new locale would otherwise report every line of the game.
108. **Refactorings carry translations**: a rename rewrites names inside
    translations too and, when the source line was rewritten by the same
    rename and the translation was current, keeps it current; deleting
    lines drops their translations; extracting nodes moves them.
109. **Extract to conversation** (`src/bdf4/extract.ts`) moves nodes,
    uids kept, into a new conversation the old one calls; it is refused
    unless the meaning is kept: one way in, at most one way out, no End or
    Jump inside, no local jump into it, every name still known (partner type
    and memory are carried over, params and roles are not inferred).
110. **Return wires are an editor view, not format.** The editor draws a
    wire back to an ancestor Choice in flow order (`backEdges`, a
    depth-first walk from the entries) as a short return stub; auto-layout
    leaves those edges out when layering. Nothing in the files changes.

---

## 17. Conformance transcript format

A conformance case is a starting state, one or more runs on that state, and
the transcript the reference runtime prints. Reference: `src/bdf4/conformance.ts`;
cases: `examples/wayside.expected.json` (`format: "bdf-conformance", version: 6`,
with the SHA-256 of the pack index it was made with). Version 3 (2026-12-06)
added the `stop` and `leave` inputs, the `@ stop`, `@ leave` and
`= ABANDONED` lines, and memory keys (`uid@<entity id>`) in `seen` and the
final dump. Version 4 (2026-12-06, game integration) adds the `evaluate`,
`run`, `register`, `unregister`, `resume` and `stop: "parked"` runs, the
`interrupt` input, the lines for them, `% auto` and `!!>` lines, `entity`
for `actor` in `find` / `bark`, and the **host interaction log** (`read`,
`call`, `write`) in place of the final `game` lines. Version 5 (2026-12-06)
makes the final `var` lines list only the variables that **changed** during
the case (the rule below), instead of every variable of every entity.
Version 6 (2026-12-06, the porting fixes, §14 #30–#34) prints numbers with
the fixed-point printer of §10.6 (a refused float as `?`), and JSON scalars
as values of their declared type; and the final `read` and `call` lines are
sets (`read <name>`, `call <key>`), no longer counts.

```jsonc
{
  "name": "both merchants through shared/barter",
  "setup": { "seed": 1, "variables": { "coins": 5 }, "functions": { "has_item(rope)": true }, "seen": ["l_…"] },
  "runs": [
    { "start": { "conversation": "inn/marta_greeting", "partner": "marta" }, "inputs": [4, 1, 7] },
    { "find": { "entity": "bryn", "tag": "talk" }, "inputs": [0, 0, 4] },
    { "bark": { "entity": "dov", "tag": "bark" } },
    { "register": { "id": "gen:pedlar_wren", "type": "Character", "fields": { "name": "Wren", "voice": "f1" },
                    "variables": { "sells": true }, "ephemeral": true } },
    { "unregister": "gen:pedlar_wren" },
    { "run": { "conversation": "inn/raid_reaction", "partner": "marta" } },
    { "evaluate": { "rule": "haggle_bonus", "args": { "seller": "marta" } } },
    { "resume": {}, "inputs": [7] },
    { "stop": "parked" }
  ],
  "transcript": [ "…" ]
}
```

**Setup.** `seed` (default 1) is the generator's initial state.
`variables` may set dialogue-owned variables (stored as if set) and
game-owned ones (the mock host's values); per-entity ones are
`<entity id>.<name>`. `functions` mock exact calls written as source. `seen`
marks memory keys (a uid, or `uid@<entity id>` for a per-partner uid) as
seen once; scenario `seen` lists take the same keys (`memory.bad_key` when
one does not fit). Game-owned values otherwise come from the
declaration's `mock`, then the type's zero value; function results from the
setup, then the declaration's `mock` expression, then the return type's zero
value. Calls are matched by a canonical key: `name(arg, …)`, each argument
as a literal of its declared type (`'text'`, `Enum.member`, entity id, a
number as §10.6 prints it).
Every key in the reference cases is already canonical, so a port stores
the keys as written and formats its own calls the same way — it never
parses them.

**Runs.** `start` calls `start()` with the given entry or node, partner,
roles and args. `find` calls `find(entity, tag)` and, if it matches, starts
that conversation with `partner = entity`. `bark` calls `bark(entity, tag)`.
`evaluate` calls `evaluate(rule, args)`. `run` calls `run()` on a logic
graph and prints the commands it returned. `register` and `unregister` call
those; the runner keeps the ephemeral registrations as host state, and on
`reload` registers them again into the fresh runtime before restoring (as a
game regenerating its minor NPCs would). `resume` calls `resume()` and, if
it was not refused, plays on with its inputs. `stop: "parked"` calls
`stop('parked')`. Lines advance and blocking commands (deferred ones at an
End included) finish by themselves. **Inputs** answer decisions in order:
at options, an index (into the list as shown, locked ones included); at a
check, an outcome name (imposed) or `roll` (accept the proposal); at
either, `reload` saves, restores into a fresh runtime over the same game
state, and the decision is presented again; `stop` calls `stop()` (the
dialogue is abandoned and the run ends); `leave` ends the run with the
dialogue still running, so the next run's `start()` abandons it (or a
`bark` run plays beside it); `interrupt` calls `interrupt()` — suspended,
the run ends with `= SUSPENDED`; abandoned, it ends with `= ABANDONED`;
refused, the decision is presented again. A refused input is printed,
reported, and the next input answers the same decision.

**Lines**, one per event, in the order they happen:

| Line | When |
|---|---|
| `@ start <address>[ entry=<e>][ node=<uid>][ partner=<id>][ role.<r>=<id>…][ arg.<p>=<v>…]` | a start run begins |
| `@ find <entity> <tag> -> <address>` or `-> none` | a find run begins (no match ends the run) |
| `@ bark <entity> <tag> -> <address>` or `-> none` | a bark run begins |
| `@ evaluate <rule>[ <param>=<value>…]`, then `= VALUE <value>` or `= ERROR <code>` | an evaluate run |
| `@ run <address>[ entry=<e>][ partner=<id>][ role.<r>=<id>…][ arg.<p>=<v>…]` | a run run begins; then its trace lines as they happen, the commands it returned (`!` / `!>`) and `= END[ <result>]` |
| `@ register <id> <type>[ ephemeral]`, `@ unregister <id>` | those runs (a refusal follows as a `#` line) |
| `@ resume`, `@ stop parked` | those runs |
| `@ reload`, `@ stop`, `@ leave`, `@ interrupt` | those inputs |
| `= SUSPENDED` | `interrupt()` parked the dialogue |
| `> <speaker id or ?> <line uid>: <text>` | a line step |
| `? <index> <option uid>[ (locked)] <text>` | each option of an options step |
| `* <index> <option uid>` (`?` if there is no such option) | the input given |
| `! <cmd>[ <arg>=<value>…]` | a non-blocking command is delivered |
| `!! <cmd>[ <arg>=<value>…]` | a blocking command is delivered (then waited for) |
| `!> <cmd>[ <arg>=<value>…]` | a deferred command is delivered when the dialogue closes (not waited for) |
| `!!> <cmd>[ <arg>=<value>…]` | a blocking deferred command is delivered at a normal End (then waited for) |
| `% check <node uid> <model> input=<n> difficulty=<n>[ roll=<n> dice=<d>,…][ remembered] -> <outcome>` | a check step (the proposal) |
| `% <outcome>` | the outcome taken, before what it leads to (not printed when refused) |
| `% auto <node uid> <model> input=<n> difficulty=<n>[ roll=…][ remembered] -> <outcome>` | a check resolved without a step (in a bark or a `run()`); its proposal is taken |
| `+ call <address> <entry>` / `+ include <address>` | a frame is pushed |
| `~ jump <address> <entry>` | a frame is replaced |
| `- return[ <result>]` | a callee ended and its caller continues |
| `# <code>[ <uid>]` | a runtime error (the message is not part of the format) |
| `= END[ <result>]` | a run ended |
| `= ABANDONED` | the host was told a dialogue was abandoned (after its deferred `!>` lines) |
| `= END cut` | the inputs ran out at a decision, or 400 steps passed; the case stops |

After the last run (or a cut):

```
errors=<number of # lines>
var <name>=<value>        every dialogue-owned variable, global and per entity (registered entities
                          included), whose value CHANGED during the case (the rule below), sorted;
                          "-" for no value
seen <key>=<count>        every non-zero count, by memory key (uid, or uid@<entity id> for
                          per-partner memory, so each partner's entries are distinct), sorted
check <key>=<outcome>     every remembered check, by memory key, sorted
read <name>               every game-owned variable read through the host at least once
                          (per-entity: <entity id>.<name>), once each, sorted
call <key>                every function called through the host at least once, by canonical
                          key, once each, sorted
write <name>=<value>      every variable write through the host, in the order written
```

**Which variables print.** A `var` line is printed for a dialogue-owned
variable, global or per-entity, exactly when its value at the end of the case
differs from its value at the start of the case — after the setup, which may
set it. A per-entity variable of an entity registered during the case starts
at its starting value (the entity's override, else the declared default).
Values are compared as printed (`-` for no value), so a variable set and
later set back, or a setup value play never changed, is not printed. The
reference states this rule once, in `conformance.ts` (`changedVariables`).

**The host interaction log** (`read`, `call`, `write`) is what makes
conformance see *where* state lives. The reference mock host is strict: it
serves only game-owned variables of the shape asked (`getVariable`: a
global; `getEntityVariable`: a per-entity one of a known entity) and writes
only game-owned `read_write` ones, answering anything else with no value. A
port that routes a variable by name instead of by compiled kind, reads a
game variable from its own store, or evaluates something the reference does
not (or skips something it does) prints a different transcript. Reads and
calls are **sets** — a name or call key is printed once if it was asked for
at least once — so a port may cache or re-evaluate as §10.7 allows: neither
changes the set, and a `reload`, which renders its resting step again, adds
nothing that was not already read. Writes are rare and their order matters,
so they are listed in order. The save/restore property compares whole
transcripts, these lines included.

Values print as §10.6 says (ints plain, floats in fixed point with at most
four fractional digits, `true`/`false`, enum member names, entity ids,
strings as they are); a float the printer refuses prints as `?`. A JSON
scalar (a command argument, a host write, a start or evaluate argument, an
evaluate result) prints as a value of its declared type; where no
declaration applies (a misrouted write), a number prints as an int if it is
an integer within ±(2^53 − 1), else as a float. Sorting is by code
point. Command arguments print in the command's declaration order; roles
and args (of `start`, `run`, `evaluate`) in ascending order of their names.

**Exploration.** Cases are generated by playing every permutation of
decisions depth-first (open option indexes ascending; for a check each
outcome in model order and then `roll`, or only `roll` when the result is
remembered), bounded by a number of decisions
per path (a path that reaches it ends `= END cut`) and a number of paths.

---


---

## 18. Game integration — accepted 2026-12-06

Proposed on 2026-12-06 and accepted the same day (decisions 23–29, §14);
the text now lives in the body:

- **Entities, not just cast** (23) — §4, §6.2, §6.6; host calls §10.
- **Entities registered at runtime** (24) — §10.10; save §10.4.
- **Interruptions** (25) — §7, §10.1, §10.11; save §10.4.
- **Rules** (26) — §9.3; `evaluate()` §10.12; compiled `rule` §10.3.1.
- **Logic graphs** (27) — §7.1; `run()` §10.12.
- **Tags** (28) — §6.7.
- **Game time** (29) — §6.2.
- Sub-decisions made while implementing them: §16 #63–#84.

---

## 19. What a port must implement

A port is correct when it reproduces every transcript in
`examples/wayside.expected.json` from `examples/wayside.bdfpack/` byte for
byte (§17), and reads and writes the blobs of `examples/wayside.saves.json`
(§10.4, §16 #97). It implements the runtime side only: it never parses an
expression, resolves a name or infers a type (§10.3.1). Sizes are lines,
comments included: the reference TypeScript, and the Godot 4.5 port
(`godot/addons/bdf/`, done 2026-12-06: all 199 cases, the save/restore
property and the cross-implementation save fixture pass), which mirrors the
reference module for module.

| # | Part | Spec | Reference | TS | GDScript |
|---|---|---|---|---|---|
| 1 | **Pack loading**: `index.json` (schema subset, entities, conversations, dispatch, uids, rules), chunks and string tables on first use; SHA-256 of `index.json` for saves | §10.3 | `pack.ts`, `program.ts`, `sha256.ts` (an engine has SHA-256) | ~200 | 229 `bdf_program` |
| 2 | **Values**: int / float / bool / string / enum / ref, kept apart as declared; JSON conversion against a declared type; the fixed-point printer | §10.6 | `value.ts` | ~150 | 214 `bdf_value` (was 378: the 150-line shortest-digit printer is gone; `format_float` is a dozen lines) |
| 3 | **Evaluator** for every compiled kind, with the one failure rule, the value range in one helper, and site fallbacks; `rule` evaluated in its own scope with a depth limit | §10.3.1, §10.5, §10.6, §9.3 | `eval.ts`, `env.ts` | ~380 | 589 `bdf_eval`, `bdf_env` |
| 4 | **Text rendering**: literal, value, `#`, plural (exact, category, other), select | §9.2, §10.3.1 | `render.ts` | ~100 | 103 `bdf_render` |
| 5 | **Randomness**: the LCG, draw accounting, Fisher–Yates; **pick modes** | §10.7, §10.8 | `rng.ts`, `pick.ts` | ~150 | 165 `bdf_rng`, `bdf_pick` |
| 6 | **Check models**: dice, auto, compare, pass/fail; retry rules; host `resolve_check` | §5.6, §6.5, §10.1 | `check.ts` | ~90 | 130 `bdf_check` |
| 7 | **Variable storage** routed by compiled kind; run scope reset, swap (bark, run, parked) | §6.2, §10.7 | `vars.ts` | ~160 | 197 `bdf_vars` |
| 8 | **Entity registry**: authored + registered, runtime id rule, register / unregister with refusal and cleanup | §6.6, §10.10 | `entities.ts`, `registration.ts` | ~130 | 204 `bdf_entities`, `bdf_registration` |
| 9 | **State machine**: frames and phases, entering nodes in order, menus and includes, Call / Jump / End, results, dead ends, loop guard, per-partner memory keys | §5, §7, §10.1, §10.7, §10.9 | `core.ts`, `machine.ts`, `steps.ts` | ~880 | 932 `bdf_core`, `bdf_machine`, `bdf_steps` |
| 10 | **Closing**: deferred queue, blocking deferred awaited at a normal End (`closing`), abandonment, `ended` | §10.1, §10.2 | `closing.ts` | ~90 | 97 `bdf_closing` |
| 11 | **Interruptions**: policy of the bottom frame, park, `suspended` step, resume with `on_resume` and re-presentation, `stop('parked')`, `start()` vs `never` | §10.11 | `interrupts.ts` | ~100 | 112 `bdf_interrupts` |
| 12 | **Asides**: `bark()` and `run()` with private stack / deferred / run scope, auto-resolved checks, `run()` returning commands; `find()`; `evaluate()` | §8, §10.1, §10.12 | `asides.ts`, `dispatch.ts`, `evaluate.ts` | ~170 | 212 `bdf_asides`, `bdf_dispatch`, `bdf_evaluate` |
| 13 | **Save / restore**: blob v3 (entities, variables, memory, picks, random, deferred, frames with resting descriptors, parked, closing), refused unless resting, ephemeral exclusion, tolerant restore in the stated order | §10.4 | `save.ts` | ~480 | 570 `bdf_save` (was 476: it now translates its own phases to and from the descriptors) |
| 14 | **Host contract**: line, options, command, check steps; variables (global and per-entity), functions, commands (args as a list), `resolve_check`, `ended`; the call counter that refuses `save()` in a callback | §10, §10.2 | `host.ts` (types), `runtime.ts` (the facade), `runtime-errors.ts` | ~380 | 333 `bdf_host`, `bdf_runtime`, `bdf_runtime_errors` |
| 15 | **Conformance runner + strict mock host**: setup, runs and inputs, every transcript line (scalars printed by declared type), the host interaction log (read / call sets, ordered writes) | §17 | `conformance.ts`, `mock-host.ts` | ~790 (test-side) | 672 `bdf_conformance`, `bdf_mock_host` |

The runtime proper (1–14) is about 4,090 lines of GDScript against about
3,670 of TypeScript (measured after the porting fixes of §14 #30–#34, a net
+40 lines of GDScript: the printer lost 164, while ordered argument lists,
the int range and resting-point saves added the rest, mostly in `bdf_save`); the order of the work did not matter much once the
types were fixed, because the conformance runner (15) was written with the
rest and all 199 cases passed on the first full run. Order that works: 1–5,
then 9 with 6–7, then 10, 13, 12, 8, 11, and 15 alongside from the start.
The runtime errors a port reports are the catalog in
`src/bdf4/runtime-errors.ts`; codes appear in transcripts, messages do not.

**What the Godot port taught** (each is a trap for the next port too):

- **JSON numbers carry no int/float distinction** in most engines. Follow the
  compiled literal's `k` and the declared type, never the parsed number's
  type; after a save goes through JSON every count, cursor, dice value,
  action index and the generator state comes back as a float.
- **Number printing cannot lean on the engine** — *fixed by §14 #30.*
  Godot's string → float conversion (`JSON.parse_string`, `String.to_float`,
  float literals) is not correctly rounded for some 16–17 digit decimals,
  and its `JSON.stringify` keeps 15 significant digits, so shortest
  round-trip printing needed ~150 lines of big-integer arithmetic. The
  fixed-point printer (§10.6) is a dozen lines of double operations, and
  since it shows at most four fractional digits, a float that comes back
  from a save an ulp or a digit away prints the same.
- **Writers sort keys** — *fixed by §14 #31.* Godot's `JSON.stringify`
  sorts object keys by default; nothing depends on key order any more, and
  the Godot tests now round-trip saves through the default writer.
- **No exceptions.** The failure rule (§10.5) becomes a flag on the
  evaluation environment that every node checks after each child, so that
  nothing after the first failure runs (no further host reads or calls).
- **Static caches can leak**: a `RegEx` held in a GDScript `static var` is
  reported as leaked at exit; the port checks runtime ids and dice by hand.
