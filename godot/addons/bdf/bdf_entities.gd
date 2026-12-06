# =============================================================================
# bdf_entities.gd — the entities a runtime knows (spec §6.6, §10.10): the
# pack's authored ones plus those the host registers while the game runs.
# Mirrors src/bdf4/entities.ts.
#
#   authored    the pack index's entities; ids never contain ':'
#   registered  register(id, type, fields, variables, ephemeral); ids must contain
#               ':' (gen:vendor_4821), so the two namespaces never meet
#
# A registered entity is indistinguishable from an authored one wherever an
# entity is used: `entries` is the one lookup every part of the runtime goes
# through. The registry is per runtime — a BdfProgram stays shared and
# stateless. Persistent registered entities are save state; ephemeral ones
# are the host's, never saved (bdf_save.gd). Checking a registration is
# bdf_registration.gd.
# =============================================================================
class_name BdfEntities
extends RefCounted

## A runtime entity id: identifier segments joined by ':' (at least one).
const RUNTIME_ID_PATTERN: String = "^[A-Za-z_][A-Za-z0-9_]*(?::[A-Za-z0-9_]+)+$"

## id → declaration {type, player?, fields?, variables?}: authored first, then registered
var entries: Dictionary = {}
## the id of the entity flagged as player, or ""
var player: String = ""
## registered ids, in registration order: id → {"ephemeral": bool}
var registered: Dictionary = {}

static var _runtime_id: RegEx = null


func _init(authored: Dictionary = {}, player_id: String = "") -> void:
	entries = authored.duplicate()
	player = player_id


static func is_runtime_id(id: String) -> bool:
	if _runtime_id == null:
		_runtime_id = RegEx.create_from_string(RUNTIME_ID_PATTERN)
	return _runtime_id.search(id) != null


func add(id: String, decl: Dictionary, ephemeral: bool) -> void:
	entries[id] = decl
	registered[id] = {"ephemeral": ephemeral}


func remove(id: String) -> void:
	entries.erase(id)
	registered.erase(id)


func is_ephemeral(id: String) -> bool:
	return registered.has(id) and registered[id]["ephemeral"]


## Persistent registered entities, sorted by id: [[id, decl], …] (what a save holds).
func persistent() -> Array:
	var ids: Array = []
	for id in registered:
		if not registered[id]["ephemeral"]:
			ids.append(id)
	ids.sort()
	var out: Array = []
	for id in ids:
		out.append([id, entries[id]])
	return out
