---
title: Variables and conditions
summary: Declare variables and enums, decide who owns each value, give every character its own variables, and write conditions with completion and type checking.
---

# Variables and conditions

> [!LEARN]
> How state is declared and read: dialogue-owned and game-owned variables, save and run scope, enums, per-entity variables with one character's own starting value, and the expression field that completes names and catches type errors as you type. You finish with a Line that reads and changes Odile's mood.

> [!NEED]
> The Lantern Ferry project with Odile in it ([set it up](../patterns.md#set-up-the-project) if you are starting here).

## Everything is declared

A condition (`when`), a value in a `set`, a `{placeholder}` in text — all are [expressions](../reference/expressions.md), and every name in one must be declared. In exchange the editor completes names, checks types as you type, and Playtest can mock anything the game would supply.

## Declare variables

1. Under **SCHEMA** in the project tree, click **Variables**. Click **+ Variable**: name *ferry.trips*, type **int**, owner **dialogue**, **Add**.
2. **+ Variable** again: *talk.asked_twice*, type **bool**, owner **dialogue**. In its form, set **scope** to **run**.

![The variable form: name, type bool, owner dialogue, scope run, default false](img/features/variables/variable-form.png)

| | dialogue-owned | game-owned |
|---|---|---|
| who stores it | the dialogue runtime, in its save | the game; dialogue asks for it |
| options | **scope**: **save** (kept in the save game) or **run** (reset when a dialogue starts and ends); a **default** | **access**: **read** (default) or **read_write**; a **mock** for Playtest |
| use it for | promises, flags, counts the dialogue owns | money, time, weather, skills — the game's own state |

Names may be dotted (`quest.ledger.stage`); the tree groups variables by their first part.

## Declare an enum

1. Under **SCHEMA**, click **Enums**, then **+ Enum**: name *Mood*, members *cold, wary, warm*.
2. Tick **ordered**.

![The Mood enum: ordered, with members cold, wary and warm](img/features/variables/enum.png)

An [enum](../reference/glossary.md#enum) value is written `Mood.warm`. Only an ordered enum may be compared with `<` and `>`.

## Give every character a variable

1. Under **SCHEMA**, click **Entity types**, then **Character**.
2. Click **+ Per-entity variable**: name *mood*, type **Mood**, owner **dialogue**.

   ![The per-entity variable mood on Character: type Mood, owner dialogue, default Mood.cold](img/features/variables/entity-variable.png)

3. Open the entities document (**⧉** on the **ENTITIES** line) and set Odile's **mood** cell to **Mood.wary**:

   ![The entities table with a mood column: Odile wary, the others cold](img/features/variables/override.png)

A [per-entity variable](../reference/glossary.md#per-entity-variable) is one declaration for a whole type: `odile.mood`, `pim.mood`, `partner.mood` in a conversation with a partner, `helper.mood` through a role. An entity may start with its own value; the rest start at the default.

## Write a condition

1. Create *ferry/trust* (title *Trust on the water*) and select its Line.
2. Click variant 1's **when** and type `odile.` — the field lists what can follow:

   ![The completion list after odile.: the field name and the variable mood](img/features/variables/completion.png)

3. Finish it wrongly, as `odile.mood == 'warm'`. The field marks the mistake at once:

   ![The when field underlined, with type.mismatch: cannot compare Mood with string](img/features/variables/type-error.png)

   Expressions are strictly typed: no comparing an enum with a string, no adding a number to text, no undeclared names. Fix it to `odile.mood >= Mood.warm`.
4. Give the variant the text *You again. Sit by me, it is warmer.*, add a second variant *Sit where you like.*, and set the speaker to *odile*.
5. Under **ACTIONS (DO)**, click **+ set**: **odile.mood**, value `Mood.warm`. Add an **End**.

## Play it twice

1. Click **▶ Play**, tick **Keep state between runs**, and play to the end. Odile is wary, so she says *Sit where you like.* — and the Line's action warms her up.
2. Click Playtest's **▶ Play** again: *You again. Sit by me, it is warmer.*
3. Open the **State** tab. Every dialogue-owned variable is listed with its current value, per-entity ones under each entity's id, and you can change any of them for the next steps:

   ![The State tab: ferry.trips, odile.mood Mood.warm, player.mood and stranger.mood cold, talk.asked_twice marked run](img/features/variables/state.png)

## What just happened

- Variables are declared once in the schema, with an **owner**, and a **scope** or an **access**.
- An **enum** named a set of values; **ordered** let them be compared.
- A **per-entity variable** gave every character a mood, and an entity overrode its start value.
- The expression field completed names and caught a type error before anything ran.
