---
title: QuickStart
summary: Open the editor, write a first conversation with two lines, a choice and two endings, play it, fix a mistake with a quick fix, and save it into a folder.
---

# QuickStart

> [!MAKE]
> A short conversation at a river ferry: the ferrywoman speaks twice, you pick one of two answers, and each answer has its own ending. You play it in the editor, fix a mistake the editor points out, and save the project into a folder.

> [!NEED]
> A desktop browser. Chrome or Edge can save into a folder; other browsers keep the project in browser storage. No account, no install.

> [!TIME]
> About ten minutes.

## Open the editor

1. Open **[the editor](app/)** in a new tab.
2. You should see a project called **Wayside Inn**. It is the built-in example, and it opens the first time you visit.

Nothing you do in the example can break anything: it lives in your browser, and **File ▸ Reset example** puts it back.

## The screen

![The editor's whole window with the example conversation open: toolbar on top, the project tree on the left, the canvas in the middle, the inspector on the right](img/quickstart/tour.png)

Take a moment to find each part. You use all of them in the next ten minutes.

The editor follows your system's light or dark setting. The theme button in the toolbar switches it; here is the same window in the light theme:

![The same editor window in the light theme, with the theme button in the toolbar marked](img/quickstart/tour-light.png)

## Start a new project

1. Click **File ▾** at the top right, then **New project…**.

   ![The File menu with New project… highlighted](img/quickstart/file-menu.png)

2. In the dialog, type **Lantern Ferry** as the name. Leave the other two fields as they are and click **Create**.

   ![The New project dialog with the name Lantern Ferry typed in](img/quickstart/new-project.png)

You should now see a small conversation on the canvas. Every new project starts with one, so you never face an empty screen.

![The starter conversation: a Line, a Choice with two options, and an End, with the start marker on the Line](img/quickstart/starter.png)

Three of the eight [node](reference/glossary.md#node) types are here. A node is one step of a conversation; a wire leads from each node to the one that comes next.

## Write the first line

1. Double-click the text of the **Line**: *Hello, {pc.name}. Write your first line here.*
2. A text box opens over the node. Select all of its text (<kbd>Ctrl</kbd>+<kbd>A</kbd>) and type:
   *Evening. The ferry leaves when the lantern is lit.*

   ![The text box open over the Line, holding the new sentence](img/quickstart/edit-in-place.png)

3. Press <kbd>Enter</kbd>. The Line now shows your sentence.

## Add a second line

The ferrywoman should say a second thing before you answer. You add it on the wire between the Line and the Choice.

1. Click the wire between the **Line** and the **Choice**. The inspector on the right now describes the wire.
2. Under **Insert a node here**, click **Line**.

   ![The wire's inspector, with Line under Insert a node here highlighted](img/quickstart/wire-selected.png)

3. A new Line appears between the two nodes, already wired to both. Its speaker is **pc**, the player. In the inspector, click the **speaker** field, type **stranger** and press <kbd>Enter</kbd>.

   ![The speaker field in the inspector, set to stranger](img/quickstart/speaker.png)

4. Double-click the new Line's text area on the canvas, type *Two coins to cross. Are you coming?* and press <kbd>Enter</kbd>.

> [!NOTE]
> A new Line is spoken by the conversation's partner if it declares one, else by **pc**. This conversation declares none, so you pick the speaker yourself. You meet partners in [One conversation, many NPCs](features/many-npcs.md).

## Write the two answers

1. Double-click the first option of the **Choice**, *Hello.*, select its text and type *Here are my coins.*
2. Press <kbd>Tab</kbd>. The editor moves to the second option. Select its text and type *Not tonight.*

   ![The Choice with the second option being edited after Tab](img/quickstart/options-tab.png)

3. Press <kbd>Enter</kbd> to keep the text, then <kbd>Esc</kbd> to close the editor. The hint under the options says the same: *Enter keeps · Tab next option · Esc closes*.

Both options still lead to the same End. Next you give *Not tonight.* a reply of its own.

## Make a deliberate mistake

1. Click the second option, **Not tonight.**, on the canvas. Clicking a row selects its output.
2. In the node palette on the left of the canvas, click **Line**. A new Line appears to the right, wired from *Not tonight.*
3. Set its **speaker** to **stranger** as before, and give it the text *Suit yourself. The river keeps its own hours.*

Now look at the new Line. It has a red badge in its header, and the status line at the bottom counts one error.

![The new Line after Not tonight., with an error badge in its header](img/quickstart/mistake.png)

![The status line showing 1 error](img/quickstart/status-error.png)

The Line has no wire going out of it. In BDF a node never ends a conversation by accident: every path must reach an **End** node, so a forgotten wire is always caught.

## Fix it with a quick fix

1. Click **▶ Play** in the toolbar. Playtest opens on the right, but it does not start. It names the error that stops it:

   ![Playtest refusing to start, naming the error flow.missing_next](img/quickstart/play-blocked.png)

2. Click **Problems** in the toolbar. The Problems panel opens under the canvas and lists the same error, with a button that fixes it.

   ![The Problems panel with the flow.missing_next error and its End here button](img/quickstart/problems.png)

3. Click **End here**. The editor adds an End after the Line and wires the Line to it. The error count drops to zero.
4. Click **Problems** again to close the panel.

The conversation is finished:

![The finished conversation: two Lines, the Choice, and two Ends, one per option](img/quickstart/finished.png)

## Play it

1. In Playtest, check that the start point says **▶ entry start**, and click **▶ Play**.
2. Click **Continue** (or press <kbd>Enter</kbd>) after each line. When the options appear, they look like this:

   ![Playtest with the two lines in its transcript and the two options waiting](img/quickstart/play-choice.png)

3. Click **Not tonight.** The ferrywoman answers and the run ends.
4. Click **↻ Restart** and play again, this time choosing **Here are my coins.** The run goes straight to the other End.

   ![Playtest at the end of the second run](img/quickstart/play-end.png)

Playtest runs the project as it is right now. You never save or build anything first.

## Save it into a folder

1. Press <kbd>Ctrl</kbd>+<kbd>S</kbd> (<kbd>⌘</kbd>+<kbd>S</kbd> on a Mac). The project is in browser storage, so the editor offers to save it into a folder:

   ![The Save into a folder? dialog with its Choose folder… button](img/quickstart/save-dialog.png)

2. Click **Choose folder…**, make a new empty folder called *lantern-ferry* and pick it. Allow the browser to edit files in it when it asks.
3. The toolbar now says the project is saved:

   ![The toolbar's project name with its saved state](img/quickstart/saved.png)

The folder now holds five small text files: `project.json` (the project's name and languages), `schema/core.schema.json` (the declarations: character types, check models, tags), `entities/cast.entities.json` (the characters), `dialogue/start.conv.json` (your conversation) and `dialogue/start.layout.json` (where its nodes sit on the canvas). They are plain JSON, written the same way every time, so they work well in git. [Working with files and git](features/files-git.md) explains each one.

> [!TIP]
> In a browser without folder access (Firefox, Safari), the project stays in browser storage and survives a reload. The toolbar says **browser storage only**.

## What just happened

- You wrote a conversation as a graph: two **Line** nodes, a **Choice** with two options, and two **End** nodes.
- You edited text right on the canvas: double-click to edit, <kbd>Tab</kbd> to the next option, <kbd>Enter</kbd> to keep, <kbd>Esc</kbd> to close.
- The editor checked the conversation as you worked. A node with no way out is an error, and some errors have a **quick fix**.
- **Playtest** ran the conversation with no game, from the project as it was.
- **Save** wrote the project as a folder of plain JSON files.

## Where to go next

- [Branching patterns](patterns.md): the ten shapes most conversations are made of, one short tutorial each.
- [Conversation kinds](kinds/scene.md): scenes, topics, barks and logic graphs.
- [Variables and conditions](features/variables.md): make a conversation remember and react.
- [The eight nodes](reference/nodes.md): every node type on one page.
