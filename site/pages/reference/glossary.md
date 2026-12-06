---
title: Glossary
summary: The words Arboretum and BDF use, each in a sentence or two, with a link to where it is taught.
---

# Glossary

### Action
Something a node does when it is entered: a **set** (assign a variable) or a **command**. Listed in a node's **do**. See [Remembering](../patterns/remembering.md).

### Bark
A conversation of kind **bark**: ambient lines the game plays beside whatever is going on, without dialogue mode. See [Bark](../kinds/bark.md).

### BDF
Branching Dialogue Format, version 0.4: the file format Arboretum edits. Plain JSON files, one per conversation. See the [specification](spec.md).

### Call
A flow node that runs another conversation and then continues at its own next. See [Call and Jump](../patterns/call-jump.md).

### Check
A flow node that resolves a test with a **check model** and takes the output named by the outcome. See [Checks](../patterns/checks.md).

### Check model
A declared rule for resolving checks: dice to roll, a comparison, outcomes, and automatic outcomes such as a natural 20.

### Choice
A content node where the player picks one option; each option has its own output.

### Command
A declared hook into the game — a name and typed arguments — that a conversation runs and the game implements. Blocking commands make the dialogue wait. See [Commands](../features/commands.md).

### Conversation
One graph of nodes in one file, addressed by its path (`ferry/boarding`). It has a **kind**, entries and nodes.

### Diagnostic
A problem the editor reports: a code, a severity (error, warning, info) and a message. See [Diagnostics](diagnostics.md).

### Dispatch
How the game finds which conversation to play for an entity and a tag ("what does Odile say when talked to?"): the matching candidates are ranked by priority and specificity. See [Scene](../kinds/scene.md).

### Do
A content node that runs actions and says nothing.

### End
A flow node that ends the conversation, optionally with a **result**. Every path must reach one.

### Entity
Anything a conversation names that is not a value: characters, items, events. It has an id, a type, fields and per-entity variables. Entities the game creates while it runs are **registered**, with an id containing a colon.

### Entry
A named starting node of a conversation, shown as a ▶ marker on the canvas. Every conversation has **start**. See [Player-opened conversations](../patterns/player-opened.md).

### Enum
A named, fixed list of values, such as `Weather` with `calm`, `fog`, `storm`, written `Weather.fog`. An **ordered** enum can be compared with `<` and `>`.

### Expression
A condition or value in BDF's small, strictly typed language. See [Expressions and text](expressions.md).

### Game-owned
A variable whose value the game keeps; dialogue reads it (and writes it, with **read_write** access) through the host. In Playtest a **mock** stands in.

### Host
The game's side of the engine contract: it presents lines and options, runs commands and answers for game-owned state. See [Using it in Godot](../features/godot.md).

### Hub
A Choice that its branches lead back to, so the player can ask several things in any order. See [Hub and spoke](../patterns/hub.md).

### Include
A Choice row that splices in the options of a topic's start Choice. See [Topic](../kinds/topic.md).

### Inspector
The panel on the right that edits every member of what is selected.

### Jump
A flow node that goes to another conversation or node and does not come back.

### Kind
What sort of conversation it is: **scene** (the default), **topic**, **bark** or **logic**.

### Layout file
The `.layout.json` beside each conversation: node positions, notes, backdrops and scenarios. Editor-only, never built.

### Line
A content node in which a speaker says one of its **variants**.

### Line id
The permanent uid of each piece of player-visible text — each variant, each option — that translations, voice files and `seen()` refer to.

### Logic graph
A conversation of kind **logic**: a decision made of flow nodes only, run by the game or called from a dialogue. See [Logic](../kinds/logic.md).

### Memory
What a conversation remembers about its own lines and nodes (`seen`, `once`, check results, picks): kept once for everyone (**global**) or per partner (**per_partner**).

### Node
One step of a conversation. There are eight types: Line, Choice, Do, Select, Check, Call, Jump, End. See [The eight nodes](nodes.md).

### Once
An option setting: the option disappears after it has been picked.

### Otherwise
A Choice's extra output, taken when no option is open, so a menu can never trap the player. See [Gated options](../patterns/gated.md).

### Pack
The build of a project that a game loads: compiled JSON, one chunk per conversation. See [Using it in Godot](../features/godot.md).

### Partner
The entity a conversation is with, written `partner`. A conversation declares its type to use it. See [One conversation, many NPCs](../features/many-npcs.md).

### Per-entity variable
A variable declared on an entity type, so every entity of the type has its own value: `odile.mood`, `partner.mood`. See [Variables and conditions](../features/variables.md).

### Playtest
The panel that runs the project as it is, with no game. See [Playtest and scenarios](../features/playtest.md).

### Port
A dot on a node's right edge: one of its outputs. Drag from it onto a node to wire it.

### Problems
The panel listing every diagnostic of the project, opened from the toolbar.

### Return stub
A short wire with a label that the canvas draws instead of a long wire back to a menu. See [Hub and spoke](../patterns/hub.md).

### Role
A named speaker slot of a conversation (`helper`), filled by the caller or the game. See [Topic](../kinds/topic.md).

### Rule
A named, typed expression in a rules file, called like a function from dialogue and from the game. See [Rules](../features/rules.md).

### Scenario
A saved starting state for Playtest, shown as a card on the canvas. See [Playtest and scenarios](../features/playtest.md).

### Scene
The default conversation kind: one the game starts, by name or through dispatch. See [Scene](../kinds/scene.md).

### Schema
The project's declarations: variables, enums, entity types, functions, commands, check models and tags.

### Select
A flow node that takes one of its cases by condition, at random or in sequence. See [Routing with Select](../patterns/select.md).

### Topic
A conversation kind that is only called or included, never started on its own. See [Topic](../kinds/topic.md).

### Uid
A permanent random id (`n_…` for nodes, `l_…` for lines, `c_…` for conversations) that never changes when you edit, move or reorder things.

### Variable
A named, typed piece of state, declared in the schema and owned by the dialogue or the game. See [Variables and conditions](../features/variables.md).

### Variant
One of a Line's alternative texts, with its own condition and line id. See [Reactive lines](../patterns/reactive-lines.md).

### When
A node's or option's condition. A node whose when is false is skipped; an option is hidden or shown locked.
