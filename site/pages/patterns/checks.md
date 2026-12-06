---
title: Checks
summary: A skill check with success and failure, results that are remembered, and a model with four outcomes.
---

# Checks

> [!MAKE]
> Odile hands you an oar in a strong current. A rowing check decides what she says. Then you give the check two more outcomes — a critical success and a fumble — without rebuilding anything.

> [!NEED]
> The Lantern Ferry project with Odile in it ([set it up](../patterns.md#set-up-the-project) if you are starting here).

## The finished graph

![A Line, then a Check on the oar_crit model with four outputs — critical, success, failure, fumble — each leading to a reply and an End](img/patterns/checks/finished-four.png)

A [Check](../reference/glossary.md#check) is a flow node that resolves a test and takes the output named by its outcome. How it is resolved — dice, a threshold — is a **check model** declared once in the schema.

## Declare the skill

1. Under **SCHEMA**, click **Variables** ▸ **+ Variable**: *skill.rowing*, type **int**, owner **game**.
2. In its form, set **mock** to *4*. Playtest uses the mock as the value the game would give.

## A two-outcome check

1. Create *ferry/current* (title *The strong current*). First Line, speaker *odile*: *The current is strong here. Take an oar, would you?*
2. With the Line selected, click **Check** in the palette. The new Check uses the first model in the project, **skill** — the new project's d20 model.
3. In the inspector, set **input** to `skill.rowing` and **difficulty** to `12`.

   ![The Check's inspector: model skill, input skill.rowing, difficulty 12, retry never](img/patterns/checks/check-inspector.png)

4. Click the **success** row on the canvas and add a Line: *Nicely pulled. You have done this before.*, then an **End**. Do the same for **failure**: *Oof. Give it here, I will do it.* and an **End**.

![The two-outcome Check with its success and failure branches](img/patterns/checks/finished-two.png)

The **skill** model rolls `1d20` and succeeds when `roll + input >= difficulty`: here a 4 needs an 8 or better.

## Play it, and see a result remembered

1. Click **▶ Play** and tick **Keep state between runs**. Continue past the first line. Playtest stops at the check and shows the roll:

   ![The check step: input 4 vs difficulty 12, the roll, the proposed outcome, Accept and Force buttons](img/patterns/checks/check-step.png)

2. Make it fail: click **Accept failure** if the roll failed, or **Force failure** if it succeeded. Forcing lets you test every branch without re-rolling.
3. Click Playtest's **▶ Play** again. This time the check says **remembered from before** and proposes the same failure without rolling:

   ![The check step a second time: remembered from before, failure](img/patterns/checks/remembered.png)

That is **retry: never**, the default: the first result sticks for the rest of the save, so the player cannot reload the conversation until the dice agree. The other settings:

| retry | the next time the Check is reached |
|---|---|
| **never** (default) | the first result is remembered |
| **always** | it is rolled again |
| **after_change** | it is rolled again only if the input or difficulty is different now (the player trained, the price changed) |

## A model with four outcomes

1. Untick **Keep state between runs**.
2. Under **SCHEMA**, click **Check models**, then **+ Check model**. Name it *oar_crit* and click **Add**. It starts with a `1d20` roll, the usual compare and two outcomes.
3. Under **Outcomes**, click **+ Outcome** twice, then rename the four rows *critical*, *success*, *failure*, *fumble* and click **Apply (renames Checks' outcomes)**.
4. Set **pass** to **success** and **fail** to **failure**.
5. Under **Auto**, type `roll == 20` for **critical** and `roll == 1` for **fumble**.

   ![The oar_crit model: roll 1d20, compare, four outcomes, pass success, fail failure, auto rules for critical and fumble](img/patterns/checks/model.png)

   An outcome is found by trying **auto** in outcome order, then **compare**: true leads to **pass**, false to **fail**.
6. Back on the canvas, select the Check and pick **oar_crit** as its **model**. The Check now has four outputs. **success** and **failure** keep their wires; **critical** and **fumble** are open, which is an error until you wire them.
7. Add a Line and an End after **critical** (*Ha! You could row this boat alone.*) and after **fumble** (*The oar! Grab it before the river does!*).

## Play the new branch

Click **▶ Play**, continue, and force **fumble**:

![The transcript after forcing fumble: Odile shouts about the oar](img/patterns/checks/played-fumble.png)

## When to use it

- Put a Check anywhere a test decides the path — after an option (*[Rowing] Take the oar*), after a line, even before anything is said.
- To show the requirement on the option itself, combine it with a locked option ([Gated options](gated.md)).
- A model with more outcomes needs no new nodes: change the model and wire the new outputs.
- A game may resolve checks itself (to animate dice, apply perks); Playtest rolls, or lets you force.

## What just happened

- A **Check** node resolved a test with a **check model** and took the output of its outcome.
- **retry: never** remembered the result; Playtest proposed it again.
- A four-outcome model with **auto** rules and **pass** / **fail** gave the same Check two more branches.
