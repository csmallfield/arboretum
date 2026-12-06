---
title: Expressions and text
summary: A cheat sheet for conditions, values and line text — operators, names, functions, placeholders, plural and select.
---

# Expressions and text

Expressions appear wherever the editor wants a condition or a value: a **when**, the value of a **set**, a command's arguments, a Check's input and difficulty, a Call's arguments, a rule. Text appears in Line variants and options. Every example on this page was typed into the editor and checked; the declarations they use are: `coins` (game-owned int), `ferry.trips` (int), `ferry.has_token` (bool), `river.weather` (enum `Weather`: calm, fog, storm), the per-entity `mood` (ordered enum `Mood`: cold, wary, warm), a function `has_item(item: string) → bool`, and a conversation whose **partner** is a Character.

## Conditions

| Write | Means |
|---|---|
| `ferry.has_token` | a bool variable |
| `not ferry.has_token` | not |
| `coins >= 2 and ferry.trips > 0` | both |
| `coins < 2 or ferry.has_token` | either |
| `river.weather == Weather.fog` | an enum member, written `Enum.member` |
| `river.weather != Weather.storm` | not equal |
| `odile.mood >= Mood.warm` | an **ordered** enum compares by member order |
| `partner.mood == Mood.cold` | a per-entity variable of the partner |
| `partner.name == 'Odile'` | an entity field; strings in single quotes |
| `partner == odile` | is the partner this entity? |
| `seen(l_…)` | has this line been said, or this option picked? (type `seen(` and search by text) |
| `count(l_…) >= 2` | how many times |
| `random() < 0.25` | a float in [0, 1), from the saved generator |
| `random(1, 6) == 6` | an int from 1 to 6 |
| `has_item('lantern')` | a declared function, answered by the game (mocked in Playtest) |
| `(coins + 1) * 2 > 5` | arithmetic, with parentheses |
| `coins % 2 == 0` | remainder |

Operators, from lowest to highest precedence: `c ? a : b`, `or`, `and`, `not`, comparisons (`==` `!=` `<` `<=` `>` `>=`), `+` `-`, `*` `/` `%`, unary `-`. Comparisons do not chain.

## Values

| Write | Means |
|---|---|
| `coins - 2` | arithmetic |
| `ferry.trips + 1` | a variable's value plus one |
| `coins >= 5 ? 1 : 2` | if / else, as a value |
| `(coins + 7) / 2` | int divided by int stays int (truncated); any float makes it float |

Compound sets are chosen in the action's operator menu (`+=`, `-=`, `*=`, `/=`), not written in the expression.

## Names

- A **variable**: `coins`, `quest.ledger.stage`. Every name must be declared.
- An **entity** by id: `odile`. Its fields and per-entity variables: `odile.name`, `odile.mood`.
- `pc` — the player; `partner` — who the conversation is with (when declared); a **role** or a ref-typed **param** — `helper.name`.
- A **param** of the conversation or rule: `asking`.
- `result` — right after a Call, the callee's End result.
- In a check model: `roll`, `input`, `difficulty`.
- **Rules** are called like functions: `ferry.fare(ferry.trips)`.

## Strictly typed

Types are `bool`, `int`, `float`, `string`, enums and entity refs. Nothing converts silently: comparing an enum with a string, adding a number to text or using an undeclared name is an error the moment you type it.

![A when field holding river.weather == 'fog', underlined, with type.mismatch below](img/reference/expressions/mistake.png)

- `&&`, `||`, `!` and double quotes are not BDF: write `and`, `or`, `not` and `'single quotes'`.
- Only an **ordered** enum may use `<` and `>`.
- Expressions have no side effects; changes happen only in **set** actions.

## Text

| Write | Shows |
|---|---|
| `Evening, {pc.name}.` | a value: any expression in braces |
| `That is {coins} coins.` | numbers print plainly (floats with at most four decimals) |
| `Price: {coins * 2 - 1}.` | a whole expression |
| `That makes {ferry.trips, plural, one {# crossing} other {# crossings}}.` | **plural**: a form by number; `#` is the number |
| `{ferry.trips, plural, =0 {Your first crossing!} other {Crossing number {ferry.trips}.}}` | `=N` matches an exact number; forms nest |
| `The river is {river.weather, select, calm {calm} fog {foggy} other {wild}}.` | **select**: a form by enum member (or string) |
| `A brace: \{ and a hash: \#.` | escapes: `\{` `\}` `\#` `\\` |

Plural and select need an `other` form. Plural categories are `zero one two few many other` (English uses `one` and `other`). An entity in text prints its **name** field.

![A text field with a plural, and its preview: That makes 0 crossings.](img/reference/expressions/preview.png)

Use text forms for grammar; when *what is said* changes, use [variants](../patterns/reactive-lines.md) so each alternative is its own line for translation and recording.

## In the editor

- Fields colour the expression, complete names as you type (variables, enum members, entity fields and variables, functions with their arguments, rules, uids inside `seen(`), and show errors under the field.
- Text fields have a **{…}** button that inserts a value, plural or select.
- A text field previews the line with every name at its default.
