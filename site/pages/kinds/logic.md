---
title: Logic
summary: A decision graph with no speech — run by the game from its own systems, and called from a scene.
---

# Logic

> [!MAKE]
> A small decision — *should the ferry sail?* — written as a graph that says nothing and returns *sail* or *wait*. A scene calls it to decide what Odile says, and the game could run the same graph from its own code.

> [!NEED]
> The Lantern Ferry project with Odile in it ([set it up](../patterns.md#set-up-the-project) if you are starting here).

## The finished graph

![A logic graph: the strip says LOGIC, a Select on the weather leads to an End with result wait or an End with result sail](img/kinds/logic/finished.png)

A **logic graph** uses only flow nodes — Select, Check, Do, Call, Jump, End — and returns its End's result. It is how a game's own systems (an event, a guard deciding to raise the alarm) share the conditions and state the dialogue uses, written in the same editor and checked by the same validator.

## Build it

1. Under **SCHEMA**: **Enums** ▸ **+ Enum** *Weather* (*calm, fog, storm*); **Variables** ▸ **+ Variable** *river.weather*, type **Weather**, owner **game**.
2. Click **+** beside **DIALOGUE**: *ferry/should_sail*, kind **logic**, title *Should the ferry sail?* A new logic graph starts with a single End, since a Line is not allowed in one.
3. Click empty canvas and add a **Select** from the palette. Drag the **▶ start** marker from the End onto the Select, then select the old End and press <kbd>Delete</kbd>.
4. Set the Select's case 1 **when** to `river.weather == Weather.storm`.
5. Add an **End** after case 1 with the **result** *wait*, and an **End** after the default case with the **result** *sail*.

## Call it from a scene

1. Create *ferry/at_the_jetty* (title *At the jetty*). First Line by *odile*: *Let me look at the water.*
2. Add a **Call** after it, targeting *should_sail*.
3. Add a **Select** after the Call with case 1 **when** `result == 'sail'`.
4. Case 1 → Line *Water is kind tonight. We go.* and an **End**; default → Line *Not in this. We wait for morning.* and an **End**.

![The scene: a Line, the Call to ferry/should_sail, a Select on its result, two Lines and two Ends](img/kinds/logic/scene.png)

## Play it

1. Click **▶ Play**. Before continuing, set **river.weather** to **storm** on the **State** tab, go back to **Dialogue** and play on:

   ![The transcript: the call into ferry/should_sail returns wait, and Odile refuses to sail](img/kinds/logic/played-storm.png)

2. Now run the graph the way the game would, on its own. Open the **Tools** tab; under **Run a logic graph**, pick **ferry/should_sail** and click **Run**:

   ![Tools ▸ Run a logic graph: result wait, the path through two nodes](img/kinds/logic/tools-run.png)

   It runs to its End at once, in the current state (the storm you set), and shows the result, the path it took (**show path on canvas** highlights it) and the commands it would have run. Commands are returned to the game rather than performed — the game decides what they mean outside a conversation.

> [!NOTE]
> The **Tools** tab works on the current Playtest run, so it needs one: play any conversation first. A logic graph itself cannot be played with **▶ Play** (it is never started like a scene).

## The rules for logic graphs

- No Line and no Choice (`logic.content`): a logic graph never speaks or asks.
- A blocking command needs **wait: false** (`logic.blocking`): nothing waits in a logic graph.
- It is never dispatched and never started; it is **called** (from a dialogue, where its Checks become check steps) or **run** by the game.
- Its Calls and Jumps may only enter other logic graphs.
- Like any conversation it may declare params, roles and a partner.

For conditions that are a single expression rather than a graph, use a [rule](../features/rules.md).

## What just happened

- A **logic** conversation decided with a Select and returned a **result**.
- A scene **called** it and branched on the result.
- Playtest's **Tools ▸ Run a logic graph** ran it as a game's own code would.
