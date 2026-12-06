---
title: Keyboard shortcuts
summary: Every keyboard shortcut of the editor, each one checked in the editor by the docs' test script.
---

# Keyboard shortcuts

Every shortcut here was pressed in the editor by this page's test script and its effect checked. On a Mac, <kbd>⌘</kbd> works wherever <kbd>Ctrl</kbd> is listed.

## Anywhere

| Keys | Does |
|---|---|
| <kbd>Ctrl</kbd>+<kbd>Z</kbd> | undo |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Z</kbd> or <kbd>Ctrl</kbd>+<kbd>Y</kbd> | redo |
| <kbd>Ctrl</kbd>+<kbd>S</kbd> | save (a project in browser storage first asks for a folder) |
| <kbd>Ctrl</kbd>+<kbd>K</kbd> | quick open: conversations, lines, declarations, entities |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd> | search the project |
| <kbd>Alt</kbd>+<kbd>←</kbd> / <kbd>Alt</kbd>+<kbd>→</kbd> | back / forward between places you have been |

![Quick open: a search box over every conversation, line, declaration and entity](img/reference/shortcuts/quick-open.png)

## On the canvas

| Keys | Does |
|---|---|
| <kbd>Tab</kbd>, or a double-click on empty canvas | open the add-node menu where the pointer is |
| <kbd>→</kbd> / <kbd>←</kbd> | select the next node in the flow / the one before |
| <kbd>Enter</kbd> | edit the selected Line's text in place |
| <kbd>Esc</kbd> | clear the selection |
| <kbd>Delete</kbd> | delete the selection (the toast offers **Undo**) |
| <kbd>Ctrl</kbd>+<kbd>C</kbd> / <kbd>Ctrl</kbd>+<kbd>X</kbd> / <kbd>Ctrl</kbd>+<kbd>V</kbd> | copy / cut / paste nodes (with fresh ids, also into another conversation) |
| <kbd>Ctrl</kbd>+<kbd>D</kbd> | duplicate the selection |
| <kbd>Ctrl</kbd>+<kbd>A</kbd> | select everything |
| <kbd>Ctrl</kbd>+arrows | nudge the selection by 10 (with <kbd>Shift</kbd>: 100) |
| <kbd>Alt</kbd>+<kbd>↑</kbd> / <kbd>Alt</kbd>+<kbd>↓</kbd> | move the selected option, case or variant row up / down |
| <kbd>F</kbd> | frame the whole conversation |

![The add-node menu opened with Tab](img/reference/shortcuts/add-menu.png)

With the mouse, drag from a node's output port onto another node to wire them ([Fork and rejoin](../patterns/fork-rejoin.md)), and drag an entry marker onto a node to move the entry ([Player-opened](../patterns/player-opened.md)).

## Editing text in place

| Keys | Does |
|---|---|
| <kbd>Enter</kbd> | keep the text (a Line's editor closes; an option's stays open) |
| <kbd>Tab</kbd> | next option (on the last one, add a new option) |
| <kbd>Esc</kbd> | close the editor |

## In Playtest

| Keys | Does |
|---|---|
| <kbd>Enter</kbd> or <kbd>Space</kbd> | continue after a line |
| <kbd>1</kbd> … <kbd>9</kbd> | pick that option |

<kbd>Space</kbd> on a focused button presses the button instead — right after clicking **▶ Play**, that restarts the run. Click the transcript first, or use <kbd>Enter</kbd>.
