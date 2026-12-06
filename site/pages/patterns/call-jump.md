---
title: Reuse with Call and Jump
summary: Write a piece of conversation once and run it from anywhere — with parameters, reading its result — or jump into another conversation for good.
---

# Reuse with Call and Jump

> [!MAKE]
> A haggling exchange written once, as its own conversation with a parameter for the asking price. Odile's bargaining scene calls it with a price of 3, reads how it ended, and either settles or jumps into a separate *casting off* conversation.

> [!NEED]
> The Lantern Ferry project with Odile in it ([set it up](../patterns.md#set-up-the-project) if you are starting here).

## The finished graph

![The bargaining scene: a Line, a Call to ferry/haggle with asking 3, a Select on result == 'deal', two Lines, an End and a Jump to ferry/departure](img/patterns/call-jump/finished.png)

A [Call](../reference/glossary.md#call) runs another conversation and then continues at its own **next**, like a function call. A [Jump](../reference/glossary.md#jump) goes to another conversation (or another node) and does not come back.

## Write the shared part

1. Click **+** beside **DIALOGUE**. Address *ferry/haggle*, kind **topic**, title *Haggling over the fare*. A [topic](../kinds/topic.md) is a conversation that is only ever called or included, never started on its own; it starts with a Choice.
2. In the conversation's inspector (click empty canvas to see it), under **ROLES AND PARAMS**, type *asking* in **new param** and click **Add**. Set its default to *2*.

   ![The param asking in the conversation inspector: type int, default 2](img/patterns/call-jump/param.png)

3. Write the Choice's options: *That is too much.* and, after <kbd>Tab</kbd>, *Fine, {asking} coins.* — a param reads like a variable, in text and in conditions.
4. After *That is too much.* add a Line (speaker *odile*): *{asking - 1}, then. Not a coin less.* Then an **End**, and set its **result** to *deal*.
5. After *Fine, {asking} coins.* add an **End** with the **result** *paid*.

   ![The End's result field holding paid](img/patterns/call-jump/result.png)

## Write where the scene jumps to

Create *ferry/departure* (title *Casting off*) with one Line by Odile, *Hold on to something. We cast off.*, and an **End**.

## Call it from a scene

1. Create *ferry/bargain* (title *Bargaining*). First Line, speaker *odile*: *Three coins tonight. The fog costs extra.*
2. With the Line selected, click **Call** in the palette. Before anything is added, the editor asks for the target:

   ![The prompt Call which conversation? with its target picker](img/patterns/call-jump/target-prompt.png)

3. Type *haggle* and press <kbd>Enter</kbd>. The Call appears, wired after the Line.
4. In the inspector, set **param asking** to `3`.

   ![The Call's inspector: target ferry/haggle, entry start, param asking 3](img/patterns/call-jump/call-inspector.png)

5. With the Call selected, add a **Select**. Set case 1's **when** to `result == 'deal'`. `result` is the [End](../reference/glossary.md#end)'s result of the conversation just called, readable in the node right after the Call.
6. After case 1 add a Line *A deal is a deal. Sit down.* and an **End**. After the default case add a Line *Generous of you.*
7. With that Line selected, click **Jump** in the palette, type *departure* and press <kbd>Enter</kbd>.

## Play it

1. Click **▶ Play** and choose **That is too much.** The transcript marks where the call starts and returns, with the result:

   ![The transcript: the call into ferry/haggle, the counter-offer of 2, the return with deal, and A deal is a deal.](img/patterns/call-jump/played-deal.png)

2. Click **↻ Restart** and choose **Fine, 3 coins.** — the option shows the argument, not the default. The scene thanks you and jumps:

   ![The transcript: the paid return, Generous of you., the jump to ferry/departure, and the casting-off line](img/patterns/call-jump/played-paid.png)

## When to use which

- **Call** a conversation for anything said in more than one place: haggling, a *who are you?* exchange, a companion's standard reaction. Write it once, fix it once.
- **Params** let the caller fill in the details (a price, an item, a character — see [roles](../features/many-npcs.md)); **result** tells the caller how it went.
- **Jump** when the conversation should *become* another one: a scene handing over to the next. A Jump to `#node` stays in the same conversation and saves drawing a long wire.
- Calls nest; a called conversation can call others.

> [!TIP]
> Click the target name on a Call or Jump node to open that conversation; **Alt+←** comes back.

## What just happened

- A **topic** with a **param** ended with a **result**.
- A **Call** ran it with an argument and continued; a **Select** branched on `result`.
- A **Jump** moved to another conversation and did not return.
