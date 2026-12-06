---
title: Working with files and git
summary: The project folder, what each file is, canonical formatting, why layout is separate, opening and saving folders, the working copy, and changes made on disk.
---

# Working with files and git

> [!LEARN]
> What a BDF project is on disk and how the editor keeps it git-friendly: one small file per conversation, written the same way every time, with editor-only data in separate files. You save a project into a folder, change a file "outside" the editor as a `git pull` would, and see the editor pick it up.

> [!NEED]
> Chrome or Edge (folder access), and the Lantern Ferry project ([set it up](../patterns.md#set-up-the-project)) with a small conversation in it, such as *ferry/boarding* from [Linear](../patterns/linear.md).

## The files are the project

There is no database and no hidden state: the source of truth is a folder of JSON files you can read, diff, review and merge.

```text
lantern-ferry/
  project.json                     name, source locale, locales
  schema/core.schema.json          declarations: types, enums, variables, functions, commands, check models, tags
  entities/cast.entities.json      characters and other entities, with their fields
  rules/ferry.rules.json           rules (once you add one)
  dialogue/start.conv.json         one conversation per file; its path is its address
  dialogue/start.layout.json       where its nodes sit on the canvas, notes, backdrops, scenarios
  dialogue/ferry/boarding.conv.json
  dialogue/ferry/boarding.layout.json
  locales/fr/ferry/boarding.strings.json   translations, mirroring dialogue/ (once you add one)
```

- **One conversation per file**, any folder depth: two writers rarely touch the same file.
- **Layout is separate.** Dragging nodes around changes only the `.layout.json`, so a content diff is about content, and a game build ignores layout files entirely.
- **Canonical form.** The editor writes every file with a fixed key order, two-space indent, one element per line and a trailing newline. The same content always gives the same bytes, so diffs show real changes only.
- **Permanent ids.** Nodes, lines and conversations carry random uids that never change: nothing renumbers when two people add nodes to the same conversation.

A conversation file starts like this — readable without the editor:

```json
{
  "format": "bdf",
  "version": "0.4",
  "uid": "c_…",
  "title": "Boarding the ferry",
  "entries": {
    "start": "n_…"
  },
  "nodes": [
    {
      "uid": "n_…",
      "type": "line",
      "speaker": "odile",
      "variants": [
        {
          "uid": "l_…",
          "text": "Step aboard. Mind the gap."
        }
      ],
```

## Save into a folder, open a folder

![The File menu: New project…, Open folder…, Save with Ctrl+S, Save all, Open example, Project settings, Line sheet](img/features/files-git/file-menu.png)

1. A new project lives in browser storage. Press <kbd>Ctrl</kbd>+<kbd>S</kbd>, click **Choose folder…** and pick an empty folder (allow editing when the browser asks). Every file is written.
2. From then on **Save** writes only the files that changed. **Save all** rewrites every file canonically — useful once after hand-editing files.
3. **File ▸ Open folder…** opens an existing project folder (a git checkout, for instance). The browser asks for permission once per folder.

![The toolbar after saving: the project name and Saved](img/features/files-git/saved.png)

## The working copy

Unsaved work is kept in the browser as you go and restored after a reload or a crash, so closing the tab loses nothing. The toolbar shows how many files are unsaved; leaving with unsaved changes to a folder asks first.

## Changes made on disk

Pull a branch, check out a file or edit one in another program, then come back to the editor. When the window regains focus, the editor checks the folder:

![The notification Reloaded 1 file changed on disk](img/features/files-git/reloaded-from-disk.png)

- A file you have **not** changed in the editor is reloaded (one undo step).
- A file you **have** changed is reported, and **Save** asks before overwriting it.

## Working in git

- Commit the whole folder, layout files included (they are small, and they keep everyone's canvas tidy).
- Git-ignore nothing in it; the editor stores no derived files there.
- Merge conflicts are ordinary JSON conflicts in small files. After resolving one by hand, open the folder: the Problems panel reports anything that no longer validates, and **File ▸ Save all** puts the files back in canonical form.
- The format version is in every file (`"format": "bdf", "version": "0.4"`).

## What just happened

- The project was saved as plain JSON files, one conversation per file, with layout kept apart.
- A change made on disk was picked up when the window regained focus.
- The working copy survived a reload.
