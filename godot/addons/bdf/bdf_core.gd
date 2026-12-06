# =============================================================================
# bdf_core.gd — the runtime's state and the small helpers every part of it
# uses (spec §10). Mirrors src/bdf4/core.ts.
#
# The runtime is one object, BdfRuntime (bdf_runtime.gd, which extends this
# script); its behaviour is split by concern into scripts of static
# functions over this state — the split spec §19 lists for a port:
#
#   bdf_core.gd          state, frames, memory keys, errors, trace       (this file)
#   bdf_env.gd           the evaluation environment: names, rules, text  §19 #3
#   bdf_check.gd         check models and resolving a Check              §19 #6
#   bdf_machine.gd       entering nodes, actions, Call / Jump / End      §19 #9
#   bdf_steps.gd         start(), resting steps, menus, host inputs      §19 #9
#   bdf_closing.gd       closing a dialogue, the deferred queue          §19 #10
#   bdf_interrupts.gd    interrupt(), resume(), stop("parked")           §19 #11
#   bdf_asides.gd        bark() and run()                                §19 #12
#   bdf_dispatch.gd      find()                                          §19 #12
#   bdf_evaluate.gd      evaluate() a rule for the host                  §19 #12
#   bdf_registration.gd  register() / unregister()                       §19 #8
#   bdf_runtime.gd       the public facade                               §19 #14
#
# A frame is a Dictionary, exactly the reference's frame and exactly what a
# save stores:
#
#   conversation, node, phase ("enter" "actions" "command" "line" "options" "check"
#   "call" "include"), partner?, roles {role: id}, params {name: value},
#   result? {node, value}, action?, option?, variant?, options? [{uid, locked,
#   conversation}], check? {model, input, difficulty, roll?, dice?, outcome,
#   remembered}, command? (a command call), resume?
#
# Optional members are absent (erased), never null, as in the reference.
# Steps are Dictionaries with "kind": line, options, command, check, end,
# suspended (see bdf_host.gd).
# =============================================================================
class_name BdfCore
extends RefCounted

const Entities = preload("bdf_entities.gd")
const Vars = preload("bdf_vars.gd")
const Rng = preload("bdf_rng.gd")
const Render = preload("bdf_render.gd")
const RuntimeErrors = preload("bdf_runtime_errors.gd")

var program: RefCounted                 # BdfProgram
var host: RefCounted                    # BdfHost
var locale: String = "en"          # set_locale(); lines a locale lacks fall back to the source locale
# ── dialogue-owned state (all of it is in a save) ──
## authored and registered entities (BdfEntities)
var entities: RefCounted
## dialogue-owned variables (BdfVars)
var vars: RefCounted
## counts, check results and pick state, each keyed by memory key (uid, or uid@partner)
var seen: Dictionary = {}
var checks: Dictionary = {}
var picks: Dictionary = {}
## commands queued with at: "end", in order
var deferred: Array = []
## after the final End, while the deferred queue is delivered: {result?, waiting?}; null otherwise
var closing: Variant = null
## a dialogue interrupt() suspended: {stack, deferred, run}; null otherwise
var parked: Variant = null
var rng: RefCounted                     # BdfRng
var stack: Array = []
# ── not saved ──
var step: Dictionary = {"kind": "end"}
var errors: Array = []
# ── shared by the behaviour scripts (not the host's API) ──
var trace_fn: Callable = Callable()
var plural: Callable
var loop_limit: int = 10000
var max_depth: int = 64
## "dialogue", or what an aside is playing: "bark" or "run"
var mode: String = "dialogue"
## in a run(): where commands go instead of the host (an Array), else null
var collected: Variant = null
## nesting depth of pump(): non-zero while the machine runs (so inside every host callback)
var pumping: int = 0
## nesting depth of calls into the public API (bdf_runtime.gd): non-zero inside every host callback
var calls: int = 0
var rule_depth: int = 0


## options: seed (int, default 1), locale, plural (Callable n -> category), trace (Callable
## event -> void), loop_limit (10000), max_depth (64).
func _init(p_program: RefCounted, p_host: RefCounted, options: Dictionary = {}) -> void:
	program = p_program
	host = p_host
	locale = options.get("locale", p_program.source_locale)
	entities = Entities.new(p_program.entities, p_program.player)
	vars = Vars.new(p_program, p_host, entities)
	rng = Rng.new(int(options.get("seed", 1)))
	trace_fn = options.get("trace", Callable())
	plural = options.get("plural", func(n: Variant) -> String: return Render.english_plural(n))
	loop_limit = int(options.get("loop_limit", 10000))
	max_depth = int(options.get("max_depth", 64))


## A dialogue is running: on its stack, or closing (awaiting a blocking deferred command after its End).
func is_running() -> bool:
	return not stack.is_empty() or closing != null


## Record a runtime error (code from bdf_runtime_errors.gd).
func error(code: String, message: String, uid: String = "") -> void:
	var e: Dictionary = {"code": code, "message": message}
	if uid != "":
		e["uid"] = uid
	errors.append(e)
	trace({"kind": "error", "error": e})


func trace(e: Dictionary) -> void:
	if trace_fn.is_valid():
		trace_fn.call(e)


## A report Callable (code, message) that records errors against `uid`.
func reporter(uid: String) -> Callable:
	return func(code: String, message: String) -> void: error(code, message, uid)


func set_step(s: Dictionary) -> Dictionary:
	step = s
	return s


func top() -> Variant:
	return null if stack.is_empty() else stack[stack.size() - 1]


## The top frame if it rests on `phase`; otherwise the call is refused (input.invalid).
func resting(phase: String) -> Variant:
	var f: Variant = top()
	if f != null and f["phase"] == phase:
		return f
	error("input.invalid", "the runtime is not waiting at a %s (current step: %s)" % ["choice" if phase == "options" else phase, step["kind"]])
	return null


func bump(key: String) -> void:
	seen[key] = int(seen.get(key, 0)) + 1


## The memory key (§10.7): the uid, or uid@<partner entity id> when the owning conversation's
## memory is per_partner. Without a partner (a stale pack) the global key, with an error.
func memory_key(uid: String, memory: String, partner: Variant) -> String:
	if memory != "per_partner":
		return uid
	if partner != null:
		return uid + "@" + String(partner)
	error("memory.no_partner", "%s is remembered per partner, but there is no partner; the global key is used" % uid, uid)
	return uid


## The memory key of a uid owned by a conversation, for the partner current there.
func key_in(conversation_uid: String, partner: Variant, uid: String) -> String:
	var conv: Variant = program.conversation(conversation_uid)
	var memory: String = conv["chunk"].get("memory", "global") if conv != null else "global"
	return memory_key(uid, memory, partner)


## A fresh frame (phase enter, no node yet); a partner that is not an entity is reported and dropped.
func new_frame(conv: Dictionary, partner: Variant) -> Dictionary:
	if partner != null and not entities.entries.has(partner):
		error("state.unknown_entity", "no entity \"%s\" for partner" % partner)
		partner = null
	var f: Dictionary = {"conversation": conv["chunk"]["uid"], "node": "", "phase": "enter"}
	if partner != null:
		f["partner"] = partner
	f["roles"] = {}
	f["params"] = {}
	return f


func node_of(f: Dictionary) -> Variant:
	var conv: Variant = program.conversation(f["conversation"])
	return conv["nodes"].get(f["node"], null) if conv != null else null


## The interrupt policy of the running dialogue: its outermost conversation's.
func policy() -> String:
	var conv: Variant = program.conversation(stack[0]["conversation"])
	return conv["chunk"].get("interrupt", "abandon") if conv != null else "abandon"


## Refuse bark() and run() from inside a host callback while the machine runs (they swap its state).
func busy(what: String) -> bool:
	if pumping == 0:
		return false
	error("input.invalid", "%s() cannot be called from inside a host callback while the runtime is running" % what)
	return true


## A Choice's option row by uid (not an include row), or null.
static func option_of(node: Dictionary, uid: String) -> Variant:
	if node.get("type", "") != "choice":
		return null
	for o in node.get("options", []):
		if o.has("uid") and o["uid"] == uid:
			return o
	return null


## Render line text in another locale from now on; a line it has no translation for falls back to the
## source locale (BdfProgram.line_text). Not part of a save.
func set_locale(p_locale: String) -> void:
	locale = p_locale
