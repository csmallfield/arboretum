---
title: Topic
summary: Conversations that are only called or included — a shared set of options mixed into several characters' menus, and a generic exchange with a role.
---

# Topic

> [!MAKE]
> Questions about the river that both Odile and Pim the deckhand can answer, written once and included in each one's menu. Plus a generic *thank you* exchange with a speaker slot, called from Odile's menu with Odile in the slot.

> [!NEED]
> The Lantern Ferry project with Odile in it ([set it up](../patterns.md#set-up-the-project) if you are starting here). Add a second character the same way: id *pim*, name *Pim*.

## What a topic is

A **topic** is a conversation that is never started on its own: it is reached by a [Call](../patterns/call-jump.md), a Jump, or an **include**. Its start is a Choice. Two uses:

- a **topic set**: options that other menus include, so shared questions are written once;
- a **generic exchange** with [roles](../reference/glossary.md#role) or params, called wherever it fits.

## A topic set

1. Click **+** beside **DIALOGUE**: *ferry/river_talk*, kind **topic**, title *Talk about the river*. A new topic starts with a Choice.
2. With nothing selected, set the conversation's **partner** to **ref:Character** and **memory** to **per_partner** in the inspector.
3. Write its options: *Where does the river go?* and *Is it deep?* Tick **once** on the second.
4. After each option add a Line spoken by **partner** and an **End**: *To the sea, in the end. Everything does.* and *Deeper than you would like.*

![The topic set: the strip says TOPIC, its start Choice has two options, each leading to a partner Line and an End](img/kinds/topic/topic-set.png)

Its Choice needs no **otherwise**: the options are meant to be mixed into other menus. When an included option's End is reached, play goes back to the menu that included it.

## Include it in two menus

1. Create *ferry/odile_menu* (title *Odile’s questions*), **partner** **ref:Character**. First Line by **partner**: *Something on your mind?*, then a **Choice**.
2. Write its first option, *Goodbye.* In the inspector, remove option 2 with its **×**.
3. Click **+ include**. In the new row's **topic** field, pick **ferry/river_talk**. The row lists the options it brings in:

   ![The include row in the inspector: topic ferry/river_talk, with its two options listed](img/kinds/topic/include.png)

4. Do the same for Pim: *ferry/pim_menu* (title *Pim’s questions*), *Need something? I am busy.*, *Goodbye.* → an **End**, and the same include.

## A generic exchange with a role

1. Create *ferry/thanks*, kind **topic**, title *Thanks*. Under **ROLES AND PARAMS**, type *helper* in **new role** and click **Add**. It is a **ref:Character** slot.

   ![The role helper in the conversation inspector, type ref:Character](img/kinds/topic/role.png)

2. Delete its Choice, add a Line from the palette with the speaker **helper** and the text *Any time. Mind the step.*, and an **End**. Point the **start** entry at the Line (drag its marker, or use **→ node** under **ENTRIES**).
3. In *ferry/odile_menu*, select the *Goodbye.* row, add a **Call** to *ferry/thanks*, and set its **helper** argument to `partner`. Add an **End** after it.

![Odile's menu: the Choice with Goodbye. and its include row, the Call to ferry/thanks with helper = partner, and an End](img/kinds/topic/menu.png)

## Play both

1. Open *ferry/odile_menu*, click **▶ Play** (Odile is picked as the partner). The menu mixes the local option and the included ones:

   ![Playtest offering Goodbye., Where does the river go? and Is it deep?](img/kinds/topic/played-menu.png)

2. Choose **Is it deep?**, then **Goodbye.** Odile answers, the menu comes back without the asked question, and *Thanks* is spoken by Odile through the role:

   ![The transcript: the included answer, the return to the menu, and Any time. Mind the step. spoken by Odile](img/kinds/topic/played-odile.png)

3. Open *ferry/pim_menu*, tick **Keep state between runs**, choose **Pim** as the **partner** and click **▶ Play**. *Is it deep?* is still offered — the topic's memory is **per_partner**, so asking Odile did not use it up for Pim:

   ![Pim's menu still offering Is it deep?](img/kinds/topic/played-pim.png)

4. Choose **Goodbye.**

## Rules worth knowing

- A topic cannot have a dispatch block and cannot be started at top level; Playtest's **▶ Play** is disabled for one (use **From node**, or play a caller).
- An include targets a topic whose start is a Choice; includes do not nest, and the topic may not need roles or params without defaults (an include binds nothing).
- Included options are evaluated in the topic's own scope, with the including conversation's partner.
- With **memory: per_partner**, every `once`, `seen`, check result and pick in the topic is remembered separately for each partner. See [One conversation, many NPCs](../features/many-npcs.md).

## What just happened

- A **topic set** was included in two menus, so its options were written once.
- **per_partner** memory kept each character's *once* separate.
- A topic with a **role** was called with the role bound to the caller's partner.
