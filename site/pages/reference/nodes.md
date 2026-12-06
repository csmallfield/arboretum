---
title: The eight nodes
summary: Every node type on one page — what it does, its members, its outputs.
---

# The eight nodes

BDF has eight node types in two groups. **Content** nodes say something or do something: Line, Choice, Do. **Flow** nodes decide where to go: Select, Check, Call, Jump, End. A node either speaks or routes, never both.

![A conversation using all eight node types, laid out by Auto-layout](img/reference/nodes/all.png)

Every node may also have a **when** (if false, the node is skipped and flow continues through its default output), a **do** list (actions run when it is entered), **tags** and a **note** (never shipped). Wires carry no conditions: to branch, use a Choice, Select or Check. A node with an open output is an error — every path must reach an End.

## Line

A speaker says one of the Line's variants.

![A Line node: header, speaker, first variant with its when, and its next port](img/reference/nodes/line.png)

| Member | |
|---|---|
| **speaker** | an entity id, `pc`, `partner`, a role, or a ref-typed param |
| **variants** | the alternatives: each has a **text**, an optional **when**, **direction** (for the actor), **context** (for the translator), **tags** and its own uid |
| **pick** | **first** (default), **sequence**, **cycle**, **shuffle** or **random** among the variants whose when passes |
| **next** | where to go after it is said |

If no variant passes, the Line is skipped. Variants are chosen before the node's actions run; the text is rendered after. See [Reactive lines](../patterns/reactive-lines.md).

## Choice

The player picks one option.

![A Choice node: an option row with its port, and the otherwise port](img/reference/nodes/choice.png)

| Member | |
|---|---|
| **options** | each has **text**, an optional **when**, **if unavailable** (**hide**, or **show locked**), **once**, its own **do** actions, **tags** and **next** |
| include rows | splice in the options of a topic's start Choice ([Topic](../kinds/topic.md)) |
| **otherwise** | taken when no option is open; required unless an option has no when and no once |

A Choice you return to is a hub ([Hub and spoke](../patterns/hub.md)).

## Do

Runs actions and says nothing.

![A Do node with a set action and its next port](img/reference/nodes/do.png)

| Member | |
|---|---|
| **do** | actions in order: **set** a variable (`=`, `+=`, `-=`, `*=`, `/=`) or run a **command** (blocking or not, optionally **at end**) |
| **next** | where to go after |

Every node can carry actions; Do is for actions that stand alone. See [Commands](../features/commands.md).

## Select

Takes one output by condition, at random, or in sequence.

![A Select node: a case with its when and port, and the default case](img/reference/nodes/select.png)

| Member | |
|---|---|
| **cases** | each has an optional **when** and a **next**; a case without a when is the default; random cases may have a **weight** |
| **pick** | **first** (if / else if / else, the default), **random**, **sequence**, **cycle**, **shuffle** |

See [Routing with Select](../patterns/select.md).

## Check

Resolves a test and takes the output for its outcome.

![A Check node: model, input versus difficulty, retry mode, and one port per outcome](img/reference/nodes/check.png)

| Member | |
|---|---|
| **model** | a check model from the schema (dice, compare, outcomes) |
| **input**, **difficulty** | expressions the model reads |
| **retry** | **never** (default: the first result is remembered), **always**, **after_change** |
| **outcomes** | one output per outcome of the model |

See [Checks](../patterns/checks.md).

## Call

Runs another conversation, then continues.

![A Call node: its target conversation and its next port](img/reference/nodes/call.png)

| Member | |
|---|---|
| **target** | the conversation to run; **entry** to start at (default **start**) |
| **args** | expressions for the target's params and roles |
| **partner** | optionally, another entity to hand over as the callee's partner |
| **next** | where to continue when it ends; `result` there is the callee's End result |

See [Call and Jump](../patterns/call-jump.md).

## Jump

Goes to another conversation (or a node in this one, `#uid`) and does not come back.

![A Jump node: its target and no output](img/reference/nodes/jump.png)

| Member | |
|---|---|
| **target** | a conversation (with **entry** and **args**, as a Call) or `#node` |

## End

Ends the conversation.

![An End node with its result](img/reference/nodes/end.png)

| Member | |
|---|---|
| **result** | optional name: reported to the game at the top level, or readable as `result` by the caller of a Call |

Endings are always explicit: a node with nowhere to go is an error, not an implicit end.

## Editor-only items

**Notes**, **backdrops** and **scenarios** are added from the palette too. They live in the conversation's layout file and are never built into the game.
