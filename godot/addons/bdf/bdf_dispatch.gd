# =============================================================================
# bdf_dispatch.gd — find(entity, tag): which conversation plays (spec §8).
# Mirrors src/bdf4/dispatch.ts.
#
# The pack's dispatch index holds, per tag, the candidates already sorted
# best first (priority, then specificity — entity id, entity type, any —
# then address). find() returns the first candidate whose entity matches
# (the id itself, the entity's type, or any) and whose dispatch `when`
# passes, evaluated with the queried entity as partner and no roles or
# params. It touches no conversation chunk. Registered entities match by
# type like authored ones.
# =============================================================================
class_name BdfDispatch
extends RefCounted

const Eval = preload("bdf_eval.gd")
const Env = preload("bdf_env.gd")


## {conversation: address, uid} for the best candidate, or null.
static func find(rt: RefCounted, entity: String, tag: String) -> Variant:
	var entry: Variant = rt.entities.entries.get(entity, null)
	if entry == null:
		rt.error("state.unknown_entity", "no entity \"%s\"" % entity)
		return null
	for c in rt.program.index.get("dispatch", {}).get(tag, []):
		var who: Variant = c.get("entity", null)
		if who != null and who != entity and who != entry.get("type", ""):
			continue
		if c.has("when"):
			var ctx: Dictionary = {"frame": {"node": c["conversation"], "partner": entity, "roles": {}, "params": {}}}
			if not Eval.eval_gate(c["when"], Env.env(rt, ctx), rt.reporter(c["conversation"])):
				continue
		var address: String = rt.program.address_of(c["conversation"])
		return {"conversation": address if address != "" else c["conversation"], "uid": c["conversation"]}
	return null
