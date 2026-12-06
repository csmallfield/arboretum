---
title: Routing with Select
summary: Take one path by condition (if / else if / else), at random, or in sequence — without saying anything.
---

# Routing with Select

> [!MAKE]
> Odile reads the sky before she casts off. In a storm she refuses, in fog she warns you, otherwise she waves you aboard — then a random omen: usually a crow, sometimes a heron.

> [!NEED]
> The Lantern Ferry project with Odile in it ([set it up](../patterns.md#set-up-the-project) if you are starting here).

## The finished graph

![A Line, a Select with three cases leading to three replies, a random Select with two cases leading to two omen lines, and two Ends](img/patterns/select/finished.png)

A [Select](../reference/glossary.md#select) is a flow node: it says nothing and takes exactly one of its outputs. Each output is a **case**.

## Declare the weather

Under **SCHEMA**: **Enums** ▸ **+ Enum** *Weather* with members *calm, fog, storm*; then **Variables** ▸ **+ Variable** *river.weather*, type **Weather**, owner **game**.

## If, else if, else

1. Create *ferry/sky* (title *Reading the sky*). First Line, speaker *odile*: *Let me look at the sky.*
2. With the Line selected, click **Select** in the palette. A new Select has two cases: the first with an empty **when**, the second the default.
3. In the inspector, type case 1's **when**: `river.weather == Weather.storm`.
4. Click **+ case** and type its **when**: `river.weather == Weather.fog`. The new case goes before the default.

   ![The Select's inspector: pick first, two cases with conditions, and a default case](img/patterns/select/cases.png)

5. Select each case's row on the canvas and add a Line:
   - storm: *We wait. Nobody crosses in this.*, then an **End**;
   - fog: *Fog. I will ring the bell as we go.*;
   - default (shown as *else*): *Clear enough. Climb in.*

With **pick: first**, the Select tries the cases from the top and takes the first whose **when** is true. The case without a **when** catches everything else. A Select with no case that can pass is a dead end, so keep the default.

## A random pick

1. Select *Clear enough. Climb in.* and add another **Select**.
2. Set its **pick** to **random**. Type `true` as case 1's **when**, and give case 2 a **weight** of *3*.

   ![The random Select's inspector: pick random, case 1 when true weight 1, case 2 always with weight 3](img/patterns/select/random.png)

3. Add a Line after each case: *A heron on the jetty. That is luck.* and *A crow. Well. Crows are always about.* Add an **End** after the heron, and wire the crow's Line into that End.
4. Wire the fog Line (*Fog. I will ring…*) into this random Select too.

## Play it

1. Click **▶ Play** and play to the end. The weather's mock is its first member, **calm**:

   ![Run with calm weather: Let me look at the sky. Clear enough. Climb in. A heron on the jetty.](img/patterns/select/played-calm.png)

2. Set Playtest's **seed** to *100* and click Playtest's **▶ Play**. On the **State** tab set **river.weather** to **fog**, go back to **Dialogue** and play on:

   ![Run with fog and seed 100: the fog line, then the crow](img/patterns/select/played-fog.png)

Random picks come from a generator saved with the game, so a reload never re-rolls. In Playtest the seed fixes it: the same seed always gives the same result. Small seeds start the generator in nearly the same place, so seeds 1, 2, 3… tend to give the same first pick — try a few far apart (1, 100, 5000) to see the other outcomes.

## The pick modes

| pick | takes |
|---|---|
| **first** (default) | the first case whose **when** passes — if / else if / else |
| **random** | any passing case at random, using the **weights** (1 if not set) |
| **sequence** | the next passing case each time it is entered, then stays on the last |
| **cycle** | the next passing case each time, then starts over |
| **shuffle** | each passing case once in random order, then reshuffles |

**sequence** is how a guard says something different the first three times you pass and then always the same; **cycle** and **shuffle** keep repeat visits fresh. The pick state is remembered per node and saved.

## When to use it

- Use a **Select** when the *next step* depends on state: different scenes for different quest stages, a refusal in a storm.
- If only the *words* change, use [variants](reactive-lines.md) on one Line instead — fewer nodes, and each variant is still its own line.
- To skip a single node, give it a **when** instead ([the gate rule](fork-rejoin.md#remember-which-branch-was-taken)).

## What just happened

- A **Select** took one output by condition (**first**) and one at random (**random**, weighted).
- The case with no **when** is the default.
- Playtest's **seed** makes random results repeatable.
