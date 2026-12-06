---
title: Bark
summary: One-shot ambient lines the game plays without entering dialogue — shuffled variants, found by dispatch, and the rules barks obey.
---

# Bark

> [!MAKE]
> Odile's ambient lines — what she mutters as you walk past the jetty. One Line with three variants, shuffled, that the game asks for with *Odile, bark*.

> [!NEED]
> The Lantern Ferry project with Odile in it ([set it up](../patterns.md#set-up-the-project) if you are starting here).

## The finished bark

![The bark conversation: the strip says BARK with its dispatch, one Line with shuffle and two more variants, and an End](img/kinds/bark/finished.png)

A **bark** is a conversation the game plays *beside* whatever is going on: no dialogue mode, no camera, no waiting for the player. It is usually a single Line with several variants.

## Build it

1. Click **+** beside **DIALOGUE**: *ferry/odile_barks*, kind **bark**, title *Odile, ambient*.
2. Select the Line, set its speaker to *odile*, and type three variants in the inspector (**+ variant** for each new one): *Lantern’s lit. Who is crossing?*, *Mind the mooring ropes.*, *River’s high tonight.*
3. Set **pick** to **shuffle**: each variant once, in random order, then a new order.
4. Add an **End** after the Line.
5. Click empty canvas. Under **DISPATCH** click **+ dispatch block**, pick **odile** as the **entity**, then add the tag **bark** with **+ dispatch tag** and remove **talk** with its **×**.

![The dispatch block: entity odile, tag bark](img/kinds/bark/dispatch.png)

## Play it as the game does

1. Click **▶ Play**. A bark can be played like any conversation, from its start: you hear one variant.
2. Open Playtest's **Tools** tab. Under **Bark**, pick **odile** and **bark** and click **Bark** twice. Each click asks dispatch for Odile's bark and plays it at once, without touching the dialogue:

   ![The Tools tab's Bark section: odile, bark, and the line it played](img/kinds/bark/tools-bark.png)

   The run and the first two barks say all three variants, once each; the third bark starts a new shuffled bag (it may repeat the last line — shuffle does not guard against that).

## The rules barks obey

- **No Choice.** A bark never waits for the player. A Choice in a bark stops it there, and the editor warns:

  ![The Problems panel listing flow.choice_in_bark: a bark cannot present a Choice](img/kinds/bark/choice-warning.png)

  (To see it, select the Line and click **Choice** in the palette; then press <kbd>Ctrl</kbd>+<kbd>Z</kbd> to take it back.)
- **No blocking commands.** A command the game must finish before the dialogue goes on would hold up the street; it stops the bark and is a warning too. Non-blocking commands are fine.
- **Private state.** A bark gets its own run-scope variables, discarded when it ends, so it never disturbs a dialogue in progress. Save-scope variables, counts and pick state are shared as usual — that is why the shuffle continued across barks.
- **Checks resolve themselves** in a bark: no step, the roll is taken.
- **Dispatch decides which bark.** Several barks for the same entity and tag compete by **when** and **priority**, like scenes. A generic bark for any Character with a lower priority covers everyone else.

## What just happened

- A **bark** conversation held one shuffled Line.
- Its dispatch block answered *Odile, bark*.
- Playtest's **Tools ▸ Bark** played it the way a game does, beside the dialogue.
