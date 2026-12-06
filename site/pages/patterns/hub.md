---
title: Hub and spoke
summary: A menu you return to, with topics that disappear once asked and a way out that is always open.
---

# Hub and spoke

> [!MAKE]
> A menu of questions for Odile. Each question leads to her answer and back to the menu, and disappears once it has been asked. *Nothing more.* is always there and ends the conversation.

> [!NEED]
> The Lantern Ferry project with Odile in it ([set it up](../patterns.md#set-up-the-project) if you are starting here).

## The finished graph

![A Choice with three options; two answers lead back to the Choice through short return stubs, the third leads on to an End](img/patterns/hub/finished.png)

A [hub](../reference/glossary.md#hub) is not a special node. It is a Choice whose branches lead back to it.

## Build it

1. Create a conversation *ferry/questions* (title *Questions on the water*). Give its first Line the speaker *odile* and the text *Ask, if you must. The crossing is long.*
2. With the Line selected, add a **Choice** from the palette.
3. Double-click its first option and type the three options, pressing <kbd>Tab</kbd> between them: *Who are you?*, *Is the river safe tonight?*, *Nothing more.* Pressing <kbd>Tab</kbd> on the last option adds a new one. Press <kbd>Enter</kbd> after the third.
4. Click the Choice's header. In the inspector, tick **once** on option 1 and on option 2.

   ![The inspector's first two options, each with its once box ticked](img/patterns/hub/once.png)

   Each **once** option shows a *once* tag on the canvas.
5. Select each option's row in turn and add a **Line** from the palette (speaker *odile*):
   - *Who are you?* → *Odile. I have rowed this river for thirty years.*
   - *Is the river safe tonight?* → *Safe enough, if you keep your hands inside the boat.*
   - *Nothing more.* → *Then hush, and watch the lantern.*, then an **End** after it.
6. Drag from the output port of each of the first two answers back onto the Choice.

As soon as an answer is wired back, the canvas draws the wire as a short **return stub** labelled with its target, and the Choice shows **returns: 2**. Hover the badge to see the wires in full, or click **Show return wires** in the toolbar:

![The toolbar's centre group with Show return wires highlighted](img/patterns/hub/toggle.png)

![The same conversation with the return wires drawn in full, looping back under the nodes](img/patterns/hub/full-wires.png)

## Play it

1. Click **▶ Play** and choose **Who are you?** After Odile's answer, the menu comes back without it:

   ![Playtest offering only Is the river safe tonight? and Nothing more.](img/patterns/hub/played-once.png)

2. Choose **Is the river safe tonight?**, then **Nothing more.**

![The whole run in the transcript](img/patterns/hub/played.png)

## When to use it

Use a hub for questions the player may ask in any order: a shopkeeper, an informant, a companion at camp. It replaces a tree of every possible order with one menu.

- **once** is sugar for "not picked yet" — `when: not seen(<its uid>)` — so a topic you have asked stays gone for the rest of the save.
- Keep one option without a **when** and without **once**. If every option could disappear, the menu could be empty; the editor then requires an **otherwise** ([Gated options](gated.md) shows it).
- Topics shared by several characters do not need copying: a menu can include another conversation's options ([Topic](../kinds/topic.md)).

## What just happened

- A wire may lead back to an earlier node; a Choice reached again builds its menu again.
- **once** removes an option after it is picked.
- Wires back to a menu are drawn as **return stubs**; the toolbar draws them in full on demand. Nothing in the file changes.
