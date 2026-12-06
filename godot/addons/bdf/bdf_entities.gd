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

## A runtime entity id: identifier segments joined by ':' (at least one), i.e.
## ^[A-Za-z_][A-Za-z0-9_]*(:[A-Za-z0-9_]+)+$ — checked by hand (is_runtime_id), because a
## RegEx kept in a static var leaks at exit in Godot 4.5.
const WORD_CHARS: String = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_"

## id → declaration {type, player?, fields?, variables?}: authored first, then registered
var entries: Dictionary = {}
## the id of the entity flagged as player, or ""
var player: String = ""
## registered ids, in registration order: id → {"ephemeral": bool}
var registered: Dictionary = {}


func _init(authored: Dictionary = {}, player_id: String = "") -> void:
	entries = authored.duplicate()
	player = player_id


static func is_runtime_id(id: String) -> bool:
	var segments: PackedStringArray = id.split(":")
	if segments.size() < 2:
		return false
	for i in segments.size():
		var seg: String = segments[i]
		if seg.is_empty() or (i == 0 and seg[0] >= "0" and seg[0] <= "9"):
			return false
		for ch in seg:
			if WORD_CHARS.find(ch) < 0:
				return false
	return true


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
