---
title: Translations and the line sheet
summary: Add a locale, translate in the line sheet, keep track of stale and missing lines, exchange CSV files with translators, and play in another language.
---

# Translations and the line sheet

> [!LEARN]
> How lines are translated: a locale added in Project settings, translations typed into the line sheet, a source edit that flags a translation **stale**, a CSV round trip for the missing line, and the conversation played in French.

> [!NEED]
> The Lantern Ferry project with Odile in it ([set it up](../patterns.md#set-up-the-project) if you are starting here), and a short conversation to translate: *ferry/boarding* with three Lines by Odile — *Step aboard. Mind the gap.*, *Sit on the left.*, *Hold the rail. We push off now.* — and an End ([Linear](../patterns/linear.md)).

## Every line has an id

Every Line variant and every option is a [line](../reference/glossary.md#line-id) with a permanent uid. Translations, voice files (`<locale>/<line uid>.<ext>`) and `seen()` all hang off that uid, so moving or rewording a node never loses them. Source text stays in the conversation file; translations live in `locales/<locale>/…strings.json`, mirroring the conversation's path.

## Add a locale

At the bottom of the project tree, click **⚙ Project settings** and type *fr* in **locales**:

![Project settings: name, source locale en, locales fr](img/features/translations/locales.png)

## Translate in the line sheet

1. Click **☰ Line sheet** at the bottom of the project tree. Every line of the project is a row; filter by speaker, folder, tag, text or status. Pick **ferry** in the folder filter.
2. Click the **fr** cell of the first line, type *Montez à bord. Attention à la marche.* and press <kbd>Enter</kbd>. Do the same for the second: *Asseyez-vous à gauche.*
3. Now change the *source* of the first line: click its **text** cell and add *And the ropes.*

![The line sheet filtered to ferry: three lines, their French statuses stale, ok and missing, and the Export shown button](img/features/translations/sheet.png)

| status | means |
|---|---|
| **ok** | translated, and the source has not changed since |
| **stale** | the source changed after it was translated — check it (the translation and any recording) |
| **missing** | no translation yet; the source text is used |

The editor knows a translation is stale because each one stores a short hash of the source it was made from. Fixing the translation, or clicking **reviewed** beside it, makes it current again.

## Exchange a CSV with a translator

1. Click **Export shown**. A CSV downloads with each line's uid, speaker, text, direction, context, status and word count, plus a column per locale.
2. The translator fills the empty **fr** cell of the third line (*Tenez la rampe. On pousse.*) and sends the file back.
3. Pick **fr** beside **Import translations…**, click it and choose the file. The editor shows exactly what will change before applying it:

   ![The import preview: two fr translations, one previously stale, one previously missing](img/features/translations/import-preview.png)

4. Click **Import**.

> [!WARNING]
> Every imported translation is marked as made from the *current* source. A stale row that comes back unchanged in the CSV — as the first one does here — is marked current too. Fix stale lines before exporting, or untick them in your translator's file, so a round trip does not hide them.

5. Fix the first line's French to match its new source: *Montez à bord. Attention à la marche, et aux cordes.* All three are **ok**.

## Play in French

Open the conversation and click **▶ Play**. Playtest now has a locale menu; pick **fr**:

![Playtest with the locale fr selected, playing the three lines in French](img/features/translations/played-fr.png)

A line with no translation falls back to the source, so a half-translated project still plays.

## Good to know

- Placeholders, plural and select work in translations exactly as in the source (`{ferry.trips, plural, one {# traversée} other {# traversées}}`), and are checked the same way.
- Use a line's **direction** (for the actor) and **context** (for the translator) fields in the inspector; both travel with the line in the CSV.
- Renaming a variable rewrites it inside translations too.

## What just happened

- A locale was added, and lines translated in the **line sheet**.
- Editing the source made one translation **stale**; one was **missing**.
- A CSV export and import filled the missing line; Playtest played the result in **fr**.
