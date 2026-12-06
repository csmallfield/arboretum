# =============================================================================
# game/state_panel.gd — the two kinds of state, side by side (spec §6.2).
#
#   World (game-owned)       the game's own state (game/world.gd): coins, the clock,
#                            weather, skills, the raid's stage, the inventory. Always
#                            editable here; the runtime asks the host for it, so a
#                            change shows in the very next line or menu.
#   Dialogue (BDF-owned)     every dialogue-owned variable, global and per entity
#                            (registered entities included), as runtime.vars.dump()
#                            gives it. Read-only unless "edit" is ticked; edits go
#                            through runtime.set_variable() (typed: a value that does
#                            not fit is refused).
#
# Built in code; refresh() is called by main.gd after every step.
# =============================================================================
extends VBoxContainer

const UiTheme = preload("res://game/ui_theme.gd")
const Value = preload("res://addons/bdf/bdf_value.gd")

var controller: Node = null       # main.gd

var _world_box: GridContainer
var _inventory_box: VBoxContainer
var _vars_box: GridContainer
var _edit_toggle: CheckButton
var _status: Label
var _building: bool = false
var _spins: Dictionary = {}       # world field → SpinBox
var _options: Dictionary = {}     # world field → OptionButton


func _ready() -> void:
	add_theme_constant_override("separation", 6)
	size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_heading("World — owned by the game")
	_world_box = GridContainer.new()
	_world_box.columns = 2
	add_child(_world_box)
	_spin_row("coins", "coins", 0, 999)
	_spin_row("world.day", "day", 1, 999)
	_spin_row("world.hour", "hour", 0, 23)
	_option_row("world.weather", "weather", ["clear", "rain", "storm"])
	_spin_row("stats.wits", "wits", 0, 10)
	_spin_row("stats.grit", "grit", 0, 10)
	_option_row("raid.stage", "raid_stage", ["quiet", "rumoured", "spotted", "at_gates"])
	var inv_title: Label = Label.new()
	inv_title.text = "inventory"
	inv_title.add_theme_color_override("font_color", UiTheme.MUTED)
	add_child(inv_title)
	_inventory_box = VBoxContainer.new()
	_inventory_box.add_theme_constant_override("separation", 2)
	add_child(_inventory_box)

	var row: HBoxContainer = HBoxContainer.new()
	add_child(row)
	var h: Label = _heading("Dialogue — owned by BDF", row)
	h.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_edit_toggle = CheckButton.new()
	_edit_toggle.text = "edit"
	_edit_toggle.focus_mode = Control.FOCUS_NONE
	_edit_toggle.toggled.connect(func(_on: bool) -> void: refresh())
	row.add_child(_edit_toggle)
	_vars_box = GridContainer.new()
	_vars_box.columns = 2
	add_child(_vars_box)
	_status = Label.new()
	_status.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_status.add_theme_color_override("font_color", UiTheme.MUTED)
	add_child(_status)


func _heading(text: String, parent: Control = null) -> Label:
	var l: Label = Label.new()
	l.text = text
	l.add_theme_color_override("font_color", UiTheme.ACCENT)
	(parent if parent != null else self).add_child(l)
	return l


func _key_label(text: String) -> Label:
	var l: Label = Label.new()
	l.text = text
	l.add_theme_color_override("font_color", UiTheme.MUTED)
	l.custom_minimum_size = Vector2(130, 0)
	return l


func _spin_row(label_text: String, field: String, lo: int, hi: int) -> void:
	_world_box.add_child(_key_label(label_text))
	var s: SpinBox = SpinBox.new()
	s.min_value = lo
	s.max_value = hi
	s.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	s.value_changed.connect(func(v: float) -> void: _set_world(field, int(v)))
	_world_box.add_child(s)
	_spins[field] = s


func _option_row(label_text: String, field: String, members: Array) -> void:
	_world_box.add_child(_key_label(label_text))
	var o: OptionButton = OptionButton.new()
	for m in members:
		o.add_item(m)
	o.focus_mode = Control.FOCUS_NONE
	o.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	o.item_selected.connect(func(i: int) -> void: _set_world(field, o.get_item_text(i)))
	_world_box.add_child(o)
	_options[field] = o


func _set_world(field: String, value: Variant) -> void:
	if _building or controller == null:
		return
	controller.world.set(field, value)
	controller.world.notify()


## Rebuild every value from the world and the runtime.
func refresh() -> void:
	if controller == null or controller.runtime == null:
		return
	_building = true
	var world: RefCounted = controller.world
	for field in _spins:
		(_spins[field] as SpinBox).set_value_no_signal(float(world.get(field)))
	for field in _options:
		var o: OptionButton = _options[field]
		for i in o.item_count:
			if o.get_item_text(i) == String(world.get(field)):
				o.select(i)
	for c in _inventory_box.get_children():
		_inventory_box.remove_child(c)
		c.queue_free()
	var items: Array = []
	for entity_id in controller.runtime.entities.entries:
		if controller.runtime.entities.entries[entity_id].get("type", "") == "Item":
			items.append(entity_id)
	for item in items:
		var r: HBoxContainer = HBoxContainer.new()
		var l: Label = Label.new()
		l.text = "%s × %d" % [controller.display_name(item), world.item_count(item)]
		l.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		if world.item_count(item) == 0:
			l.add_theme_color_override("font_color", UiTheme.MUTED)
		r.add_child(l)
		for delta in [-1, 1]:
			var b: Button = Button.new()
			b.text = "+" if delta > 0 else "−"
			b.focus_mode = Control.FOCUS_NONE
			b.custom_minimum_size = Vector2(28, 0)
			b.pressed.connect(func() -> void: world.add_item(item, delta))
			r.add_child(b)
		_inventory_box.add_child(r)

	for c in _vars_box.get_children():
		_vars_box.remove_child(c)
		c.queue_free()
	var editing: bool = _edit_toggle.button_pressed
	for pair in controller.runtime.vars.dump():
		var key: String = pair[0]
		var printed: Variant = Value.format_value(pair[1]) if pair[1] != null else "-"
		var shown: String = printed if printed != null else "?"
		var changed: bool = controller.runtime.vars.values.has(key)
		var k: Label = _key_label(key)
		if changed:
			k.add_theme_color_override("font_color", UiTheme.TEXT)
		_vars_box.add_child(k)
		if editing:
			var e: LineEdit = LineEdit.new()
			e.text = shown
			e.size_flags_horizontal = Control.SIZE_EXPAND_FILL
			e.text_submitted.connect(func(t: String) -> void: _edit_variable(key, t))
			_vars_box.add_child(e)
		else:
			var v: Label = Label.new()
			v.text = shown
			v.add_theme_color_override("font_color", UiTheme.SPEAKER if changed else UiTheme.TEXT)
			_vars_box.add_child(v)
	_building = false


## A typed edit of a dialogue-owned variable: the text is read as the variable's declared type.
func _edit_variable(key: String, text: String) -> void:
	var rt: RefCounted = controller.runtime
	var r: Variant = rt.vars.ref(key)
	if r == null:
		return
	var ty: Dictionary = rt.program.type(r["decl"]["type"])
	var j: Variant = text
	match ty["k"]:
		"bool":
			j = text.strip_edges().to_lower() == "true"
		"int":
			j = text.to_int()
		"float":
			j = text.to_float()
	var ok: bool = rt.set_variable(key, j)
	_status.text = ("%s = %s" % [key, text]) if ok else ("refused: %s does not fit %s (%s)" % [text, key, r["decl"]["type"]])
	controller.state_edited()
