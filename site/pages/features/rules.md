---
title: Rules
summary: Named, typed expressions shared by dialogue and the game — declared once, tried in the editor, called like functions.
---

# Rules

> [!LEARN]
> How to write a condition or a calculation once and use it everywhere: in conversations and in the game's own code. You write two rules — *is it safe to sail?* and *what is the fare?* — try them in the rules document, use them in a Line, and evaluate one from Playtest as the game would.

> [!NEED]
> The Lantern Ferry project with Odile in it ([set it up](../patterns.md#set-up-the-project) if you are starting here). Declare an enum *Weather* (*calm, fog, storm*), a game-owned variable *river.weather* of type **Weather**, and a dialogue-owned **int** *ferry.trips* ([Variables and conditions](variables.md) shows how).

## Write the rules

1. Click **⧉** on the **RULES** line of the project tree. The rules document opens.
2. Click **+ Rule**. Name *ferry.safe*, returns **bool**, and — since there is no rules file yet — type *ferry* as the **new file name**. Click **Add**.
3. In **expression** type `river.weather != Weather.storm`.
4. Click **+ Rule** again: *ferry.fare*, returns **int**. Under **PARAMS**, click **+ param**, name it *trips*, type **int**, and click **Apply**. Its expression: `trips >= 5 ? 1 : 2` — one coin for regulars.
5. Under **TRY IT**, type *7* for **trips** and click **Evaluate**:

![The ferry.fare rule: param trips int, returns int, expression trips >= 5 ? 1 : 2, and try it = 1 against the defaults](img/features/rules/rule.png)

A [rule](../reference/glossary.md#rule) is a named expression with typed params and a return type, stored in `rules/*.rules.json`. It sees the schema's variables and entities and its own params — nothing of any one conversation (no `partner`, no roles), which is what lets the game use it too. A rule may call other rules, but not itself.

## Use them in a conversation

1. Create *ferry/fare_board* (title *The fare board*). Its Line, by *odile*: *That will be {ferry.fare(ferry.trips)} coins tonight.*
2. Set the node's **when** to `ferry.safe()`, and add an **End**.

![The Line: text with ferry.fare(ferry.trips), gated by when ferry.safe()](img/features/rules/used.png)

Rules are called like functions, with their params in order. Change the fare once in the rule and every conversation (and the game) follows.

## Play it, and ask as the game would

1. Click **▶ Play**:

   ![The transcript: That will be 2 coins tonight.](img/features/rules/played.png)

2. On the **State** tab set **river.weather** to **storm**. Then on the **Tools** tab, pick **ferry.safe** under **Evaluate a rule** and click **Evaluate**:

   ![Evaluate a rule: ferry.safe = false](img/features/rules/tools-evaluate.png)

   That is the call a game's systems make — an event deciding whether the ferry runs, a vendor computing a price — against the same state the dialogue sees.

## When to use a rule

- A condition used in more than one place (*the raid has started*, *the player is trusted*).
- A value computed the same way everywhere (a price, a bonus).
- Logic the game must agree with the dialogue on.

For a decision with several steps, use a [logic graph](../kinds/logic.md) instead.

## What just happened

- Two **rules** were declared, one with a param, and tried in the rules document.
- A Line called them for its gate and its text.
- Playtest's **Tools ▸ Evaluate a rule** evaluated one as a game would.
