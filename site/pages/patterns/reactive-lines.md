---
title: Reactive lines
summary: Variants with conditions and pick modes, {…} placeholders, plural and select — why one reactive Line beats parallel branches.
---

# Reactive lines

> [!MAKE]
> Three lines of small talk that change on their own: Odile says something different each crossing, counts the crossings in the text (*1 crossing*, *2 crossings*), and describes the river by the weather.

> [!NEED]
> The Lantern Ferry project with Odile in it ([set it up](../patterns.md#set-up-the-project) if you are starting here).

## The finished graph

![Three Lines and an End: the first marked cycle with 2 more variants, the second with a plural placeholder and a do that counts, the third with a select on the weather](img/patterns/reactive-lines/finished.png)

No Choice, no Select — and still the conversation is different every time. The variation lives *inside* the Lines.

## Declare what the lines read

Under **SCHEMA**:

1. **Variables** ▸ **+ Variable**: *ferry.crossings*, **int**, owner **dialogue**.
2. **Enums** ▸ **+ Enum**: name *Weather*, members *calm, fog, storm*. An [enum](../reference/glossary.md#enum) is a named list of values.
3. **Variables** ▸ **+ Variable**: *river.weather*, type **Weather**, owner **game** (the game knows the weather).

## Variants in a pick mode

1. Create *ferry/small_talk* (title *Small talk*). Select its Line and set the speaker to *odile*.
2. In the inspector type variant 1: *Quiet tonight.* Click **+ variant** twice and type *Listen to the oars.* and *Nearly halfway now.*
3. Set **pick** to **cycle**.

   ![The Line's speaker and pick fields, pick set to cycle](img/patterns/reactive-lines/pick.png)

The **pick** mode decides which of the passing variants is said:

| pick | says |
|---|---|
| **first** (default) | the top-most variant whose **when** passes |
| **sequence** | each in turn, then keeps saying the last |
| **cycle** | each in turn, then starts over |
| **shuffle** | each once in random order, then reshuffles |
| **random** | any, at random, every time |

## A placeholder with a plural

1. With the first Line selected, add a **Line** after it and set its speaker to *odile*.
2. In its **ACTIONS (DO)** section, click **+ set**: **ferry.crossings**, operator **+=**, value `1`. A Line's own actions run before its text is shown.
3. Click its variant's text field and type *That makes* . Then click the **{…}** button at the right of the field:

   ![The insert menu of the text field: Value, Plural, Select](img/patterns/reactive-lines/insert-menu.png)

4. Click **Plural** and replace the inserted form, so the whole text reads:

   `That makes {ferry.crossings, plural, one {# crossing} other {# crossings}} with me.`

   ![The text field with the plural, and its preview below: That makes 0 crossings with me.](img/patterns/reactive-lines/plural.png)

   `{ferry.crossings}` alone would insert the number. With `plural`, the text picks a form by the number: `one` for 1, `other` for anything else, and `#` prints the number. The preview under the field shows the text with every name at its default.

## A select on an enum

Add a third Line (speaker *odile*) with the text:

`The river is {river.weather, select, calm {glass tonight} fog {hiding its banks} other {in a temper}}.`

`select` picks a form by an enum member (or a string); `other` is required and covers the rest. Then add an **End**.

## Play it

1. Click **▶ Play**, tick **Keep state between runs**, and play to the end:

   ![First run: Quiet tonight. That makes 1 crossing with me. The river is glass tonight.](img/patterns/reactive-lines/played-1.png)

2. Click Playtest's **▶ Play** again. On the **State** tab, set **river.weather** to **fog**, go back to **Dialogue** and play to the end:

   ![Second run: Listen to the oars. That makes 2 crossings with me. The river is hiding its banks.](img/patterns/reactive-lines/played-2.png)

## Why variants beat parallel branches

You could write the same thing with a [Select](select.md) and three separate Lines for every weather. Don't:

- **One node, one place to look.** Variants keep alternatives for the *same moment* together; the graph shows the flow, not every wording.
- **Each variant is still its own line** with its own uid, translation and voice recording. Nothing is lost for localization or VO.
- **Conditions compose.** A variant's **when** can read anything; put the specific ones first and a plain one last.
- **Text forms are for grammar, variants for meaning.** Plural and select fix a word or two, and translators know them (they are ICU MessageFormat). Anything that changes *what is said* belongs in a variant, so each alternative can be translated and recorded whole.

Use a Select when the alternatives lead to *different next steps*. Use variants when only the words change.

## What just happened

- A Line held three variants and said them in turn (**cycle**).
- `{expression}` inserted a value; `plural` and `select` chose a form of a word.
- A Line's own **do** ran before its text, so the count it showed was already updated.
