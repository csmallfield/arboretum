# =============================================================================
# bdf_rng.gd — the runtime's one random source, and every way it is drawn
# (spec §10.8). Mirrors src/bdf4/rng.ts.
#
# A 32-bit linear congruential generator, identical in every port so draws
# match one for one:
#
#   s = (s * 1664525 + 1013904223) & 0xFFFFFFFF      value = s / 2^32 in [0, 1)
#
# GDScript ints are 64-bit, so s * 1664525 cannot overflow before the mask.
# The state is part of save state (§10.4 `random`). The seed is the initial
# state; the first value comes from the first step.
#
# Draw accounting — each operation consumes exactly these draws, in order,
# and nothing else in the runtime draws:
#
#   next()            1 draw
#   below(n)          1 draw:  floor(value * n)
#   between(a, b)     1 draw:  a + floor(value * (b - a + 1))
#   die(m)            1 draw:  1 + floor(value * m)
#   permutation(n)    n - 1 draws, Fisher–Yates from the top:
#                       a = [0 … n-1]; for i = n-1 down to 1: j = floor(value * (i + 1)); swap
# =============================================================================
class_name BdfRng
extends RefCounted

## the generator state, an unsigned 32-bit integer
var state: int = 0


func _init(seed_state: int = 1) -> void:
	state = seed_state & 0xFFFFFFFF


func next() -> float:
	state = (state * 1664525 + 1013904223) & 0xFFFFFFFF
	return float(state) / 4294967296.0


func below(n: int) -> int:
	return int(floor(next() * float(n)))


func between(a: int, b: int) -> int:
	return a + int(floor(next() * float(b - a + 1)))


func die(sides: int) -> int:
	return 1 + int(floor(next() * float(sides)))


func permutation(n: int) -> Array:
	var a: Array = []
	for i in n:
		a.append(i)
	var i: int = n - 1
	while i >= 1:
		var j: int = int(floor(next() * float(i + 1)))
		var t: int = a[i]
		a[i] = a[j]
		a[j] = t
		i -= 1
	return a
