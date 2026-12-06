# =============================================================================
# game/world.gd — the state the GAME owns (spec §6.2: owner "game").
#
# BDF never stores these: the pack declares their names and types, and the
# runtime asks the host for them (game/wayside_host.gd maps each declared
# game-owned variable onto a field here). The game saves them itself, next
# to the runtime's save blob (main.gd save_game()).
#
#   coins            int, read_write  (dialogue can spend them)
#   world.day/hour   int, read        (the game's clock; §6.2 "game time belongs to the game")
#   world.weather    Weather enum
#   stats.wits/grit  int, read
#   raid.stage       a per-entity game variable of the `raid` Event entity: the
#                    event system advances it; dialogue and rules read it
#   inventory        item id → count, changed by the give_item / take_item commands
#                    and read through the has_item / item_count functions
# =============================================================================
extends RefCounted

signal changed

var coins: int = 12
var day: int = 1
var hour: int = 21
var weather: String = "rain"
var wits: int = 3
var grit: int = 2
var raid_stage: String = "quiet"
var inventory: Dictionary = {}


func notify() -> void:
	changed.emit()


func item_count(item: String) -> int:
	return int(inventory.get(item, 0))


func add_item(item: String, count: int) -> void:
	var n: int = item_count(item) + count
	if n > 0:
		inventory[item] = n
	else:
		inventory.erase(item)
	notify()


func to_dict() -> Dictionary:
	return {
		"coins": coins, "day": day, "hour": hour, "weather": weather, "wits": wits, "grit": grit,
		"raid_stage": raid_stage, "inventory": inventory.duplicate(),
	}


## Back from to_dict() (after JSON every number is a float: read them with int()).
func from_dict(d: Dictionary) -> void:
	coins = int(d.get("coins", coins))
	day = int(d.get("day", day))
	hour = int(d.get("hour", hour))
	weather = String(d.get("weather", weather))
	wits = int(d.get("wits", wits))
	grit = int(d.get("grit", grit))
	raid_stage = String(d.get("raid_stage", raid_stage))
	inventory = {}
	var inv: Dictionary = d.get("inventory", {})
	for k in inv:
		inventory[k] = int(inv[k])
	notify()
