---
title: Refactoring and search
summary: Rename anything and have every use follow, find usages, search and replace in line text, and extract nodes into a conversation of their own.
---

# Refactoring and search

> [!LEARN]
> How to change a project safely as it grows: a variable renamed with every use rewritten, its usages listed, a search and replace across line text with a preview, and two Lines moved into a new conversation that the old one calls.

> [!NEED]
> The Lantern Ferry project with Odile in it ([set it up](../patterns.md#set-up-the-project) if you are starting here). Build *ferry/small_talk*: a dialogue-owned **int** variable *ferry.trips*; Lines by Odile — *That is {ferry.trips} crossings this week.* (with a **set** `ferry.trips += 1` in its actions), *The river is quiet tonight.*, *Quiet rivers keep their secrets.*, *Here we are. Mind the step.* — and an End.

## Rename, and every use follows

1. Under **SCHEMA**, click **Variables**, then **ferry.trips**. Its form lists where it is used:

   ![The variable's form with USED BY listing a text placeholder and a set action](img/features/refactoring/usages.png)

2. Click the **name** field, change it to *ferry.crossings* and press <kbd>Enter</kbd>. The placeholder in the text and the **set** action are rewritten in the same step (one undo).

Renames work the same way for enums and their members, entities, entity types and fields, functions, commands and their arguments, check models and outcomes, tags, rules and their params, conversations (moving a file), entries, roles and params. They rewrite names by their exact position in each expression and text — translations included — never by searching text, so a similar word elsewhere is left alone.

## Find usages

Right-click a name in the project tree:

![The project tree's context menu on ferry.crossings: Find usages and Rename…](img/features/refactoring/tree-menu.png)

**Find usages** lists every place it is used, each a link to the node and field:

![The Usages tab of the search panel: two usages of ferry.crossings](img/features/refactoring/find-usages.png)

## Search and replace

1. Press <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd>. The search panel opens under the canvas.
2. Type *quiet* and turn on **Aa** (match case), so *Quiet* at the start of a sentence is left alone. Type *still* in **replace with…**:

   ![The search panel: quiet with match case on, one result, still as the replacement and the Replace… button](img/features/refactoring/search.png)

3. Click **Replace…**. Nothing changes until you confirm the preview:

   ![The Replace in 1 line? dialog: The river is quiet tonight. → The river is still tonight.](img/features/refactoring/replace-preview.png)

4. Click **Replace all**. Replacing touches line and option text only, never expressions, and is one undo step.

## Extract to a conversation

1. Click the header of *The river is still tonight.*, then <kbd>Shift</kbd>-click the header of *Quiet rivers keep their secrets.*
2. Right-click one of them and choose **Extract to topic/scene…**:

   ![The node context menu with Extract to topic/scene… highlighted](img/features/refactoring/extract-menu.png)

3. Name it *ferry/river_musings*, title *River musings*, and confirm.

![The conversation after extracting: the first Line, a Call to ferry/river_musings, the last Line and the End](img/features/refactoring/extracted.png)

The two Lines moved — uids, translations and all — into the new conversation, and a Call took their place. Play it: it says exactly what it said before. Extract refuses, and says why, when moving the nodes would change what happens (more than one way in or out, an End inside, a name the new conversation would not know).

## What just happened

- A **rename** rewrote every use of a variable in one undo step.
- **Find usages** and the variable's **USED BY** list showed where it is used.
- **Search and replace** changed line text after a preview.
- **Extract to topic/scene…** moved two Lines into a new conversation called from the old one.
