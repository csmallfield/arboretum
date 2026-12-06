---
title: Remembering
summary: A variable set by an action, read later in the same conversation and in a different one.
---

# Remembering

> [!MAKE]
> If you ask Odile her name, the conversation remembers it: her next line changes, and so does what she says in a second conversation, at the landing.

> [!NEED]
> The Lantern Ferry project with Odile in it ([set it up](../patterns.md#set-up-the-project) if you are starting here).

## The finished graph

![The Introductions conversation: a Choice, a Do node after the first option, two replies meeting at a Line with two variants, then an End](img/patterns/remembering/finished.png)

`seen()` (see [Fork and rejoin](fork-rejoin.md)) remembers that a line was said. A [variable](../reference/glossary.md#variable) remembers anything you decide, under a name you choose, and any conversation can read it.

## Declare the variable

1. Under **SCHEMA**, click **Variables**, then **+ Variable**.
2. Name *ferry.knows_name*, type **bool**, owner **dialogue**. Click **Add**.

Dialogue-owned variables are stored by the dialogue runtime and saved with the game. They start at their default — **false** for a bool. The dot in the name is only a naming convention; the tree groups variables by it.

## Set it with a Do node

1. Go back to the canvas and create *ferry/introductions* (title *Introductions*). First Line, speaker *odile*: *You look lost.*
2. Add a **Choice** with two options: *What is your name?* and *Say nothing.*
3. Select the first option's row and click **Do** in the palette. A [Do](../reference/glossary.md#do) node runs actions and says nothing.
4. In the inspector, click **+ set**. Pick **ferry.knows_name** as the variable and type `true` as the value.

   ![The Do node's set action: the variable ferry.knows_name, the value true](img/patterns/remembering/do-set.png)

5. After the Do node add a Line: *Odile. Now you know.*
6. After the second option add a Line: *Suit yourself.*

## React to it in the same conversation

1. Select *Odile. Now you know.* and add one more Line after it. Set its speaker to *odile*.
2. In the inspector, type its text in **variant 1**: *Hold tight. Odile has never lost a passenger.*, and type `ferry.knows_name` in that variant's **when**.
3. Click **+ variant** and type the second variant's text: *Hold tight.* Leave its **when** empty.

   ![The two variants in the inspector: the first gated on ferry.knows_name, the second always](img/patterns/remembering/variants.png)

4. Wire *Suit yourself.* into this Line too, and add an **End** after it.

A Line says the first [variant](../reference/glossary.md#variant) whose **when** passes. Put the conditional ones first and the plain one last.

## React to it in another conversation

1. Create *ferry/landing* (title *The landing*). On its Line set speaker *odile*, variant 1 *Safe ashore. Ask for Odile when you come back.* with **when** `ferry.knows_name`, and variant 2 *Safe ashore. Off you go.*
2. Add an **End** after it.

## Play both

1. Open *ferry/introductions*, click **▶ Play** and choose **What is your name?**

   ![The transcript: Odile tells her name, then the longer Hold tight line](img/patterns/remembering/played-first.png)

2. Open *ferry/landing* in the project tree. At the bottom of Playtest, tick **Keep state between runs**:

   ![Playtest's footer with Keep state between runs ticked](img/patterns/remembering/keep-state.png)

3. Click Playtest's **▶ Play**. The landing remembers:

   ![The landing's transcript: Safe ashore. Ask for Odile when you come back.](img/patterns/remembering/played-second.png)

Without **Keep state between runs**, every run starts from the defaults, so the landing would say *Off you go.* A game keeps the variable in its save; Playtest's checkbox is how you test that in the editor.

## When to use it

Use a variable when a fact must outlive the moment: a promise made, a name learned, a door opened. Set it where it happens, read it wherever it matters.

- A **bool** is a flag; an **int** counts; an **enum** names a stage (`Stage.active`).
- Variables have a **scope**: **save** (the default, kept in the save game) or **run** (reset when a dialogue starts and when it ends). See [Variables and conditions](../features/variables.md).
- Prefer a variable over `seen()` when the fact has a meaning of its own; `seen()` is best for "has this exact line been said".

## What just happened

- You declared a dialogue-owned variable and set it in a **Do** node.
- A Line's **variants** reacted to it in the same conversation.
- A second conversation read the same variable; **Keep state between runs** carried it over in Playtest.
