---
title: Playtest and scenarios
summary: Play any conversation from any point with no game — start points, step back, the State tab, scenarios saved from a run, and replay after an edit.
---

# Playtest and scenarios

> [!LEARN]
> Everything Playtest can do while you write: start anywhere, go back a decision, change the state the game would supply, keep a state as a **scenario** on the canvas, and replay to the same point after editing a line.

> [!NEED]
> The Lantern Ferry project with Odile in it ([set it up](../patterns.md#set-up-the-project) if you are starting here). Build *ferry/tickets* as in [Gated options](../patterns/gated.md): a game-owned *coins* variable, Odile's *Two coins to cross.*, and a Choice with *Here you are.* (gated on `coins >= 2`, **show locked**, leading to *Climb in, then.*) and *I will walk.* (leading to *It is a long way round.*), each ending in an End.

## No game needed

Playtest runs the project **as it is now** — unsaved edits included — on the same runtime a game uses. Anything the game would supply (game-owned variables, function results, command handling) comes from a **mock host** you can edit. Click **▶ Play** in the toolbar to open it.

## Start points

![Playtest's start bar: the start point list, Play, From node, and Talk to with an entity and a tag](img/features/playtest/start-bar.png)

- **Start point** lists the open conversation's entries and its scenarios; **▶ Play** starts there.
- **From node** starts at the node selected on the canvas — handy in the middle of a long scene.
- **Talk to** asks dispatch which conversation an entity would say, as the game does (see [Scene](../kinds/scene.md)).
- Every node's inspector also has **▶ Play from here**, and each scenario card a **▶**.

## Step back

1. Play *ferry/tickets* and choose **I will walk.**
2. Click **⟲ Step back**. The run is back at the options, as it was:

   ![The run controls: Restart, Step back, Interrupt, Stop, and the seed](img/features/playtest/step-back.png)

Step back replays the run from its start with the same seed and every input but the last, so random results come out the same.

## Change the state

Open the **State** tab. It lists every dialogue-owned variable (editable), the game-owned ones from the mock host, function results, memory (what has been seen) and registered entities. Set **coins** to *5*:

![The State tab: dialogue-owned and game-owned variables, coins set to 5](img/features/playtest/state.png)

Changes apply from the next step on; a menu already on screen is not rebuilt.

## Keep a state as a scenario

1. Open the **Tools** tab. Under **Save state as scenario**, name it *Five coins in the purse* and click **Save as scenario**:

   ![Save state as scenario with its title field and button](img/features/playtest/save-scenario.png)

2. The scenario appears on the canvas as a card wired to where it starts:

   ![The scenario card on the canvas, wired to the first Line, with its play button](img/features/playtest/scenario-card.png)

3. Click the card to edit it in the inspector — start, seed, variables, mocked function results, what has been seen, entities to register:

   ![The scenario inspector: start, seed, the variable coins = 5, seen lines](img/features/playtest/scenario-inspector.png)

4. Click the card's **▶**. The run starts in that state: *Here you are.* is open. Choose it.

A [scenario](../reference/glossary.md#scenario) is a named starting state: *the night of the storm, with the ledger found, Odile friendly*. It is stored in the conversation's layout file — editor data, never built into the game.

## Replay after an edit

1. While the run is past *Climb in, then.*, double-click that Line and change it to *Climb in, then. Mind your head.*
2. Playtest notices the project changed:

   ![The notice The project changed since this run started, with Replay to the same point and Restart](img/features/playtest/stale.png)

3. Click **Replay to the same point**. The run is rebuilt on the edited project with the same start, seed and choices:

   ![The replayed transcript ending with Climb in, then. Mind your head.](img/features/playtest/replayed.png)

This is the writing loop: play to the line, fix it, replay, read it in place.

## Also in Playtest

- **Restart** runs again from the same start and seed; the **seed** field changes it.
- **Keep state between runs** carries variables and memory into the next run, to play scenes in sequence.
- **Finish commands automatically** skips the **Done** clicks for blocking commands.
- **Follow on canvas** keeps the node being played in view; click a line in the transcript to jump to its node.
- **Tools**: evaluate a [rule](rules.md), run a [logic graph](../kinds/logic.md), play a [bark](../kinds/bark.md), save and restore the runtime mid-conversation.
- **Interrupt**, **Resume** and **Stop**: see [Interruptions](interruptions.md).

## What just happened

- Playtest started from an entry, stepped back a decision and took a mocked value from the State tab.
- **Save as scenario** kept that state on the canvas, and the card played from it.
- **Replay to the same point** showed an edit where it happens.
