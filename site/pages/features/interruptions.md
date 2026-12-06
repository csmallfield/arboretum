---
title: Interruptions
summary: What happens when the game cuts into a conversation — abandon, suspend and resume with on_resume, or never — and how to try it in Playtest.
---

# Interruptions

> [!LEARN]
> How a conversation says what an interruption does to it. Odile's flood story is **suspended** when the game cuts in and comes back with *Now, where was I?*; a scene that must not be cut says **never**.

> [!NEED]
> The Lantern Ferry project with Odile in it ([set it up](../patterns.md#set-up-the-project) if you are starting here).

## Three policies

A raid arrives mid-conversation; a fight breaks out; a cut-scene must play. The game calls **interrupt**, and the conversation's **interrupt** setting decides:

| interrupt | what interrupt() does |
|---|---|
| **abandon** (default) | the dialogue ends as abandoned; its deferred commands still run |
| **suspend** | the dialogue is parked — where it was, its run-scope variables, its queued commands — and comes back on **resume**, through the **on resume** entry if it has one |
| **never** | refused; the dialogue goes on. For scenes that must not be cut |

The policy of the *outermost* conversation counts: a conversation it calls does not change it. Only one dialogue can be parked at a time; others may play while it waits.

## Build it

1. Create *ferry/flood_story* (title *The flood story*). Three Lines by *odile*, wired in a row, then an **End**: *Did I ever tell you about the great flood?*, *The water came up to the lantern hook. The lantern hook!*, *And I rowed the miller’s goat across. Twice.*
2. Click empty canvas, add a **Line** on its own: *Now, where was I? Ah, yes.*, then an **End** after it.
3. With nothing selected, add an entry *where_were_we* under **ENTRIES** and point it at that Line with its **→ node** picker (type *where was I* and press <kbd>Enter</kbd>).
4. Set **interrupt** to **suspend**. An **on resume** field appears; pick **where_were_we**.

   ![The conversation inspector: interrupt suspend, on resume where_were_we](img/features/interruptions/policy.png)

![The flood story: the strip reads INTERRUPT suspend, on resume where_were_we; three Lines and an End, and the resume Line on its own with its entry marker](img/features/interruptions/finished.png)

The resume Line is not wired from the story. It is reached only on resume, played as a call: when it ends, the story picks up where it stopped.

## Try it in Playtest

1. Click **▶ Play** and **Continue** past the first line. The run controls offer **⏸ Interrupt (suspend)**:

   ![The run controls with Interrupt (suspend)](img/features/interruptions/interrupt-button.png)

2. Click it. The dialogue is parked:

   ![The transcript ending with suspended (interrupted; resume to continue)](img/features/interruptions/suspended.png)

3. Click **Resume**, then play to the end. *Where was I?* plays first, then the line that was on screen is said again, and the story goes on:

   ![The transcript after Resume: the call to where_were_we, the return, the second line again, the third line, the end](img/features/interruptions/resumed.png)

4. Now set **interrupt** to **never** (and clear **on resume**, which only applies to **suspend**). Play again: the button is disabled.

   ![The run controls with Interrupt (never) disabled](img/features/interruptions/never.png)

**■ Stop** always ends the dialogue, whatever the policy: that is the game's own decision (the player quit, the NPC died), not an interruption.

## Good to know

- On resume, a menu is rebuilt from the current state — options that no longer apply are gone; a line is shown again; a check keeps its rolled result; a blocking command being waited for is not sent again.
- An abandoned dialogue still delivers its **at end** commands (see [Commands](commands.md)), so "they attack when it is over" happens even if it is cut short.
- A parked dialogue is part of the save game.

## What just happened

- **interrupt: suspend** parked the story on **⏸ Interrupt**; **Resume** played the **on resume** entry and continued.
- **interrupt: never** made the conversation refuse interruptions.
