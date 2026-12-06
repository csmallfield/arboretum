# =============================================================================
# bdf_pick.gd — how a Line chooses a variant and a Select a case (spec §5.2,
# §5.5, §10.7). Mirrors src/bdf4/pick.ts.
#
# The caller evaluates every candidate's `when` first (all of them, in
# declared order, whatever the mode), then asks pick_index() to choose among
# the passing ones. When none passes nothing is drawn and the state is left
# alone. With P the passing indices in declared order:
#
#   first     P[0]                                                    no draw
#   random    P[below(|P|)]; with weights (Select cases, default 1,    1 draw
#             <= 0 never): r = next() * total, the first p whose
#             running total exceeds r
#   sequence  the first p >= cursor, else the last of P; cursor = p+1  no draw
#   cycle     the first p >= cursor, else P[0]; cursor = p + 1         no draw
#   shuffle   a bag over all n candidates (`order`, a permutation, and  n - 1 draws
#             `cursor`): the first order[k], k >= cursor, that passes;   per reshuffle
#             cursor = k + 1; skipped entries are used up; none left →
#             reshuffle and take the first passing from the start. No
#             (fitting) saved state shuffles first.
#
# State is {cursor, order?} per memory key, saved (§10.4 `picks`). After a
# JSON round trip its numbers are floats: they are read with int().
# =============================================================================
class_name BdfPick
extends RefCounted


## {"index": int (-1 when nothing passed), "state": Dictionary (stateful modes only)}
static func pick_index(mode: String, passing: Array, weights: Variant, state: Variant, rng: RefCounted) -> Dictionary:
	var P: Array = []
	for i in passing.size():
		if passing[i]:
			P.append(i)
	if P.is_empty():
		return {"index": -1}
	var cursor: int = int(state.get("cursor", 0)) if state != null else 0
	match mode:
		"first":
			return {"index": P[0]}
		"random":
			if weights == null:
				return {"index": P[rng.below(P.size())]}
			var w: Array = []
			var total: float = 0.0
			for i in P:
				var wi: Variant = weights[i]
				var x: float = maxf(0.0, float(wi) if wi != null else 1.0)
				w.append(x)
				total += x
			var r: float = rng.next() * total
			var run: float = 0.0
			for k in P.size():
				run += w[k]
				if r < run:
					return {"index": P[k]}
			return {"index": -1}
		"sequence", "cycle":
			var p: int = -1
			for i in P:
				if i >= cursor:
					p = i
					break
			if p < 0:
				p = P[P.size() - 1] if mode == "sequence" else P[0]
			return {"index": p, "state": {"cursor": p + 1}}
		"shuffle":
			var n: int = passing.size()
			var order: Variant = null
			if state != null and state.has("order") and _is_permutation(state["order"], n):
				order = _ints(state["order"])
			var from: int = cursor if order != null else 0
			for round in 2:
				if order == null:
					order = rng.permutation(n)
					from = 0
				for k in range(from, n):
					if passing[order[k]]:
						return {"index": order[k], "state": {"cursor": k + 1, "order": order}}
				order = null
			return {"index": -1}
	return {"index": -1}


static func _ints(a: Array) -> Array:
	var out: Array = []
	for x in a:
		out.append(int(x))
	return out


static func _is_permutation(a: Variant, n: int) -> bool:
	if typeof(a) != TYPE_ARRAY or (a as Array).size() != n:
		return false
	var seen: Dictionary = {}
	for x in a:
		if typeof(x) != TYPE_INT and typeof(x) != TYPE_FLOAT:
			return false
		if float(x) != floor(float(x)) or x < 0 or x >= n:
			return false
		seen[int(x)] = true
	return seen.size() == n
