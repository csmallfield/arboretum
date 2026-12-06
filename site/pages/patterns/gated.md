---
title: Gated options
summary: Options that are hidden or shown locked until a condition holds, an option that costs something, and the otherwise every gated menu needs.
---

# Gated options

> [!MAKE]
> Odile's fare. Paying is offered only if you have two coins — shown locked when you do not — and it takes them. A token option stays hidden unless you have a token. A third option appears only when you cannot pay. Because every option is gated, the menu also gets an **otherwise**.

> [!NEED]
> The Lantern Ferry project with Odile in it ([set it up](../patterns.md#set-up-the-project) if you are starting here).

## The finished graph

![The Choice with three gated options — the first tagged when, lock and do — each leading to a reply and an End, and a dashed otherwise wire to a fourth End](img/patterns/gated/finished.png)

## Declare what the options test

Conditions may only name things that are declared. You need two [variables](../reference/glossary.md#variable).

1. In the project tree, under **SCHEMA**, click **Variables**. The variables document opens in the centre.
2. Click **+ Variable**. Name it *coins*, type **int**, owner **game**, and click **Add**.
3. In the form on the right, set **access** to **read_write**.

   ![The coins variable's form: owner game, access read_write](img/patterns/gated/variable-coins.png)

   The game keeps the player's coins; dialogue reads them through the game and, with **read_write**, may change them. In Playtest there is no game, so the **mock** value (0) stands in.
4. Click **+ Variable** again: *ferry.has_token*, type **bool**, owner **dialogue**. Dialogue keeps this one itself, starting at **false**.
5. Click the conversation's tab (left of the document tabs) to go back to the canvas.

## Build the menu

1. Create a conversation *ferry/gate* (title *At the gate*). First Line, speaker *odile*: *Two coins to cross. No coins, no crossing.*
2. Add a **Choice** after it with three options: *Here, two coins.*, *I have a ferryman’s token.*, *Could I cross for a story?*
3. Give each option a reply Line (speaker *odile*) and an **End** after the reply: *Two coins. Climb in.*, *A token. Free passage, then.*, *A story, then. Make it a long one.*

## Gate the options

Select the Choice. In the inspector, each option has its own **when**.

1. Option 1: type `coins >= 2` in its **when**. A second field appears below it; set it to **show locked**.
2. Still on option 1, open **do (0)** and click **+ set**. Pick **coins** as the variable, the operator **-=**, and type `2` as the value.

   ![Option 1 in the inspector: its when, show locked, and a set action taking two coins](img/patterns/gated/option-gated.png)

3. Option 2: **when** `ferry.has_token`. Leave the second field on **hide when unavailable**.
4. Option 3: **when** `coins < 2`.

Now every option has a condition, and the inspector reports an error at the top: if all three were false, the menu would be empty and the player stuck.

![The flow.soft_lock error in the inspector with its Add an otherwise that ends button](img/patterns/gated/soft-lock.png)

5. Click **Add an otherwise that ends**. The Choice gets an [otherwise](../reference/glossary.md#otherwise) output wired to a new End, and the error is gone.

## Play it

1. Click **▶ Play** and continue past the first line. With 0 coins the paid option is there but locked, and the token option is hidden:

   ![Playtest showing Here, two coins. locked and Could I cross for a story? open](img/patterns/gated/played-locked.png)

2. Choose **Could I cross for a story?** to finish the run.
3. Click **↻ Restart**. Before continuing, open Playtest's **State** tab and set **coins** to *5* under **Game-owned variables (mock host)**:

   ![The State tab with coins set to 5](img/patterns/gated/state-coins.png)

4. Back on the **Dialogue** tab, continue. Now only the paid option is offered — the story option needed fewer than two coins:

   ![Playtest offering only Here, two coins.](img/patterns/gated/played-paid.png)

5. Choose it. Open the **State** tab again: **coins** is now 3.

## When to use it

- **show locked** tells the player an option exists and what it needs — good for skill and money options (*[Strength 6]*). **hide** keeps the menu clean for options the player should not know about yet.
- An option's **do** runs only when it is picked, so a price is paid exactly once.
- Gating several options on one fact, as here, replaces a separate branch per situation.
- **otherwise** is the safety net. The editor requires it unless at least one option has no **when** and no **once**.

## What just happened

- A condition can only name declared things; you declared one game-owned and one dialogue-owned variable.
- An option's **when** hides it, or shows it locked, while false.
- An option's **do** changes state when it is picked.
- A menu that could be empty needs an **otherwise**; the quick fix adds one.
