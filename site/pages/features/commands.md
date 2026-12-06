---
title: "Commands: telling the game to do things"
nav: Commands
summary: Declare a command with typed arguments, use it in a Do node, choose blocking, non-blocking or at the end, and see how Playtest stands in for the game.
---

# Commands: telling the game to do things

> [!LEARN]
> How a conversation asks the game for things it cannot do itself — ring a bell, play an animation, fade the screen. You declare three commands, use them in a Do node, and play them in Playtest, where they are logged as stubs and the blocking one waits for you.

> [!NEED]
> The Lantern Ferry project with Odile in it ([set it up](../patterns.md#set-up-the-project) if you are starting here).

## What a command is

BDF owns *what happens and in what order*; the game owns *how it looks and sounds*. A [command](../reference/glossary.md#command) is the hook between them: a name and typed arguments, declared once. The conversation says when to run it; the game registers a handler for the name. Commands return nothing — to learn something from the game, read a game-owned variable or call a function.

## Declare commands

1. Under **SCHEMA**, click **Commands**, then **+ Command**. Name it *ring_bell* and click **Add**. No arguments, not blocking.
2. **+ Command** *fade_out*. Click **+ arg**, name it *seconds*, type **float**, click **Apply (rewrites the uses)**, then tick **blocking**.
3. **+ Command** *play_anim*. Add two args: *actor* (**ref:Character**) and *clip* (**string**), apply, tick **blocking**, and give it a **doc**: *Play a one-shot animation and wait for it.*

![The play_anim command: arguments actor (ref:Character) and clip (string), blocking ticked, a doc](img/features/commands/command.png)

Arguments are a list: their order is the order the game receives them in. Renaming or reordering them later rewrites every use.

## Use them

1. Create *ferry/casting_off* (title *Casting off*). First Line by *odile*: *Hold tight.*
2. With the Line selected, add a **Do** node. In the inspector click **+ command** three times and pick, in order, **ring_bell**, **play_anim** and **fade_out**.
3. Fill the arguments — each is an expression: **actor** `odile`, **clip** `'push_off'` (a string, in single quotes), **seconds** `2.5`.
4. Tick **at end (deferred)** on **fade_out**.

   ![The Do node's three commands in the inspector: ring_bell, play_anim with its arguments and wait ticked, fade_out with at end ticked](img/features/commands/do-commands.png)

5. Add a Line *And we are off.* after the Do node, and an **End**.

![The conversation: Hold tight., the Do node listing its three commands, And we are off., End](img/features/commands/finished.png)

| | when the dialogue reaches it | use it for |
|---|---|---|
| **not blocking** | delivered to the game; the dialogue goes straight on | sounds, camera cuts, anything that may overlap the next line |
| **blocking** | delivered, and the dialogue waits until the game says it is done | animations the next line must follow, a fade before a scene change |
| **wait** unticked on a blocking command | delivered without waiting, this once | the rare exception |
| **at end (deferred)** | queued, delivered when the dialogue closes — at its End, or when it is abandoned | consequences: *start combat when this conversation is over*, even if the player walks away |

## Play it

1. Click **▶ Play** and press **Continue** after *Hold tight.* Playtest has no game, so it stands in for one: **ring_bell** is logged and play goes on; **play_anim** is blocking, so the run waits:

   ![Playtest waiting for play_anim, with a Done button](img/features/commands/waiting.png)

2. Click **Done**, as the game would when the animation finished. Continue to the end:

   ![The transcript: ring_bell, play_anim with its arguments marked done, the second line, and fade_out marked at end](img/features/commands/played.png)

   **fade_out** runs last, when the dialogue closes. Tick **Finish commands automatically** at the bottom of Playtest to skip the **Done** clicks.

## What the game implements

The game registers one handler per command name and is handed each command as it runs, with its arguments in declaration order and two flags: whether the dialogue waits for it, and whether it was deferred. For a blocking command it calls back when finished. A command the game has no handler for is logged and skipped: dialogue never hangs on a missing handler. See [Using it in Godot](godot.md).

## What just happened

- Three **commands** were declared with typed arguments.
- A **Do** node used them; one was **blocking**, one **deferred** to the end.
- Playtest logged each as a stub and waited on the blocking one until **Done**.
