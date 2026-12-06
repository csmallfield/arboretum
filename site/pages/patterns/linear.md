---
title: Linear
summary: Lines in sequence — the simplest shape, and the building block of every other pattern.
---

# Linear

> [!MAKE]
> Odile's boarding instructions: three lines one after another, then an End. You build them from the node palette, so each new Line is wired as you add it.

> [!NEED]
> The Lantern Ferry project with Odile in it. If you are starting here, [set it up](../patterns.md#set-up-the-project) first: it takes a minute.

## The finished graph

![Three Lines spoken by Odile in a row, wired left to right, ending in an End node](img/patterns/linear/finished.png)

A [Line](../reference/glossary.md#line) has one output, **next**. Wire Lines one after another and they are said in that order. The last one leads to an [End](../reference/glossary.md#end).

## Build it

1. In the project tree, click **+** beside **DIALOGUE**. Type *ferry/boarding* as the address and *Boarding the ferry* as the title, keep the kind **scene**, and click **Create**.

   The new conversation has one empty Line with an error badge: it has no text and no next yet.

   ![The new conversation's single empty Line, spoken by You (PC)](img/patterns/linear/new-conversation.png)

2. Click the Line's header to select it. In the inspector, click **speaker**, type *odile* and press <kbd>Enter</kbd>.
3. Double-click the Line's text on the canvas, type *Step aboard. Mind the gap between the boat and the jetty.* and press <kbd>Enter</kbd>.
4. With the Line still selected, click **Line** in the node palette.

   ![The node palette with Line highlighted](img/patterns/linear/palette.png)

   A new Line appears to the right, wired from the first, and is selected.
5. Set its speaker to *odile* and its text to *Sit on the left. The boat lists to starboard when it is full.*
6. Do the same once more: **Line** from the palette, speaker *odile*, text *Hold the rail. We push off now.*
7. With the third Line selected, click **End** in the palette.

The error badges are gone, and the status line reads **0 errors**.

## Play it

1. Click **▶ Play** in the toolbar.
2. Press <kbd>Enter</kbd> after each line.

![The Playtest transcript: Odile's three lines in order, then the end](img/patterns/linear/played.png)

## When to use it

Use it for anything said without the player deciding: an introduction, instructions, a reply. Most of every other pattern is short linear runs between decisions.

Keep runs short. Three or four Lines between decisions reads well; a long run is a monologue, and players skip monologues.

> [!TIP]
> A Line can hold several **variants** — different ways of saying the same thing, picked by condition or in turn. You do not need a second path for a second wording. See [Reactive lines](reactive-lines.md).

## What just happened

- A new conversation starts with one Line and a **start** entry.
- With a node selected, the palette adds the new node *after* it and wires it.
- A Line without a **next** is an error until it leads somewhere; an **End** finishes the path.
