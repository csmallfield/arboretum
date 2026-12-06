---
title: Player-opened conversations
summary: A conversation that starts on a Choice, so the player speaks first.
---

# Player-opened conversations

> [!MAKE]
> A conversation that opens straight on the player's options — *When is the next crossing?* or *Never mind.* — with no line from Odile first.

> [!NEED]
> The Lantern Ferry project with Odile in it ([set it up](../patterns.md#set-up-the-project) if you are starting here).

## The finished graph

![A Choice carrying the start marker, one option leading to Odile's answer and an End, the other straight to an End](img/patterns/player-opened/finished.png)

Where a conversation begins is its **start** [entry](../reference/glossary.md#entry), shown as the **▶ start** marker above a node. Put it on a Choice and the player speaks first.

## Build it

1. Create *ferry/ask_odile* (title *Asking Odile*).
2. Click empty canvas so nothing is selected, then click **Choice** in the palette. With nothing selected, the new node is not wired to anything; it is placed in a free spot near the middle of the view.
3. Drag the **▶ start** marker from the empty Line onto the Choice:

   ![An arrow from the start marker on the Line to the Choice below it](img/patterns/player-opened/drag-entry.png)

   The marker now sits on the Choice.
4. Click the empty Line's header and press <kbd>Delete</kbd>. A toast confirms it and offers **Undo**:

   ![The toast Deleted 1 item with its Undo button](img/patterns/player-opened/deleted-toast.png)

5. Write the options: *When is the next crossing?* and, after <kbd>Tab</kbd>, *Never mind.*
6. After the first option add a Line (speaker *odile*): *When the lantern is lit. Same as every night.*, then an **End**. After *Never mind.* add an **End**.

## Play it

Click **▶ Play**. The run opens on the options:

![Playtest opening on the two options, with nothing said before them](img/patterns/player-opened/played-menu.png)

Choose **When is the next crossing?** to hear the answer and finish.

## When to use it

- **Questions the player brings**: asking a character about something specific, from a journal or a map marker.
- **Examining things**: a notice board, a locked chest — the options are what the player can do with it.
- **Re-entering a hub**: a second entry on a hub's Choice lets the game resume a conversation at the menu (add one in the conversation's inspector under **ENTRIES**).

A conversation may have several entries; **start** is the one played by default. A [topic](../kinds/topic.md) always starts on a Choice, because its options are mixed into other menus.

## What just happened

- The **start** entry marks where a conversation begins; dragging its marker moves it.
- A conversation that starts on a Choice opens with the player's options.
- **Delete** removes the selection, and the toast's **Undo** brings it back.
