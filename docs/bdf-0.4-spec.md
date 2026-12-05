# BDF 0.4 — design draft

**Status: draft for review.** Nothing here is implemented. 0.3 files are
disposable, so this is a clean break: no migration, no compatibility shims.

Sections marked **⚖ Decision** need a ruling; each states a recommendation.
They are collected in [§14](#14-decisions-needed).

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
  declared variables and functions; it does not own a quest system.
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
  cast/                      speakers and other referenced assets
    commonwealth.cast.json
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
- **Nothing derived is stored.** Indexes (who references what, where a
  variable is used) are built on load and may be cached in a git-ignored
  `.bdfcache/`.

**⚖ Decision 1 — file syntax.** JSON as above (recommended: one parser, easy
tooling, the editor is the primary authoring surface), or a line-oriented text
syntax that writers can also type by hand. A text syntax is friendlier to
prose and to merges, at the cost of a second parser in every engine port. A
middle path, recommended for later: keep JSON as the format and give the
*editor* a script view that reads and writes the same nodes as text.

### Identity

Every addressable thing carries a `uid`: 10 characters of base32, generated
once, never reused, never derived from content or position.

| Thing | Example | Used by |
|---|---|---|
| Conversation | `c_7h2k9m4q1x` | calls, dispatch, save state |
| Node | `n_3f8w0p5d2a` | `next` references, save state, visit counts |
| Line (a variant of a Line node, an option's text) | `l_9b4t6y1r8e` | string tables, VO files, `seen()` |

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
  "tags": ["greeting"],                            // free-form, for engine and search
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
  "speaker": "piper",                 // a cast id, or a role (§7)
  "pick": "first",                    // first | sequence | cycle | shuffle | random
  "variants": [
    { "uid": "l_9b4t6y1r8e", "when": "not seen(l_9b4t6y1r8e)",
      "text": "Blue! You made it to the city.",
      "direction": "relieved, a little breathless" },
    { "uid": "l_2c7n5v0k3j", "when": "rep.piper >= Rep.friend",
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
  "disappearing topic" of a hub). It is sugar for `when: not seen(<its uid>)`.
- `if_unavailable`: `hide` (default) or `lock` (shown, not selectable).
- `otherwise` is taken when no option is open, so a menu can never soft-lock.
  The validator requires it unless at least one option has no `when` and no
  `once`.
- A **hub** is a Choice whose branches lead back to it. No special node.
- Options may carry `do` actions and `tags` (for example a wheel slot or a
  tone: `"tags": ["tone:sarcastic"]`).

**⚖ Decision 2 — shared option sets.** At Fallout scale, NPCs share topics
("Any work?", "Let's trade."). Recommended: an option row may be
`{ "include": "shared/common_topics" }`, splicing in the options of that
conversation's first Choice. The alternative is to wire each NPC to a called
conversation that owns the whole menu, which is simpler but cannot mix shared
and local options in one menu.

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
- Every node type accepts a `do` list, run on entry. The Do node exists for
  actions that stand alone.

### 5.5 Select

```jsonc
{
  "uid": "n_dd33ee44ff", "type": "select",
  "pick": "first",
  "cases": [
    { "when": "quest.ledger.stage == Stage.done",   "next": "n_..." },
    { "when": "quest.ledger.stage == Stage.active", "next": "n_..." },
    { "next": "n_..." }
  ]
}
```

- `pick: first` is if / else-if / else: the first case whose `when` passes.
  A case with no `when` is the default.
- `random` (optionally weighted with `"weight": 3`), `sequence`, `cycle` and
  `shuffle` choose among the passing cases, as for Line variants.
- Replaces 0.3's branch node, link conditions, link priority and link policy.

### 5.6 Check

```jsonc
{
  "uid": "n_gg55hh66ii", "type": "check",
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
  save. `after_change` allows a retry once `input` or `difficulty` evaluates
  differently.
- The engine may resolve a check itself (to show a dice animation, to apply
  perks). See the contract, §10.

### 5.7 Call, Jump, End

```jsonc
{ "uid": "n_...", "type": "call", "target": "shared/barter",
  "entry": "open", "args": { "merchant": "arturo", "discount": "rep.arturo >= Rep.friend ? 10 : 0" },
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

`bool`, `int`, `float`, `string`, named **enums**, and **refs** to cast
entries.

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
  "talk.turns":          { "type": "int",  "default": 0, "scope": "conversation" }
}
```

- **`owner`**: `dialogue` (default — BDF stores it and includes it in save
  state) or `game` (the engine stores it; BDF asks for it through the
  contract). This is the answer to "format side or engine side" for state:
  the format declares the name and type either way, and `owner` says who
  keeps the value.
- **`scope`** for dialogue-owned variables: `save` (persists), `conversation`
  (reset each time that conversation starts at top level), `run` (reset when
  dialogue ends).
- **Per-actor variables.** Declared on a cast type and addressed through an
  actor: `rep` on `Character` is read as `piper.rep`, or `speaker.rep`, or
  through a role, `merchant.rep`. Without this, ten thousand variables named
  `rep.<npc>` are needed and generic conversations cannot be written.

### 6.3 Functions

```jsonc
"functions": {
  "has_item":   { "args": { "item": "ref:Item" }, "returns": "bool" },
  "item_count": { "args": { "item": "ref:Item" }, "returns": "int" },
  "has_perk":   { "args": { "perk": "string" },   "returns": "bool" },
  "distance":   { "args": { "to": "ref:Character" }, "returns": "float",
                  "mock": "5.0" }
}
```

Functions are implemented by the game and must be free of side effects. BDF
itself provides only what it alone can know: `seen(uid)`, `count(uid)`,
`random()`, `random(min, max)`.

### 6.4 Commands

```jsonc
"commands": {
  "play_anim": { "args": { "actor": "ref:Character", "clip": "string" }, "blocking": true,
                 "doc": "Play a one-shot animation and wait for it." },
  "camera":    { "args": { "shot": "string" }, "blocking": false },
  "give_item": { "args": { "item": "ref:Item", "count": "int" }, "blocking": false },
  "start_quest": { "args": { "quest": "string" }, "blocking": false },
  "fade":      { "args": { "to": "float", "seconds": "float" }, "blocking": true }
}
```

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
  "threshold": { "compare": "input >= difficulty", "outcomes": ["success", "failure"] }
}
```

### 6.6 Cast

```jsonc
"types": {
  "Character": { "fields": { "name": "string", "voice": "string" },
                 "variables": { "rep": { "type": "Rep", "default": "neutral" } } },
  "Item":      { "fields": { "name": "string" } }
}
```

Cast entries (`cast/*.cast.json`) give each speaker and item an id, a type and
field values. One entry is flagged as the player.

---

## 7. Conversations

```jsonc
{
  "format": "bdf", "version": "0.4",
  "uid": "c_7h2k9m4q1x",
  "title": "Piper — first meeting at the gate",
  "kind": "scene",                          // scene | topic | bark
  "roles": { "guard": "ref:Character" },    // filled by the engine or a caller
  "params": { "discount": { "type": "int", "default": 0 } },
  "dispatch": {                             // optional, see §8
    "actor": "piper", "tags": ["greeting"],
    "when": "not flag.met_piper", "priority": 50
  },
  "entries": { "start": "n_3f8w0p5d2a", "after_fight": "n_..." },
  "nodes": [ /* … */ ]
}
```

- **Entries.** Named starting nodes. The engine starts a conversation at an
  entry (`start` by default); calls may name one.
- **Roles.** Named speaker slots. A Line's `speaker` may be a cast id or a
  role. Roles are what let one conversation serve many NPCs — every settler,
  every merchant, every guard — which at this scale is most of the game.
- **Params.** Typed values a caller passes in.
- **Kind.** `scene` (a normal conversation), `topic` (meant to be called or
  included), `bark` (one-shot ambient lines; the engine does not enter
  dialogue mode).

---

## 8. Dispatch: which conversation plays?

A Fallout-style game rarely starts a conversation by name. It asks "the
player talked to this NPC — what do they say?" and "this NPC wants to bark —
which line?". With ten thousand conversations that question must be answered
by the format, not hand-coded per NPC.

A conversation with a `dispatch` block registers itself as a candidate:

```jsonc
"dispatch": { "actor": "piper", "tags": ["greeting"], "when": "not flag.met_piper", "priority": 50 }
```

The runtime offers one query:

```
find(actor, tag) → the candidate with the highest priority whose `when` passes
```

`actor` may be a specific cast id, a cast type, or omitted (any actor), so a
generic "settler greeting" and a specific "Piper after the trial" coexist and
the specific one wins on priority. Ties break on the more specific actor, then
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
  argument and every `to`, and an engine port can compile expressions once.

### 9.2 Text

Text is prose plus substitution. No logic.

- `{name}` inserts a value: `{pc.name}`, `{caps}`, `{merchant.name}`.
- Plurals and other grammar that depends on a value use ICU MessageFormat's
  plural and select forms, which translators and localization tools already
  understand:
  `You have {caps, plural, one {# cap} other {# caps}}.`
- Anything that changes *what is said* is a variant (§5.2), so each
  alternative is its own line with its own id, translation and recording.

**⚖ Decision 4 — ICU plural/select in text.** Recommended. The alternative is
substitution only, pushing every plural into variants; that is simpler to
implement and worse for translators (languages with several plural forms
would need variants the source language does not have).

---

## 10. The engine contract

An integration implements a **host** with five responsibilities. Nothing else
in BDF requires engine code.

| # | The runtime asks the host to… | The host answers… |
|---|---|---|
| 1 | **present a line** — uid, speaker, rendered text, tags, direction | when it has finished (text shown, audio played, player advanced) |
| 2 | **present options** — each with uid, rendered text, locked flag, tags | which option was picked |
| 3 | **run a command** — name, evaluated arguments | when it has finished (immediately for non-blocking commands) |
| 4 | **read or write a game-owned variable; call a function** | the value |
| 5 | **resolve a check** (optional) — model, input, difficulty | an outcome name; if not implemented the runtime rolls |

Plus two the host calls: **save** and **restore** (§10.4).

### 10.1 Shape

The runtime is a pull state machine, as in 0.3. After each call it rests on
one **step**; the host handles it and calls back:

```
line     → advance()
options  → choose(index)
command  → command_done(result?)
check    → check_done(outcome)        (only if the host handles checks)
end      → finished (result)
```

A pull machine suits every engine: Godot awaits a signal between steps, Unity
runs it from a coroutine, a test harness loops over it.

### 10.2 Commands

- The runtime validates the name and argument types against the schema before
  yielding the step; an unknown command can only come from a stale build.
- A host that has no handler for a declared command logs it and continues.
  Dialogue never hangs on a missing handler.
- A command may return a value, which the next node reads as `result`.

### 10.3 Loading

A **build** (`bdf build`) turns the project directory into a pack:

```
game.bdfpack/
  index.json            schema (runtime subset), dispatch index, uid → chunk
  chunks/c_7h2k9m4q1x.json     one compiled conversation each
  strings/en/c_7h2k9m4q1x.json
```

The runtime loads the index at start and a chunk when a conversation is first
entered, so memory follows what is in play, not the size of the game.
Expressions are parsed at build time. Layout, notes and tests are not built.

### 10.4 Save state

```jsonc
{
  "format": "bdf-save", "version": 1,
  "content": "sha256 of the pack index",
  "variables": { "flag.met_piper": true, "piper.rep": "friend" },
  "seen":   { "l_9b4t6y1r8e": 1, "n_5d2a3f8w0p": 3 },
  "checks": { "n_gg55hh66ii": "failure" },
  "picks":  { "n_3f8w0p5d2a": { "cursor": 2, "order": [1, 0, 2] } },
  "random": 1015568748,
  "stack":  [ { "conversation": "c_7h2k9m4q1x", "node": "n_5d2a3f8w0p", "locals": {} } ]
}
```

- Only dialogue-owned state is here; game-owned variables are the game's to
  save.
- Everything is keyed by uid, so editing or moving content does not
  invalidate a save. A uid that no longer exists is dropped on restore.
- `stack` allows saving mid-conversation, including inside nested calls.
- `random` is the generator's state, so a reload does not let the player
  re-roll.

**⚖ Decision 5 — saving mid-conversation.** Recommended: supported, as above.
Many games simply forbid saving in dialogue, which removes `stack` and `picks`
from the contract and is a legitimate simplification.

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

- **`source_rev`** is a short hash of the source text at translation time.
  When the source changes, the translation and any recording are flagged
  stale rather than silently mismatched.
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
  "seed": 7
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
transcripts, exactly as the Godot port is verified today.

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

## 14. Decisions needed

| # | Question | Recommendation |
|---|---|---|
| 1 | File syntax: JSON, or a hand-writable text syntax? | JSON; add a script view in the editor |
| 2 | Shared option sets via `include`? | Yes |
| 3 | Dispatch (which conversation plays) in the format? | Yes |
| 4 | ICU plural/select inside text? | Yes |
| 5 | Saving mid-conversation? | Yes |
| 6 | Per-actor variables (`piper.rep`)? | Yes — generic conversations depend on it |
| 7 | Options as rows of a Choice node, rather than a node each? | Yes — the largest single reduction in graph size |
| 8 | Check as its own node with named outcomes? | Yes |
| 9 | Strict typing, no bare words, no coercion? | Yes |
| 10 | Layout in a sibling file rather than inside the conversation? | Yes |

Open questions with no recommendation yet:

- **Interruptions.** Can a game event (combat starts, a companion interjects)
  interrupt a running conversation and resume it? The save `stack` makes it
  possible; the rules are not designed.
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
   from a new sampler.
3. **Editor core** on the new model: multi-port Choice and Select, variants,
   Do actions with command autocomplete, project-on-disk.
4. **Playtest**: scenarios, mocks, command stubs.
5. **Godot runtime** ported to 0.4 and verified by conformance; a host
   implementation showing commands, dispatch and save/restore in a small
   scene.
6. **Lines**: string tables, `source_rev`, exports, line sheet.
7. **Scale work**: index, lazy loading, build packs, search; measured against
   a generated 150,000-line project.
