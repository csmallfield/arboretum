# =============================================================================
# bdf_host.gd — the engine contract (spec §10): what the runtime asks of the
# game. Mirrors the HostProvider of src/bdf4/host.ts.
#
# Extend this class and override what your game needs; every method is
# called synchronously, from inside the runtime. Values cross the boundary as
# JSON scalars — bool, int or float, String; enums as member names, entity
# refs as entity ids — and the runtime checks each against its declared type.
# Return null for "the game has no value" (the runtime reports host.bad_value
# and the expression fails).
#
#   get_variable(name)                    a game-owned GLOBAL variable
#   set_variable(name, value)             only for game-owned globals declared read_write
#   get_entity_variable(entity, name)     a game-owned PER-ENTITY variable (authored or
#   set_entity_variable(entity, name, v)  registered entity); never a composed "id.name" key
#   call_function(name, args)             a declared function, args positional
#   command(call)                         EVERY command as it runs:
#                                           {cmd, args [{name, value}] in the command's
#                                            declaration order, wait: bool, deferred: bool,
#                                            node}; BdfHost.arg(call, name) reads one
#                                         a blocking one (wait) then rests the runtime on a
#                                         "command" step until command_done()
#   resolve_check(req)                    optional: {node, model, input, difficulty} → an
#                                         outcome name, or null to let the runtime roll
#   ended(end)                            optional: the dialogue closed, by any route —
#                                         {kind: "end", result?} or {kind: "end",
#                                         abandoned: true}; after its deferred commands
#
# Steps the runtime rests on (each a Dictionary with "kind"):
#
#   line       {conversation, node, uid, speaker (id or null), text, direction?, tags}
#              → runtime.advance()
#   options    {conversation, node, options: [{uid, text, locked, direction?, tags}]}
#              → runtime.choose(index)              (a locked option cannot be chosen)
#   command    {command}                            → runtime.command_done()
#   check      {node, model, input, difficulty, roll?, dice?, outcome, outcomes, remembered}
#              → runtime.check_done() / check_done(outcome)
#   end        {result?} or {abandoned: true}       the dialogue closed
#   suspended  {}                                   interrupt() parked it; resume() later
# =============================================================================
class_name BdfHost
extends RefCounted


func get_variable(_name: String) -> Variant:
	return null


func set_variable(_name: String, _value: Variant) -> void:
	pass


func get_entity_variable(_entity: String, _name: String) -> Variant:
	return null


func set_entity_variable(_entity: String, _name: String, _value: Variant) -> void:
	pass


func call_function(_name: String, _args: Array) -> Variant:
	return null


func command(_call: Dictionary) -> void:
	pass


func resolve_check(_request: Dictionary) -> Variant:
	return null


func ended(_end: Dictionary) -> void:
	pass


## One argument of a command call by name (the call's args are a list in declaration order).
static func arg(call: Dictionary, arg_name: String, default: Variant = null) -> Variant:
	for a in call.get("args", []):
		if a["name"] == arg_name:
			return a["value"]
	return default
