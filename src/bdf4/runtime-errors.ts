/*
 * bdf4/runtime-errors.ts — the catalog of runtime errors (spec §10.5).
 *
 * The runtime never throws. Anything that goes wrong while a conversation
 * runs — a division by zero, a host value of the wrong type, a stale pack or
 * save, a host calling the wrong method — is recorded as a RuntimeError with
 * a stable code from this table, and the runtime takes the defined fallback
 * (eval.ts states the fallbacks for expressions; runtime.ts and save.ts for
 * flow and restore). Codes are for tools and conformance transcripts;
 * messages are for humans and may change.
 */

export const RUNTIME_ERRORS = {
  // ── expressions (eval.ts) ──
  'eval.division_by_zero': '/ or % with a zero divisor.',
  'eval.bad_range': 'random(min, max) with max below min.',
  'eval.out_of_range': 'An int result outside ±(2^53 − 1), a float result that is NaN or infinite, or a float the canonical printer refuses (§10.6).',
  'eval.unresolved': 'A name or function does not resolve in the pack (a stale or hand-edited pack).',
  'eval.type': 'An operator met values of the wrong kind (a stale pack or a misbehaving host).',
  // ── state and host ──
  'host.bad_value': 'The host returned no value, or a value that does not fit the declared type.',
  'state.unbound': 'partner, a role or a ref value has no entity bound.',
  'state.unknown_entity': 'An entity id is not in the pack.',
  'state.not_writable': 'A set targets something that cannot be written.',
  'memory.no_partner': 'Per-partner memory was read or written with no partner (a stale pack); the global key was used.',
  // ── flow ──
  'flow.missing_node': 'A route, entry or start names a node the conversation does not have.',
  'flow.missing_conversation': 'A call, jump, include or start names a conversation the pack does not have.',
  'flow.dead_end': 'A Select had no passing case, or a Choice no open option and no otherwise; the conversation ends.',
  'flow.loop_guard': 'Too many nodes ran without presenting anything; the dialogue was ended.',
  'flow.stack_overflow': 'Calls nested deeper than the runtime allows; the call was skipped.',
  'command.unknown': 'An action runs a command the pack does not declare; it was skipped.',
  'check.unknown_model': 'A Check names a model the pack does not declare.',
  'check.bad_outcome': 'An outcome given by the host is not one of the model\'s outcomes.',
  'start.refused': 'start() was refused: the conversation is a topic or a logic graph, it declares a partner and none (or one of another type) was given, or the running dialogue cannot be interrupted (interrupt: never).',
  'rule.refused': 'evaluate() was refused: no such rule, or an argument is missing, unknown or does not fit its param.',
  'run.refused': 'run() was refused: the conversation is not a logic graph, or it declares a partner and none (or one of another type) was given.',
  'run.stopped': 'A logic run met a Line, a Choice or a blocking command, which it cannot present or wait for; it ended there.',
  'register.refused': 'register() was refused: a bad or taken id, an unknown type, or fields or variables that do not fit.',
  'unregister.refused': 'unregister() was refused: the id is not a registered entity, or the entity is in use by the running or parked dialogue.',
  'interrupt.refused': 'interrupt() was refused: the running dialogue\'s outermost conversation is interrupt: never, or it is suspend and another dialogue is already parked.',
  'resume.refused': 'resume() was refused: no dialogue is parked, or a dialogue is running.',
  'bark.stopped': 'A bark met a Choice or a blocking command, which a bark cannot present or wait for; it ended there.',
  // ── host input ──
  'input.invalid': 'The host called a method that does not fit the current step, or with a bad argument.',
  // ── restore (save.ts) ──
  'save.refused': 'save() was called while the runtime was not resting (from inside a host callback); nothing was saved.',
  'save.bad_format': 'The blob is not a bdf-save version 4 blob; nothing was restored.',
  'save.unknown_uid': 'A uid in the save no longer exists; its entry was dropped.',
  'save.bad_key': 'A memory key in the save names an unknown entity id, or no longer fits its conversation\'s memory mode; its entry was dropped.',
  'save.unknown_variable': 'A variable in the save is no longer declared (or no longer dialogue-owned); it was dropped.',
  'save.unknown_command': 'A deferred command in the save is no longer declared; it was dropped.',
  'save.bad_value': 'A saved value does not fit its declared type any more; it was dropped.',
  'save.bad_entity': 'A registered entity in the save is malformed, of an undeclared type, no longer fits its type, or its id is already registered; it was dropped.',
  'save.stale_frame': 'A saved call-stack frame points at content that no longer exists; the stack was unwound.',
} as const

export type RuntimeErrorCode = keyof typeof RUNTIME_ERRORS

export interface RuntimeError {
  code: RuntimeErrorCode
  message: string
  /** the node (or line) concerned, when there is one */
  uid?: string
}
