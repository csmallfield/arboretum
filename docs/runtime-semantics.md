# BDF runtime semantics

How a conversation plays. These are the rules the editor's **Playtest** panel
follows, implemented in `src/lib/runtime.ts` (the reference interpreter) on top
of `src/lib/expr.ts` (the expression language). An engine integration that
follows this document will play a project the same way the editor does.
`src/lib/__tests__/runtime.test.ts` pins every rule below.

Rules marked **⚖ ruling** were ambiguous in the format notes; the choice made
here is the one that best fit the existing docs and demo files, and each is a
one-line change in `runtime.ts` if you decide otherwise.

## 1. The expression language

One grammar, three uses.

| Use | Form | Example |
|---|---|---|
| condition | an expression | `flag.met and faction.guild >= 'Accepted'` |
| effect | statements separated by `;` or a new line | `flag.met = true; gold -= 30` |
| text | literal text with `{…}` parts | `{flag.met: Back again. \| Welcome, {pc.Title}.}` |

Operators, lowest to highest precedence: `c ? a : b`, `or` (`||`), `and`
(`&&`), `not` (`!`), comparisons `== != < <= > >=`, `+ -`, `* / %`, unary `-`.
Literals: numbers, `'text'` / `"text"`, `true`, `false`, `null`.
Names are dotted identifiers (`flag.met`, `npc.greta.trust`).
Assignments: `=`, `+=`, `-=`, `*=`, `/=`, `%=`; a leading `set` is optional.

- **Truthiness:** `false`, `null`, `0` and `''` are false; everything else is true.
- **Equality** is by value, with number/text and bool/text coerced (`n == '3'`).
- **`+`** adds numbers, and concatenates when either side is text.
- **Ordered comparison on an enum** compares positions in the variable's member
  list, so `faction.guild >= 'Accepted'` follows the declared order. ⚖ ruling
- **Bare words:** a name that is not a variable evaluates to its own text, so
  `mood == aggressive` behaves like `mood == 'aggressive'`. The validator warns
  unless the word is a member of the enum it is compared with or assigned to. ⚖ ruling
- **`pc.<Field>`** reads the field of that title on the asset flagged `is_pc`.
  A field the project does not define renders as `[pc.Field]`; an engine is
  expected to supply it.
- **Errors never stop a conversation.** A condition that fails to evaluate
  counts as false; a failing effect statement is skipped; both are reported.

### Text parts

- `{expr}` — the value as text.
- `{cond: A | B}` — `A` when `cond` is true, otherwise `B`. `B` is optional;
  `A` and `B` may contain further `{…}` parts.
- `\{`, `\}` and `\|` are literal. An unbalanced `{` is literal text.

### Engine functions

| Function | Meaning | In Playtest |
|---|---|---|
| `has_item('id')` | player holds the item | the State tab's inventory |
| `item_count('id')` | how many | the State tab's inventory |
| `visited(entry)` | entry has been shown | tracked per run |
| `visit_count(entry)` | times shown | tracked per run |
| `random()` / `random(min, max)` | `[0,1)` / whole number, inclusive | real randomness |
| `faction_rank('name')` | position of `faction.<name>` in its members | computed |

`entry` is an entry id in the current module, or `"module:id"`.

## 2. Variables

- A run starts with every variable at its declared default (or `false`, `0`,
  `''`, the first enum member).
- `global` variables persist across conversations in a session. `conversation`
  and `temp` variables reset each time a conversation starts. ⚖ ruling
- Computed variables are evaluated on read and cannot be assigned.

## 3. Walking the graph

A conversation starts at its `root_entry_id`. Arriving at an entry:

1. **Evaluate its `condition`.** If false: `false_condition_action: Block`
   stops this path; `Passthrough` (the default) skips the entry — no text, no
   effect — and continues through its links.
2. **Count the visit**, then act by role:

| Role | Behaviour |
|---|---|
| `say` | Render the text, **then** apply the effect, show the line, wait for the player to continue. |
| `hub` | As `say`, with the prompt chosen from `menu_variants` (below). A hub with no text is a silent junction. |
| `choice` | Never shown as a line. Offered in a menu by whatever links to it (§4). When picked: apply its effect, then its check if it has one, then follow its links. |
| `branch` | Take the first case link (in stored order) whose condition is true; otherwise the `default` link; otherwise the conversation dead-ends. Detached cases are ignored. |
| `silent` | Apply the effect; if the entry has text, emit it as an engine event; continue. |

Text is rendered before the effect so the common one-node idiom works:
`{flag.met: Back again. | Welcome!}` with effect `flag.met = true`. ⚖ ruling

3. **`ends_conversation`** ends the conversation once the entry has been shown.

### Hub prompts

`menu_variants[0]` is the first-visit line. On later visits the line comes from
`menu_variants[1..]` according to `menu_mode`: `clamp` (default — advance and
stay on the last), `cycle`, or `random`. With no variants the text field is used.

## 4. Choosing what comes next

From an entry, consider its outgoing links ordered by `priority` (High, Normal,
Low) and then by id. Drop links that are detached or whose own `condition` is
false. Then look at each destination:

- **A `choice`** whose condition is true is an option. If its condition is
  false it is a *locked* option when `visibility: locked` (shown, not
  selectable) and is otherwise left out. ⚖ ruling — `visibility: show` is
  treated like `hide` here; see "Open questions".
- **Any other role** is a valid target unless its condition is false with `Block`.

The first valid link decides the kind of turn:

- it leads to a non-choice → go there;
- it leads to a choice → present a menu of **all** options on offer (locked
  ones included). With `link_policy: first_true` on the origin, offer only the
  first open option.

If nothing is valid — or every option is locked — the conversation dead-ends.
The validator's "dead end" warning covers the static case; Playtest reports the
state-dependent one.

## 5. Checks

An entry with a `check` forks to `on_success` / `on_failure` (a wire not bound
to either leaves from success). `input` and a text `difficulty` are expressions.

- Resolution `roll_fn: none` — success when `input >= difficulty`.
- Resolution `roll_fn: NdM` — roll, add `input`, succeed when the total is at
  least `difficulty`. `auto_success` / `auto_fail` of the form `double-N`
  override the total when every die shows `N`.
- `persistence: one_shot` remembers the first result for the rest of the run;
  `retryable` rolls each time.

A `resolution` may also name a template `check_preset`, which supplies the
resolution model and persistence.

## 6. Open questions for the format

1. **`visibility: show` on a choice.** The inspector describes it as "always
   visible", the state-checks doc treats a bare condition as hiding the option.
   The runtime follows the doc (a failed condition hides unless `locked`).
   Either drop `show` from the format or define it as "shown and selectable".
2. **Enum ordering.** The validator still warns that ordered comparison on an
   enum is "engine-defined"; this document defines it. Remove the warning once
   you agree.
3. **Event payload.** A silent entry's text is emitted as the event name. A
   structured payload (name + arguments) would need a format addition.
4. **Leaving a conversation by link.** Following a link into another
   conversation does not reset `conversation`-scoped variables; only starting
   one does.
