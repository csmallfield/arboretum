---
title: Fork and rejoin
summary: A choice whose branches meet again — and a later line that remembers which branch was taken.
---

# Fork and rejoin

> [!MAKE]
> Odile asks for the fare: two coins or a song. Each answer gets its own reply, then both paths meet again at one line. A last line is said only if you sang, so the conversation remembers which way you went.

> [!NEED]
> The Lantern Ferry project with Odile in it ([set it up](../patterns.md#set-up-the-project) if you are starting here).

## The finished graph

![A Line, a Choice with two options, one reply Line per option, both replies wired into one shared Line, then a Line with a when, then an End](img/patterns/fork-rejoin/finished.png)

## Build it

1. Click **+** beside **DIALOGUE**, create *ferry/fare* (title *Paying the fare*).
2. Give the first Line the speaker *odile* and the text *Two coins, or a song. The river takes either.*
3. With the Line selected, click **Choice** in the palette. A Choice with two options appears, wired after the Line.
4. Double-click its first option and type *Two coins. Here.*, press <kbd>Tab</kbd>, type *I will sing for it.*, press <kbd>Enter</kbd>.
5. Click the first option's row to select its output, then click **Line** in the palette. Set speaker *odile*, text *Coins it is. Warm ones, too.*
6. Click the second option's row, add a **Line** the same way: *Go on, then. Something slow.*
7. Select the first reply (*Coins it is…*) and add one more **Line** after it: *Sit down. We cast off.* This is where the branches meet.
8. Now wire the second reply into it. Drag from the dot on the right edge of *Go on, then…* and drop it on *Sit down. We cast off.*

   ![An arrow from the second reply's output port to the shared Line](img/patterns/fork-rejoin/rejoin-wire.png)

## Remember which branch was taken

The editor counts every option that is picked. `seen(…)` is true once something has been picked or said, so a later node can ask which option was chosen.

1. Select *Sit down. We cast off.* and add a **Line** after it: *And hum it again on the way. The water likes it.*
2. In the inspector, click the node's **when** field and type `seen(sing`. A list opens with every line and option whose text matches:

   ![The when field holding seen(sing with the option I will sing for it. offered below](img/patterns/fork-rejoin/seen-completion.png)

3. Press <kbd>Enter</kbd>. The field now reads `seen(l_…)`, with the option's [uid](../reference/glossary.md#uid) — its permanent id.
4. Add an **End** after this Line.

A node whose **when** is false is skipped: nothing is said, and the flow goes on through its output as if it were not there. That is the [gate rule](../reference/glossary.md#when).

## Play it

1. Click **▶ Play**, continue through the first line, and choose **I will sing for it.**

   ![The transcript: the song reply, the shared line, and the hummed line](img/patterns/fork-rejoin/played-sing.png)

2. Click **↻ Restart** and choose **Two coins. Here.** this time. The last line is skipped:

   ![The transcript: the coins reply and the shared line, then the end](img/patterns/fork-rejoin/played-coins.png)

## When to use it

Use a fork and rejoin when the player's answer changes the next few lines but not where the conversation is going. It keeps the graph narrow: two short branches instead of two copies of everything after them.

To make the choice matter later, react to it rather than keeping the branches apart: a gated line like the one above, a [variant](reactive-lines.md), or a variable you set in the branch ([Remembering](remembering.md)). Copying the rest of the conversation into each branch doubles the writing and the testing for every later edit.

## What just happened

- One **Choice** forks the flow: each option has its own output.
- Dragging from an output port onto a node wires them; two wires may lead into one node.
- `seen(uid)` asks whether an option was picked (or a line said). A node's **when** gates it: false means skipped.
