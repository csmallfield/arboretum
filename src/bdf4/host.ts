/*
 * bdf4/host.ts — the engine contract (spec §10) as TypeScript types.
 *
 * The runtime is a synchronous pull state machine. After every call it rests
 * on one Step, and the host answers with the matching method:
 *
 *   line      present it                → advance()
 *   options   present them              → choose(index)       (locked ones cannot be chosen)
 *   command   wait for a blocking one   → commandDone()
 *   check     show it (optional)        → checkDone()         accept the proposed outcome
 *                                          checkDone(outcome)  impose another
 *   end       the dialogue closed         (result, if the final End had one; abandoned,
 *                                          if start() or stop() abandoned it)
 *
 * Game-owned state and effects go through a HostProvider the runtime calls
 * synchronously: read and write game-owned variables, call game functions,
 * run commands and, optionally, resolve checks. Values cross this boundary as
 * JSON scalars — enums as member names, entity refs as entity ids — and the
 * runtime checks each against its declared type (value.ts).
 *
 * Commands. Every command the runtime runs is handed to provider.command()
 * at the moment it runs, in order: non-blocking ones, blocking ones, and the
 * deferred ones (`at: "end"`) when the dialogue closes. A blocking command
 * (blocking in the schema, and not `wait: false`) additionally makes the
 * runtime rest on a `command` step until commandDone(): the provider starts
 * it, the step is where the dialogue waits for it — for a deferred one, at
 * a normal End only. Non-blocking commands never become steps, so flow
 * continues in the same pull. (A run() of a logic graph returns its
 * commands instead of delivering them.)
 *
 * Game-owned variables are asked for by name (globals) or by entity id and
 * name (per-entity), never by a composed key. interrupt() can leave the
 * runtime on a `suspended` step (a parked dialogue).
 */

import type { RuntimeError } from './runtime-errors'
import type { JsonScalar, Uid } from './types'

/** An evaluated command argument. */
export interface CommandArg { name: string; value: JsonScalar }

export interface CommandCall {
  cmd: string
  /** evaluated arguments, in the command's declaration order (a list, so no reader or writer can reorder them) */
  args: CommandArg[]
  /** the runtime rests on a command step until commandDone() */
  wait: boolean
  /** queued with at: "end" and delivered when the dialogue ended */
  deferred: boolean
  /** the node whose action ran it */
  node: Uid
}

export interface LineStep {
  kind: 'line'
  conversation: Uid
  node: Uid
  /** the variant's line uid: string tables and voice files hang off it */
  uid: Uid
  /** the speaking entity's id; null when it could not be resolved (reported) */
  speaker: string | null
  text: string
  direction?: string
  /** the node's tags, then the variant's */
  tags: string[]
}

export interface OfferedOption {
  uid: Uid
  text: string
  locked: boolean
  direction?: string
  tags: string[]
}

export interface OptionsStep {
  kind: 'options'
  conversation: Uid
  node: Uid
  options: OfferedOption[]
}

export interface CommandStep {
  kind: 'command'
  command: CommandCall
}

export interface CheckStep {
  kind: 'check'
  node: Uid
  model: string
  input: number
  difficulty: number
  /** the value `roll` had (sum of the dice plus the modifier), when the runtime rolled */
  roll?: number
  /** each die, in the order drawn */
  dice?: number[]
  /** the outcome the runtime (or the provider's resolveCheck) arrived at */
  outcome: string
  /** every outcome of the model, in declaration order */
  outcomes: string[]
  /** a remembered result (retry never, or after_change with unchanged values): nothing was rolled */
  remembered: boolean
}

export interface EndStep {
  kind: 'end'
  /** the final End's result, on a normal close */
  result?: string
  /** set when the dialogue was abandoned (start() over it, or stop()) rather than reaching its End */
  abandoned?: true
}

/** interrupt() parked the running dialogue (its policy is suspend); nothing runs until start() or resume() */
export interface SuspendedStep {
  kind: 'suspended'
}

export type Step = LineStep | OptionsStep | CommandStep | CheckStep | EndStep | SuspendedStep

export interface CheckRequest {
  node: Uid
  model: string
  input: number
  difficulty: number
}

/** What the runtime asks of the game. Every method is synchronous. */
export interface HostProvider {
  /** a game-owned global variable; undefined if the game has no value */
  getVariable(name: string): JsonScalar | undefined
  /** only for game-owned global variables declared access: read_write */
  setVariable(name: string, value: JsonScalar): void
  /** a game-owned per-entity variable of one entity (authored or registered); undefined if the game has no value */
  getEntityVariable(entity: string, name: string): JsonScalar | undefined
  /** only for game-owned per-entity variables declared access: read_write */
  setEntityVariable(entity: string, name: string, value: JsonScalar): void
  /** a declared function, args positional in declaration order */
  callFunction(name: string, args: JsonScalar[]): JsonScalar | undefined
  /** every command, as it runs (see the header) */
  command(call: CommandCall): void
  /** optional: decide a check (an outcome name); undefined lets the runtime roll */
  resolveCheck?(req: CheckRequest): string | undefined
  /**
   * optional: the dialogue closed, by any route — its End (with `result`, if any) or abandonment
   * (`abandoned`). Called after its deferred commands were delivered. Barks do not call it.
   */
  ended?(end: EndStep): void
}

/** Optional insight for tools and conformance transcripts: call-stack movement and errors as they happen. */
export type TraceEvent =
  | { kind: 'call'; conversation: string; entry: string }
  | { kind: 'include'; conversation: string }
  | { kind: 'return'; result?: string }
  | { kind: 'jump'; conversation: string; entry: string }
  | { kind: 'error'; error: RuntimeError }
  /** a Check resolved without yielding a step (in a bark or a run()): its proposal, which was taken */
  | { kind: 'check'; check: CheckStep }
  /**
   * a node took effect (§10.7 step 3: its gate passed and its count went up) — for tools that follow
   * a run on a graph (the editor's Playtest); not part of conformance transcripts
   */
  | { kind: 'node'; conversation: Uid; node: Uid }
