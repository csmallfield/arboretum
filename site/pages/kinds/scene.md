---
title: Scene
summary: The normal conversation — with a declared partner, several entries, and a dispatch block so the game can find it.
---

# Scene

> [!MAKE]
> Odile's greeting as the game would use it: a scene that speaks through **partner** (whoever the conversation is with), has a second entry for a return trip, and registers itself with **dispatch**, so "the player talks to Odile" finds it. A generic greeting for anyone else loses to it, and Playtest shows why.

> [!NEED]
> The Lantern Ferry project with Odile in it ([set it up](../patterns.md#set-up-the-project) if you are starting here). [Fork and rejoin](../patterns/fork-rejoin.md) shows the canvas steps used here.

## The finished scene

![Odile's greeting: the conversation strip says SCENE with its partner and dispatch, two entry markers, Lines spoken by partner, a Choice and Ends](img/kinds/scene/finished.png)

A **scene** is the default [kind](../reference/glossary.md#kind): a conversation the game starts, either by name or by asking dispatch. The other kinds are [topics](topic.md), [barks](bark.md) and [logic graphs](logic.md).

## A generic greeting first

1. Create *ferry/anyone* (title *Anyone, greeting*), kind **scene**.
2. Click empty canvas to show the conversation in the inspector and set **partner** to **ref:Character**. The conversation is now *with* a Character, and `partner` may be used in it.
3. Give the Line the speaker **partner** and the text *Hm? Can I help you?* Add an **End**.
4. In the inspector, under **DISPATCH**, click **+ dispatch block**. It starts with the tag **talk** and no entity: *any* Character.

## Odile's scene

1. Create *ferry/greeting* (title *Odile’s greeting*) and set its **partner** to **ref:Character** too.
2. First Line, speaker **partner**: *Evening. Crossing tonight?* Add a **Choice**: *Yes, please.* → a Line by **partner**, *Then step aboard.*, and an **End**; *Not yet.* → an **End**.
3. Click empty canvas, then **Line** in the palette for a Line on its own: speaker **partner**, text *Back again? The river missed you.* Wire it into the Choice.
4. With nothing selected, type *return_trip* in **new entry name** under **ENTRIES** and click **Add**. A second marker, **▷ return_trip**, appears on the start node; drag it onto the *Back again?* Line.
5. Under **DISPATCH**, click **+ dispatch block**, pick **odile** as its **entity**, and set **priority** to *10*.

![The conversation inspector: partner ref:Character, the return_trip entry, a dispatch block for odile with priority 10](img/kinds/scene/conversation-inspector.png)

## Ask what Odile says

1. Click **▶ Play**. In Playtest, pick **Odile** under **Talk to**, keep the tag **talk**, and click **Talk**.

   ![Talk to Odile: the dispatch result lists ferry/greeting as chosen (priority 10) and ferry/anyone as matching but beaten, then the scene plays with Odile](img/kinds/scene/talk-to.png)

   This is the game's question — *the player talked to Odile; what plays?* — answered by the format. Both scenes match: *ferry/greeting* names Odile and has priority 10; *ferry/anyone* matches any Character at priority 0. The highest priority wins; a tie goes to the more specific entity. The winner plays with Odile as its partner, so **partner** lines are hers.
2. Choose **Yes, please.** to finish.
3. Open the **start point** list at the top of Playtest and pick **▶ entry return_trip**, then click **▶ Play**:

   ![Playtest started at the return_trip entry with Odile as partner](img/kinds/scene/entry-start.png)

   Because the scene declares a partner, Playtest picks one for the run (the **partner** list under the start point).

## What a scene can have

- **partner**: the type of who the conversation is with. Required to use `partner` anywhere in it; dispatch, Calls and Playtest check it.
- **entries**: named starting nodes. The game starts at **start** unless it names another; Calls may name one too.
- **dispatch**: entity (an id, or nothing for any of the partner's type), bare tags from the **dispatch** namespace, an optional **when**, and a **priority**. See [One conversation, many NPCs](../features/many-npcs.md).
- **memory**, **interrupt**, roles and params: see [many NPCs](../features/many-npcs.md), [Interruptions](../features/interruptions.md) and [Call and Jump](../patterns/call-jump.md).

## What just happened

- Two scenes declared **partner** and spoke through it.
- A second **entry** gave Odile's scene another way in.
- **Dispatch** chose between the scenes by priority and specificity, and Playtest's **Talk to** showed the reasoning.
